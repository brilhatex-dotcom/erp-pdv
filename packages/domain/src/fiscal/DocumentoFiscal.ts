import { AggregateRoot } from "../shared/AggregateRoot.js";
import { ErroRegraNegocio } from "../shared/DomainError.js";
import type { Identificador } from "../shared/Identificador.js";
import { err, ok, type Result } from "../shared/Result.js";

import type { CategoriaErroFiscal, ErroFiscal } from "./ErroFiscal.js";

export type SituacaoDocumentoFiscal =
  /** Ainda não saiu, ou saiu e a resposta não voltou. */
  | "PENDENTE"
  /** Emitida na loja, sem a SEFAZ: vale para o cliente e falta transmitir. */
  | "CONTINGENCIA"
  | "AUTORIZADO"
  | "REJEITADO"
  | "CANCELADO"
  /** O número foi reservado e a nota não existiu: declarado à SEFAZ. */
  | "INUTILIZADO"
  /** A venda foi cancelada antes de a nota gastar um número. */
  | "DISPENSADO";

/** O que falta pedir ao provedor. */
export type PassoFiscal = "EMITIR" | "CONSULTAR" | "CANCELAR" | "INUTILIZAR";

export interface NumeracaoFiscal {
  readonly serie: number;
  readonly numero: number;
}

/** O que o provedor responde de uma nota que existe. */
export interface RetornoDaNota {
  readonly situacao: "AUTORIZADO" | "CONTINGENCIA";
  readonly chave: string;
  /** Ausente em contingência: o protocolo é da SEFAZ. */
  readonly protocolo?: string | undefined;
  readonly xml: string;
}

/** Cancelamento ou inutilização aceitos. */
export interface EventoConfirmado {
  readonly protocolo: string;
  readonly xml: string;
}

/** Uma mudança de situação. Só cresce: é o que responde ao Fisco. */
export interface FatoFiscal {
  readonly ocorridoEm: Date;
  readonly situacao: SituacaoDocumentoFiscal;
  readonly mensagem?: string | undefined;
  readonly protocolo?: string | undefined;
  readonly xml?: string | undefined;
}

export interface DadosDocumentoFiscal {
  readonly id: Identificador;
  readonly vendaId: Identificador;
  readonly estacaoId: Identificador;
  readonly situacao: SituacaoDocumentoFiscal;
  readonly numeracao?: NumeracaoFiscal | undefined;
  readonly envioSemResposta: boolean;
  readonly tentativas: number;
  readonly proximaTentativaEm?: Date | undefined;
  readonly chave?: string | undefined;
  readonly protocolo?: string | undefined;
  readonly erro?:
    { readonly categoria: CategoriaErroFiscal; readonly mensagem: string } | undefined;
  readonly motivoCancelamento?: string | undefined;
  readonly criadoEm: Date;
}

const SEGUNDO_MS = 1000;
/** Curto no começo, porque quase toda falha é um soluço da internet. */
const ESPERAS_MS = [10, 30, 60, 300].map((segundos) => segundos * SEGUNDO_MS);

/** A SEFAZ recusa justificativa com menos de 15 letras ou mais de 255. */
const TAMANHO_MAXIMO_JUSTIFICATIVA = 255;

/**
 * A nota de uma venda, do pedido até o desfecho.
 *
 * ### O identificador é a chave de idempotência
 *
 * O mesmo documento, enviado duas vezes, é a mesma nota para o provedor. E,
 * mesmo assim, resposta perdida leva a **consultar** antes de reenviar: duas
 * notas para uma venda são imposto em dobro, com prazo curto para desfazer.
 *
 * ### Quem manda é a venda
 *
 * Não há "cancelar a nota": cancela-se a venda, e a nota acompanha.
 */
export class DocumentoFiscal extends AggregateRoot {
  readonly vendaId: Identificador;
  readonly estacaoId: Identificador;
  readonly criadoEm: Date;
  #situacao: SituacaoDocumentoFiscal;
  #numeracao: NumeracaoFiscal | undefined;
  #envioSemResposta: boolean;
  #tentativas: number;
  #proximaTentativaEm: Date | undefined;
  #chave: string | undefined;
  #protocolo: string | undefined;
  #erro: DadosDocumentoFiscal["erro"];
  #motivoCancelamento: string | undefined;
  readonly #fatos: FatoFiscal[] = [];

