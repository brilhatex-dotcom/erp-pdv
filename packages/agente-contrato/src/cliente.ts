import type { DadosCupom } from "@erp/printing";

import type {
  AlvoDoTeste,
  EscolhaDeImpressora,
  ImpressoraNoAgente,
} from "./impressora.js";
import { CABECALHO_SEGREDO, ENDERECO_AGENTE, ROTAS } from "./rotas.js";
import type {
  EstadoConexaoNoAgente,
  ResultadoFinalizacaoNoAgente,
  ResultadoItemNoAgente,
  ResultadoPagamentoNoAgente,
  ResumoSincronizacaoNoAgente,
  VendaNoAgente,
  VendaParaAssumir,
} from "./tipos.js";

/**
 * A tela falando com o Agente Local.
 *
 * ### Nada aqui pode lançar por falta de Agente
 *
 * A estação pode estar sem Agente: em desenvolvimento, num tablet, ou porque o
 * serviço não subiu. Isso **não é erro** — é ausência de contingência e de
 * impressora, e a tela precisa continuar vendendo contra o servidor da loja.
 *
 * Por isso `disponivel()` existe e as chamadas de impressão nunca rejeitam. As
 * de venda offline rejeitam, porque quem as chama já sabe que precisa do Agente.
 *
 * ### O tempo é curto de propósito
 *
 * O Agente está na mesma máquina: se não respondeu em um segundo, não vai
 * responder. Esperar mais congelaria a tela no meio da bipada — e o operador
 * está com fila.
 */

const TEMPO_LIMITE_MS = 1000;

/**
 * O que depende de mais que a memória do Agente espera mais: a impressora de
 * rede tem três segundos para responder, o disco lento segura a gravação da
 * venda, e o envio da fila fala com o servidor. Desistir antes diria "cupom não
 * impresso" com o papel saindo.
 */
const TEMPO_IMPRESSAO_MS = 6000;
const TEMPO_GRAVACAO_MS = 6000;
const TEMPO_ENVIO_MS = 10_000;

export type AvisoDeImpressao =
  | { readonly tipo: "IMPRESSO" }
  /** Não há impressora no Agente: imprimir pelo navegador. */
  | { readonly tipo: "SEM_IMPRESSORA" }
  | { readonly tipo: "NAO_IMPRESSO"; readonly mensagem: string };

export interface OpcoesClienteAgente {
  /** Segredo gravado na instalação, compartilhado com o Agente. */
  readonly segredo: string;
  readonly endereco?: string;
  /** Injetado no teste; em produção é o `fetch` do navegador. */
  readonly buscar?: typeof fetch;
}

export class AgenteIndisponivel extends Error {
  constructor(mensagem = "O agente desta estação não respondeu.") {
    super(mensagem);
    this.name = "AgenteIndisponivel";
  }
}

export class ClienteAgente {
  readonly #endereco: string;
  readonly #segredo: string;
  readonly #buscar: typeof fetch;

  constructor(opcoes: OpcoesClienteAgente) {
    this.#endereco = opcoes.endereco ?? ENDERECO_AGENTE;
    this.#segredo = opcoes.segredo;
    this.#buscar = opcoes.buscar ?? globalThis.fetch.bind(globalThis);
  }

  /** Verdadeiro quando há Agente nesta estação. Nunca lança. */
  async disponivel(): Promise<boolean> {
    try {
      const resposta = await this.#chamar(ROTAS.saude);
      return resposta.ok;
    } catch {
      return false;
    }
  }

  async estado(): Promise<EstadoConexaoNoAgente> {
    return this.#json<EstadoConexaoNoAgente>(ROTAS.estado);
  }

  async iniciarVenda(dados: {
    readonly estacaoId: string;
    readonly operadorId: string;
  }): Promise<VendaNoAgente> {
    return this.#json<VendaNoAgente>(ROTAS.iniciarVenda, dados);
  }

  /** Passa para a estação a venda que o servidor deixou pela metade. */
  async assumirVenda(venda: VendaParaAssumir): Promise<ResultadoItemNoAgente> {
    return this.#json<ResultadoItemNoAgente>(ROTAS.assumirVenda, venda);
  }

  async adicionarItem(codigo: string): Promise<ResultadoItemNoAgente> {
    return this.#json<ResultadoItemNoAgente>(ROTAS.item, { codigo });
  }

  async registrarPagamento(
    forma: string,
    valor: string,
  ): Promise<ResultadoPagamentoNoAgente> {
    return this.#json<ResultadoPagamentoNoAgente>(ROTAS.pagamento, { forma, valor });
  }

