import type {
  ErroFiscal,
  EventoConfirmado,
  Identificador,
  NotaDeConsumidor,
  NumeracaoFiscal,
  Result,
  RetornoDaNota,
} from "@erp/domain";

/**
 * Quem emite a nota de verdade — ou de mentira, no treinamento (ADR-0040).
 *
 * O formato, o vocabulário e os códigos de erro do fornecedor param no adapter
 * (ADR-0015). Trocar de fornecedor é escrever outro.
 *
 * ### A referência é a chave de idempotência
 *
 * O mesmo comando, repetido com a mesma `referencia`, tem de dar a mesma nota.
 */
export interface ProvedorFiscal {
  emitir(comando: ComandoDeEmissao): Promise<Result<RetornoDaNota, ErroFiscal>>;
  /** `undefined`: o provedor não conhece esta referência. */
  consultar(
    referencia: Identificador,
  ): Promise<Result<RetornoDaNota | undefined, ErroFiscal>>;
  cancelar(comando: ComandoDeCancelamento): Promise<Result<EventoConfirmado, ErroFiscal>>;
  inutilizar(
    comando: ComandoDeInutilizacao,
  ): Promise<Result<EventoConfirmado, ErroFiscal>>;
}

export interface ComandoDeEmissao extends NumeracaoFiscal {
  readonly referencia: Identificador;
  readonly emitidaEm: Date;
  readonly nota: NotaDeConsumidor;
}

export interface ComandoDeCancelamento {
  readonly referencia: Identificador;
  readonly chave: string;
  readonly protocolo: string;
  readonly justificativa: string;
}

export interface ComandoDeInutilizacao extends NumeracaoFiscal {
  readonly referencia: Identificador;
  readonly justificativa: string;
}
