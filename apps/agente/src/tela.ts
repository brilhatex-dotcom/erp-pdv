import { CAMINHO_DA_ESTACAO, type EstacaoLigada } from "@erp/agente-contrato";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  request,
  type Server,
  type ServerResponse,
} from "node:http";

import { ehHostLocal } from "./seguranca.js";

/**
 * Entrega a tela do caixa no próprio computador dele (ADR-0036).
 *
 * ### Por que a tela não vem direto do servidor
 *
 * O Chrome não deixa uma página aberta por `http://NOME-DO-SERVIDOR:3000` falar
 * com um programa do próprio computador, nem guardar a tela para abrir sem rede:
 * as duas coisas exigem um endereço seguro, e numa loja sem HTTPS só `localhost`
 * é um. Então o Agente entrega a tela em `localhost` e repassa tudo ao servidor.
 *
 * Ele não guarda nem altera nada: a tela é a que o servidor tem, e por isso se
 * atualiza sozinha junto com ele.
 *
 * ### Servidor fora é conexão derrubada, nunca uma página de erro
 *
 * É a falha de rede que a tela já sabe tratar: abre o que guardou e passa a
 * vender pela fila. Um 502 pareceria uma resposta do servidor.
 *
 * ### Desligado da tomada não responde nada
 *
 * O serviço parado recusa a conexão na hora; o computador desligado deixa quem
 * pergunta esperando por mais de vinte segundos. Por isso a conexão tem prazo
 * curto, e quem ficou esperando uma resposta confere se ainda há alguém do outro
 * lado. Descoberta a queda, cada pedido seguinte só dá ao servidor um instante
 * para provar que voltou: o operador não espera o prazo a cada bipada, nem leva
 * um "sem conexão" com o servidor já de pé.
 */

export interface TemposDaTela {
  /** Para o servidor aceitar a conexão. */
  readonly conexaoMs: number;
  /** De quanto em quanto se confere quem demora a responder. */
  readonly silencioMs: number;
  /** De quanto em quanto se procura o servidor que caiu. */
  readonly procuraMs: number;
  /** O instante que um pedido dá ao servidor que estava fora. */
  readonly instanteMs: number;
}

const TEMPOS: TemposDaTela = {
  conexaoMs: 2000,
  silencioMs: 3000,
  procuraMs: 2000,
  instanteMs: 150,
};

export interface OpcoesDaTela {
  /** Endereço do servidor da loja. */
  readonly api: string;
  readonly estacao: EstacaoLigada;
  readonly registrar: (mensagem: string) => void;
  readonly tempos?: TemposDaTela;
}

