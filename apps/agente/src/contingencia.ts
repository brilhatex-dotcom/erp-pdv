import type {
  ResultadoFinalizacaoNoAgente,
  ResultadoItemNoAgente,
  ResultadoPagamentoNoAgente,
  VendaNoAgente,
  VendaParaAssumir,
} from "@erp/agente-contrato";
import { mkdirSync } from "node:fs";

import { z } from "zod";

import { FilaDeVendas } from "./armazenamento-local/filaDeVendas.js";
import {
  interpretarCatalogo,
  ReplicaCatalogo,
} from "./armazenamento-local/replicaCatalogo.js";
import {
  type EnvioDeVendas,
  type EstadoConexao,
  type ResultadoEnvio,
  type ResumoSincronizacao,
  Sincronizador,
} from "./sincronizacao/sincronizador.js";
import { VendaLocal } from "./venda-local/vendaLocal.js";

/**
 * Monta a contingência e a mantém viva.
 *
 * Fila, réplica e sincronizador não se conhecem; este arquivo é o que os
 * transforma em comportamento.
 *
 * ### O relógio não é agressivo
 *
 * A tentativa periódica usa o recuo que o próprio `Sincronizador` calcula. Um intervalo fixo curto gastaria a rede da loja
 * para colher o mesmo erro, e é a mesma rede pela qual o outro caixa está
 * tentando vender.
 *
 * ### O catálogo é baixado, nunca exigido
 *
 * Falha ao baixar não impede o caixa de abrir: sem réplica o PDV volta a
 * depender do servidor — degradado, mas de pé (princípio 1). Recusar-se a abrir
 * por causa de um catálogo velho deixaria a loja sem caixa justamente no dia em
 * que a rede está ruim.
 */

const NOME_FILA = "vendas-pendentes.jsonl";
const NOME_CATALOGO = "catalogo.json";

/**
 * De quanto em quanto tempo o catálogo é baixado de novo.
 *
 * É a idade máxima do preço que a estação cobra quando o servidor some. Baixar
 * só na partida faria a loja que não desliga o computador vender, na queda de
 * sexta, com os preços de segunda.
 */
const VALIDADE_DO_CATALOGO_MS = 15 * 60_000;
/** Depois de uma falha com o servidor de pé. */
const ESPERA_DO_CATALOGO_MS = 60_000;

/**
 * Sem limite, um servidor que aceita a conexão e não responde seguraria a
 * sincronização para sempre — e a fila pararia sem nenhum erro no log.
 */
const TEMPO_LIMITE_MS = 15_000;
const TEMPO_LIMITE_CATALOGO_MS = 60_000;

export interface OpcoesContingencia {
  /** Pasta de dados da estação. Criada se não existir. */
  readonly pasta: string;
  readonly api: string;
  /** Com que o Agente se apresenta ao servidor da loja (ADR-0030). */
  readonly credencial: string;
  /** Injetado para o teste não depender de rede nem de `globalThis.fetch`. */
  readonly buscar?: typeof fetch;
  readonly novoId?: () => string;
  readonly registrar?: (mensagem: string) => void;
  readonly agora?: () => Date;
}

/** O que os canais HTTP precisam da contingência. */
export interface Contingencia {
  estado(): EstadoConexao;
  iniciar(estacaoId: string, operadorId: string): VendaNoAgente;
  adicionarItem(codigo: string): ResultadoItemNoAgente;
  registrarPagamento(forma: string, valor: string): ResultadoPagamentoNoAgente;
  assumir(venda: VendaParaAssumir): ResultadoItemNoAgente;
  finalizar(vendaId?: string): ResultadoFinalizacaoNoAgente;
  cancelar(): void;
  /** Pedido de uma pessoa: tenta também as que o servidor tinha recusado. */
  sincronizar(): Promise<ResumoSincronizacao>;
}

export interface ContingenciaViva extends Contingencia {
  /** Baixa o catálogo do servidor e regrava a réplica. */
  atualizarCatalogo(): Promise<boolean>;
  /** Liga o relógio de sincronização. Devolve como desligá-lo. */
  iniciarRelogio(): () => void;
  readonly fila: FilaDeVendas;
  readonly replica: ReplicaCatalogo;
}