  /** O identificador deixa repetir sem medo quando a resposta se perde. */
  async finalizar(vendaId: string): Promise<ResultadoFinalizacaoNoAgente> {
    return this.#json<ResultadoFinalizacaoNoAgente>(
      ROTAS.finalizar,
      { vendaId },
      TEMPO_GRAVACAO_MS,
    );
  }

  async cancelar(): Promise<void> {
    await this.#json(ROTAS.cancelar, {});
  }

  async sincronizar(): Promise<ResumoSincronizacaoNoAgente> {
    return this.#json<ResumoSincronizacaoNoAgente>(ROTAS.sincronizar, {}, TEMPO_ENVIO_MS);
  }

  /**
   * Imprime o cupom **sem nunca lançar**.
   *
   * Chamada depois de a venda estar gravada: qualquer problema é aviso.
   */
  async imprimirCupom(dados: {
    readonly cupom: DadosCupom;
    readonly houveDinheiro: boolean;
    /** Colunas do papel (32 no de 58 mm, 48 no de 80 mm). Ausente: a do Agente. */
    readonly colunas?: number | undefined;
  }): Promise<AvisoDeImpressao> {
    try {
      return await this.#json<AvisoDeImpressao>(
        ROTAS.imprimirCupom,
        dados,
        TEMPO_IMPRESSAO_MS,
      );
    } catch {
      // A venda já está gravada. O operador precisa saber do cupom, não de um
      // erro de rede local.
      return {
        tipo: "NAO_IMPRESSO",
        mensagem: "Cupom não impresso. A venda foi registrada normalmente.",
      };
    }
  }

  /**
   * Abre a gaveta. Falha vira aviso, nunca exceção.
   *
   * Sem impressora não há gaveta, porque é ela quem a abre — e isso não é
   * aviso: repetido a cada venda, ensinaria o operador a ignorar avisos.
   */
  async abrirGaveta(): Promise<string | undefined> {
    try {
      const aviso = await this.#json<AvisoDeImpressao>(
        ROTAS.abrirGaveta,
        {},
        TEMPO_IMPRESSAO_MS,
      );

      return aviso.tipo === "NAO_IMPRESSO" ? aviso.mensagem : undefined;
    } catch {
      return "Gaveta não abriu.";
    }
  }

  /**
   * A impressora deste caixa e as que o Windows dele conhece.
   *
   * `undefined` quando o Agente é de uma versão que ainda não sabe responder: a
   * tela se atualiza sozinha pelo servidor, e ele não (ADR-0036).
   */
  async impressora(): Promise<ImpressoraNoAgente | undefined> {
    const resposta = await this.#chamar(ROTAS.impressora, undefined, TEMPO_IMPRESSAO_MS);

    if (resposta.status === 404) return undefined;
    if (!resposta.ok) throw new AgenteIndisponivel();

    return (await resposta.json()) as ImpressoraNoAgente;
  }

  /** Testa a escolha que está na tela, **antes** de guardá-la. */
  async testarImpressora(
    escolha: EscolhaDeImpressora,
    alvo: AlvoDoTeste,
  ): Promise<AvisoDeImpressao> {
    return this.#json<AvisoDeImpressao>(
      ROTAS.testarImpressora,
      { escolha, alvo },
      TEMPO_IMPRESSAO_MS,
    );
  }

  /** Vale a partir do próximo cupom, sem reiniciar nada. */
  async escolherImpressora(escolha: EscolhaDeImpressora): Promise<void> {
    await this.#json(ROTAS.escolherImpressora, escolha, TEMPO_GRAVACAO_MS);
  }

  async #json<T>(caminho: string, corpo?: unknown, limiteMs?: number): Promise<T> {
    const resposta = await this.#chamar(caminho, corpo, limiteMs);

    if (!resposta.ok) throw new AgenteIndisponivel();

    return (await resposta.json()) as T;
  }

  /** Com corpo, é `POST`; sem, é `GET`. */
  async #chamar(
    caminho: string,
    corpo?: unknown,
    limiteMs = TEMPO_LIMITE_MS,
  ): Promise<Response> {
    const cancelamento = AbortSignal.timeout(limiteMs);

    try {
      return await this.#buscar(`${this.#endereco}${caminho}`, {
        method: corpo === undefined ? "GET" : "POST",
        headers: {
          [CABECALHO_SEGREDO]: this.#segredo,
          ...(corpo === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
        signal: cancelamento,
      });
    } catch (causa) {
      // `fetch` rejeita por rede, por CORS e por tempo esgotado. Para quem
      // chama, os três significam a mesma coisa: não há Agente respondendo.
      throw new AgenteIndisponivel(String(causa));
    }
  }
}