  private constructor(dados: DadosDocumentoFiscal) {
    super(dados.id);
    this.vendaId = dados.vendaId;
    this.estacaoId = dados.estacaoId;
    this.criadoEm = dados.criadoEm;
    this.#situacao = dados.situacao;
    this.#numeracao = dados.numeracao;
    this.#envioSemResposta = dados.envioSemResposta;
    this.#tentativas = dados.tentativas;
    this.#proximaTentativaEm = dados.proximaTentativaEm;
    this.#chave = dados.chave;
    this.#protocolo = dados.protocolo;
    this.#erro = dados.erro;
    this.#motivoCancelamento = dados.motivoCancelamento;
  }

  static abrir(
    dados: Pick<DadosDocumentoFiscal, "id" | "vendaId" | "estacaoId">,
    agora: Date,
  ): DocumentoFiscal {
    const documento = new DocumentoFiscal({
      ...dados,
      situacao: "PENDENTE",
      envioSemResposta: false,
      tentativas: 0,
      proximaTentativaEm: agora,
      criadoEm: agora,
    });
    documento.#fatos.push({ ocorridoEm: agora, situacao: "PENDENTE" });

    return documento;
  }

  static reconstituir(dados: DadosDocumentoFiscal): DocumentoFiscal {
    return new DocumentoFiscal(dados);
  }

  get situacao(): SituacaoDocumentoFiscal {
    return this.#situacao;
  }

  get numeracao(): NumeracaoFiscal | undefined {
    return this.#numeracao;
  }

  get envioSemResposta(): boolean {
    return this.#envioSemResposta;
  }

  get tentativas(): number {
    return this.#tentativas;
  }

  /** Ausente: não há mais nada a pedir ao provedor. */
  get proximaTentativaEm(): Date | undefined {
    return this.#proximaTentativaEm;
  }

  get chave(): string | undefined {
    return this.#chave;
  }

  get protocolo(): string | undefined {
    return this.#protocolo;
  }

  get erro(): DadosDocumentoFiscal["erro"] {
    return this.#erro;
  }

  get motivoCancelamento(): string | undefined {
    return this.#motivoCancelamento;
  }

  /** A justificativa que a SEFAZ exige para cancelar ou inutilizar. */
  get justificativa(): string {
    return `Venda cancelada na loja: ${this.#motivoCancelamento ?? "não concluída"}`.slice(
      0,
      TAMANHO_MAXIMO_JUSTIFICATIVA,
    );
  }

  get podeReenviar(): boolean {
    return this.#situacao === "REJEITADO" && this.#motivoCancelamento === undefined;
  }