export function montarContingencia(opcoes: OpcoesContingencia): ContingenciaViva {
  const registrar = opcoes.registrar ?? ((): void => undefined);
  const buscar = opcoes.buscar ?? globalThis.fetch.bind(globalThis);
  const novoId = opcoes.novoId ?? ((): string => globalThis.crypto.randomUUID());

  const agora = opcoes.agora ?? ((): Date => new Date());
  const cabecalhos = { authorization: `Agente ${opcoes.credencial}` };

  mkdirSync(opcoes.pasta, { recursive: true });

  const fila = new FilaDeVendas(caminho(opcoes.pasta, NOME_FILA));
  const replica = new ReplicaCatalogo();

  replica.carregarDe(caminho(opcoes.pasta, NOME_CATALOGO));

  const vendaLocal = new VendaLocal({
    replica,
    fila,
    agora,
    novoId,
  });

  const sincronizador = new Sincronizador({
    fila,
    envio: envioHttp(opcoes.api, buscar, cabecalhos),
    registrar,
    agora,
  });

  let proximoCatalogoEm = 0;

  const atualizarCatalogo = async (): Promise<boolean> => {
    // Marcada antes de baixar: uma falha com o servidor de pé espera um minuto,
    // em vez de pedir o catálogo inteiro a cada volta do relógio.
    proximoCatalogoEm = agora().getTime() + ESPERA_DO_CATALOGO_MS;

    try {
      const resposta = await buscar(`${opcoes.api}/api/catalogo/replica`, {
        headers: cabecalhos,
        signal: AbortSignal.timeout(TEMPO_LIMITE_CATALOGO_MS),
      });

      if (!resposta.ok) {
        registrar(
          `Catálogo não atualizado: servidor respondeu ${String(resposta.status)}.`,
        );
        return false;
      }

      const catalogo = interpretarCatalogo(await resposta.json());

      if (catalogo === undefined) {
        registrar("Catálogo não atualizado: resposta em formato inesperado.");
        return false;
      }

      replica.gravarEm(caminho(opcoes.pasta, NOME_CATALOGO), catalogo);
      proximoCatalogoEm = agora().getTime() + VALIDADE_DO_CATALOGO_MS;
      return true;
    } catch (causa) {
      // Rede fora é o caso normal desta função, não uma excepcionalidade.
      registrar(`Catálogo não atualizado: ${String(causa)}`);
      return false;
    }
  };

  return {
    fila,
    replica,

    estado: (): EstadoConexao => sincronizador.estado(),
    iniciar: (estacaoId, operadorId) => vendaLocal.iniciar(estacaoId, operadorId),
    adicionarItem: (codigo) => vendaLocal.adicionarItem(codigo),
    registrarPagamento: (forma, valor) => vendaLocal.registrarPagamento(forma, valor),
    assumir: (venda) => vendaLocal.assumir(venda),
    finalizar: (vendaId) => vendaLocal.finalizar(vendaId),
    cancelar: () => {
      vendaLocal.cancelar();
    },
    sincronizar: async (): Promise<ResumoSincronizacao> =>
      sincronizador.sincronizar({ comRecusadas: true }),

    atualizarCatalogo,

    iniciarRelogio: (): (() => void) => {
      let cancelado = false;
      // Lido por função, e não direto: a variável só é invertida pela função
      // devolvida lá embaixo, e o compilador — que a analisa antes de existir —
      // trataria a segunda verificação como morta. Ela não é: o cancelamento
      // acontece justamente enquanto o `await` está pendente.
      const foiCancelado = (): boolean => cancelado;
      let agendamento: ReturnType<typeof setTimeout> | undefined;

      const rodar = async (): Promise<void> => {
        if (foiCancelado()) return;

        try {
          await sincronizador.sincronizar();

          if (sincronizador.conectado && agora().getTime() >= proximoCatalogoEm) {
            await atualizarCatalogo();
          }
        } catch (causa) {
          registrar(`Sincronização falhou: ${String(causa)}`);
        }

        if (foiCancelado()) return;

        agendamento = setTimeout(() => void rodar(), sincronizador.proximaTentativaEmMs);
        // `unref` para o relógio não segurar o processo aberto no fechamento:
        // sem isto o serviço levaria segundos para parar, e o instalador
        // desistiria de esperar.
        agendamento.unref();
      };

      void rodar();

      return (): void => {
        cancelado = true;
        if (agendamento !== undefined) clearTimeout(agendamento);
      };
    },
  };
}