export function montarEntregaDaTela(opcoes: OpcoesDaTela): Server {
  const { registrar } = opcoes;
  const tempos = opcoes.tempos ?? TEMPOS;
  const api = new URL(opcoes.api);

  /** Os pedidos em curso, por como desistir deles. */
  const emCurso = new Set<() => void>();
  let fora = false;
  let conferencia: Promise<boolean> | undefined;
  let procura: ReturnType<typeof setTimeout> | undefined;

  /** `/saude` não toca no banco: responde até no meio de um relatório pesado. */
  const responde = (): Promise<boolean> => {
    conferencia ??= new Promise<boolean>((resolver) => {
      const pergunta = request(
        new URL("/saude", api),
        { agent: false, signal: AbortSignal.timeout(tempos.conexaoMs) },
        (resposta) => {
          resposta.resume();
          resolver(true);
        },
      );
      pergunta.on("error", () => {
        resolver(false);
      });
      pergunta.end();
    }).finally(() => {
      conferencia = undefined;
    });

    return conferencia;
  };

  const procurar = (): void => {
    procura = setTimeout(() => {
      void responde().then((sim) => {
        if (sim) voltou();
        else procurar();
      });
    }, tempos.procuraMs);
    procura.unref();
  };

  const voltou = (): void => {
    if (!fora) return;
    fora = false;
    clearTimeout(procura);
    registrar("O servidor da loja voltou a responder.");
  };

  /** Recusa na hora ou responde em milésimos; só o desligado gasta o instante. */
  const jaVoltou = async (): Promise<boolean> => {
    const sim = await Promise.race([
      responde(),
      new Promise<false>((desistir) => {
        setTimeout(desistir, tempos.instanteMs, false);
      }),
    ]);
    if (sim) voltou();

    return sim;
  };

  const caiu = (motivo: string): void => {
    if (!fora) {
      fora = true;
      registrar(`O servidor da loja não responde: ${motivo}`);
      procurar();
    }
    for (const desistir of [...emCurso]) desistir();
  };

  const repassar = (pedido: IncomingMessage, resposta: ServerResponse): void => {
    if (fora) {
      void jaVoltou().then((sim) => {
        if (sim) repassar(pedido, resposta);
        else resposta.destroy();
      });
      return;
    }

    let conectou = false;
    // O caminho vai como texto, nunca montado com `new URL`: `//outro.site/x` viraria
    // outro servidor, e a página dele abriria aqui como se fosse a do caixa.
    const repasse = request(api, {
      path: pedido.url,
      method: pedido.method,
      headers: { ...semCabecalhosDeConexao(pedido.headers), host: api.host },
      // Sem reaproveitar conexão: a que ficou aberta com um computador que foi
      // desligado parece boa até alguém tentar usá-la.
      agent: false,
    });

    const prazo = setTimeout(() => {
      caiu("a conexão não foi aceita a tempo");
    }, tempos.conexaoMs);
    let vigia: ReturnType<typeof setInterval> | undefined;

    const desistir = (): void => {
      repasse.destroy();
      resposta.destroy();
    };
    emCurso.add(desistir);

    resposta.on("close", () => {
      clearTimeout(prazo);
      clearInterval(vigia);
      emCurso.delete(desistir);
      // Quem fechou a aba não precisa da resposta que o servidor ainda prepara.
      repasse.destroy();
    });

    repasse.on("socket", (tomada) => {
      tomada.on("connect", () => {
        conectou = true;
        clearTimeout(prazo);
        vigia = setInterval(() => {
          void responde().then((sim) => {
            if (!sim && emCurso.has(desistir))
              caiu("parou de responder no meio de um pedido");
          });
        }, tempos.silencioMs);
      });
    });
    repasse.on("response", (recebida) => {
      resposta.writeHead(
        recebida.statusCode ?? 502,
        semCabecalhosDeConexao(recebida.headers),
      );
      recebida.on("error", desistir);
      recebida.pipe(resposta);
    });
    repasse.on("error", (causa) => {
      if (conectou) desistir();
      else caiu(causa.message);
    });

    pedido.pipe(repasse);
  };

  const servidor = createServer((pedido, resposta) => {
    // Um site qualquer pode apontar o nome dele para 127.0.0.1 e fazer o
    // navegador tratar o caixa como se fosse dele.
    if (!ehHostLocal(pedido.headers.host)) {
      responderJson(resposta, 403, { erro: "Endereço não reconhecido." });
      return;
    }

    if (pedido.url === CAMINHO_DA_ESTACAO) {
      responderJson(resposta, 200, opcoes.estacao);
      return;
    }

    repassar(pedido, resposta);
  });

  servidor.on("close", () => {
    clearTimeout(procura);
  });

  return servidor;
}

/** Valem para uma conexão só, e aqui há duas. */
const DE_CONEXAO = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade"]);

function semCabecalhosDeConexao(cabecalhos: IncomingHttpHeaders): IncomingHttpHeaders {
  return Object.fromEntries(
    Object.entries(cabecalhos).filter(([nome]) => !DE_CONEXAO.has(nome)),
  );
}

function responderJson(resposta: ServerResponse, status: number, corpo: unknown): void {
  resposta.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  resposta.end(JSON.stringify(corpo));
}