  get passo(): PassoFiscal | undefined {
    if (this.#proximaTentativaEm === undefined) return undefined;

    switch (this.#situacao) {
      case "PENDENTE":
        if (this.#envioSemResposta) return "CONSULTAR";
        return this.#motivoCancelamento === undefined ? "EMITIR" : "INUTILIZAR";
      case "CONTINGENCIA":
        return "CONSULTAR";
      case "REJEITADO":
        return "INUTILIZAR";
      case "AUTORIZADO":
        return "CANCELAR";
      /* v8 ignore next 4 -- inalcançável: situação final não tem próxima tentativa */
      case "CANCELADO":
      case "INUTILIZADO":
      case "DISPENSADO":
        return undefined;
    }
  }

  /**
   * Marca que o pedido vai sair, **antes** de sair.
   *
   * Se o servidor cair no meio, a marca é o que faz a próxima tentativa
   * consultar em vez de emitir de novo. O número, uma vez reservado, acompanha
   * o documento até o fim: a nota corrigida sai com ele.
   */
  iniciarEnvio(numeracao: NumeracaoFiscal): void {
    this.#numeracao ??= numeracao;
    this.#envioSemResposta = true;
  }

  registrarRetorno(retorno: RetornoDaNota, agora: Date): void {
    const { situacao, chave, protocolo, xml } = retorno;
    const repetido = this.#situacao === situacao;

    this.#situacao = situacao;
    this.#envioSemResposta = false;
    this.#chave = chave;
    this.#protocolo = protocolo;
    this.#erro = undefined;

    if (!repetido) this.#tentativas = 0;

    if (situacao === "CONTINGENCIA") {
      this.#esperar(agora);
      if (repetido) return;
    } else {
      // A venda pode ter sido cancelada enquanto a resposta não vinha.
      this.#proximaTentativaEm =
        this.#motivoCancelamento === undefined ? undefined : agora;
    }

    this.#fatos.push({ ocorridoEm: agora, situacao, protocolo, xml });
  }

  /** O provedor não conhece esta referência: o pedido se perdeu na ida. */
  registrarNaoEncontrada(agora: Date): void {
    this.#situacao = "PENDENTE";
    this.#envioSemResposta = false;
    this.#proximaTentativaEm = agora;
  }

  registrarFalha(erro: ErroFiscal, agora: Date): void {
    const passo = this.passo;
    this.#erro = { categoria: erro.categoria, mensagem: erro.mensagem };

    if (!erro.exigeCorrecao) {
      this.#esperar(agora);
      return;
    }

    this.#tentativas = 0;
    this.#envioSemResposta = false;
    this.#proximaTentativaEm = undefined;

    if (passo === "EMITIR" || passo === "CONSULTAR") {
      this.#situacao = "REJEITADO";
      if (this.#motivoCancelamento !== undefined) this.#dispensarOuInutilizar(agora);
    }

    this.#fatos.push({
      ocorridoEm: agora,
      situacao: this.#situacao,
      mensagem: erro.mensagem,
    });
  }

  reenviar(agora: Date): Result<void, ErroRegraNegocio> {
    if (!this.podeReenviar) {
      return err(
        new ErroRegraNegocio(
          "NOTA_NAO_RECUSADA",
          "Só uma nota recusada pode ser enviada de novo.",
          { situacao: this.#situacao },
        ),
      );
    }

    this.#situacao = "PENDENTE";
    this.#erro = undefined;
    this.#tentativas = 0;
    this.#proximaTentativaEm = agora;
    this.#fatos.push({ ocorridoEm: agora, situacao: "PENDENTE" });

    return ok(undefined);
  }

  /** A venda foi cancelada. O que resta fazer depende de até onde a nota foi. */
  acompanharCancelamento(motivo: string, agora: Date): void {
    if (this.#motivoCancelamento !== undefined) return;
    this.#motivoCancelamento = motivo;

    // Resposta por vir, ou nota sem a SEFAZ: antes de desfazer, é preciso saber
    // se ela existe.
    if (this.#envioSemResposta || this.#situacao === "CONTINGENCIA") return;

    this.#tentativas = 0;
    this.#erro = undefined;

    if (this.#situacao === "AUTORIZADO") {
      this.#proximaTentativaEm = agora;
      return;
    }

    this.#dispensarOuInutilizar(agora);
    if (this.#situacao === "DISPENSADO") {
      this.#fatos.push({ ocorridoEm: agora, situacao: "DISPENSADO", mensagem: motivo });
    }
  }

  registrarCancelamento(evento: EventoConfirmado, agora: Date): void {
    this.#encerrar("CANCELADO", evento, agora);
  }

  registrarInutilizacao(evento: EventoConfirmado, agora: Date): void {
    this.#encerrar("INUTILIZADO", evento, agora);
  }

  /** Entrega os fatos novos e esvazia a lista. */
  coletarFatos(): FatoFiscal[] {
    return this.#fatos.splice(0, this.#fatos.length);
  }

  #encerrar(
    situacao: "CANCELADO" | "INUTILIZADO",
    evento: EventoConfirmado,
    agora: Date,
  ): void {
    this.#situacao = situacao;
    this.#protocolo = evento.protocolo;
    this.#erro = undefined;
    this.#proximaTentativaEm = undefined;
    this.#fatos.push({
      ocorridoEm: agora,
      situacao,
      mensagem: this.#motivoCancelamento,
      protocolo: evento.protocolo,
      xml: evento.xml,
    });
  }

  #dispensarOuInutilizar(agora: Date): void {
    if (this.#numeracao === undefined) {
      this.#situacao = "DISPENSADO";
      this.#proximaTentativaEm = undefined;
    } else {
      this.#proximaTentativaEm = agora;
    }
  }

  #esperar(agora: Date): void {
    const espera = ESPERAS_MS[
      Math.min(this.#tentativas, ESPERAS_MS.length - 1)
    ] as number;
    this.#tentativas += 1;
    this.#proximaTentativaEm = new Date(agora.getTime() + espera);
  }
}