/** O erro como o servidor o descreve. */
const esquemaErro = z.object({
  erro: z.object({ codigo: z.string(), mensagem: z.string() }),
});

/**
 * Respostas que passam sozinhas: alguém abre o caixa, ou o servidor — que ainda
 * não conhece esta rota — é atualizado.
 */
const PASSAM_COM_O_TEMPO = new Set(["CAIXA_FECHADO", "NAO_ENCONTRADO"]);

/** O servidor de pé, mas sem poder atender ninguém. */
const SERVIDOR_PARADO = new Set(["BANCO_INDISPONIVEL", "EM_MANUTENCAO"]);

/**
 * Envia uma venda da fila ao servidor e traduz a resposta.
 *
 * A dúvida cai sempre para o lado de guardar: só é recusada a venda que o
 * servidor **explicou** que não aceita. Credencial errada, limite de pedidos,
 * um 404 sem explicação de um servidor antigo — nada disso é defeito da venda,
 * e dá-la por recusada tiraria do envio vendas perfeitamente boas.
 */
function envioHttp(
  api: string,
  buscar: typeof fetch,
  cabecalhos: Readonly<Record<string, string>>,
): EnvioDeVendas {
  return {
    sondar: async () => {
      try {
        const resposta = await buscar(`${api}/saude/pronto`, {
          signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
        });

        return resposta.ok ? undefined : `servidor respondeu ${String(resposta.status)}`;
      } catch (causa) {
        return String(causa);
      }
    },

    enviar: async (venda) => {
      const { id, total: _total, ...dados } = venda;
      let resposta: Response;

      try {
        resposta = await buscar(`${api}/api/sincronizacao/vendas`, {
          method: "POST",
          headers: { ...cabecalhos, "content-type": "application/json" },
          body: JSON.stringify({ chave: id, ...dados }),
          signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
        });
      } catch (causa) {
        return { tipo: "INDISPONIVEL", motivo: String(causa) };
      }

      const corpo: unknown = await resposta.json().catch(() => undefined);

      if (resposta.ok) {
        const { jaExistia } = (corpo ?? {}) as { readonly jaExistia?: unknown };

        return { tipo: jaExistia === true ? "JA_EXISTIA" : "ACEITA" };
      }

      return interpretarFalha(resposta.status, corpo);
    },
  };
}

function interpretarFalha(status: number, corpo: unknown): ResultadoEnvio {
  const erro = esquemaErro.safeParse(corpo).data?.erro;
  const motivo =
    erro === undefined
      ? `servidor respondeu ${String(status)}`
      : `${erro.mensagem} (${erro.codigo})`;

  if (erro !== undefined && SERVIDOR_PARADO.has(erro.codigo)) {
    return { tipo: "INDISPONIVEL", motivo };
  }

  // 401 e 429 valem para todas as vendas da fila, não para esta.
  if ([401, 408, 429, 502, 503, 504].includes(status)) {
    return { tipo: "INDISPONIVEL", motivo };
  }

  if (erro !== undefined && PASSAM_COM_O_TEMPO.has(erro.codigo)) {
    return { tipo: "ADIADA", motivo };
  }

  return erro !== undefined && [400, 403, 404, 422].includes(status)
    ? { tipo: "RECUSADA", motivo: erro.mensagem }
    : { tipo: "ADIADA", motivo };
}

function caminho(pasta: string, nome: string): string {
  // Concatenação simples em vez de `node:path`: a pasta vem da configuração
  // gravada pelo instalador, e o separador de barra funciona nos três sistemas.
  return `${pasta.replace(/[/\\]$/, "")}/${nome}`;
}
