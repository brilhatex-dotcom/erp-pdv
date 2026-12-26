import { DomainError } from "../shared/DomainError.js";

/**
 * Por que a nota não saiu, nas palavras do ERP.
 *
 * O código do provedor e o da SEFAZ param no adapter (ADR-0015): aqui só
 * interessa o que fazer em seguida.
 */
export type CategoriaErroFiscal =
  /** Dado errado: corrigir e enviar de novo. */
  | "REJEICAO_VALIDACAO"
  /** A loja está irregular ou incompleta: resolver o cadastro. */
  | "REJEICAO_CADASTRAL"
  /** Já existe nota com esta referência: consultar, nunca reenviar. */
  | "DUPLICIDADE"
  | "SERVICO_INDISPONIVEL"
  | "CREDENCIAL_INVALIDA"
  | "CERTIFICADO_VENCIDO"
  | "LIMITE_PLANO_EXCEDIDO"
  | "ERRO_INTERNO_PROVEDOR";

export class ErroFiscal extends DomainError {
  readonly tipo = "REGRA_NEGOCIO" as const;
  readonly codigo: string;

  constructor(
    readonly categoria: CategoriaErroFiscal,
    mensagem: string,
    detalhes?: Readonly<Record<string, unknown>>,
  ) {
    super(mensagem, detalhes);
    this.codigo = `FISCAL_${categoria}`;
  }

  /**
   * Repetir igual dá o mesmo resultado: alguém precisa corrigir.
   *
   * Todo o resto passa sozinho ou depende de alguém fora da loja, e por isso o
   * envio continua sendo tentado.
   */
  get exigeCorrecao(): boolean {
    return (
      this.categoria === "REJEICAO_VALIDACAO" || this.categoria === "REJEICAO_CADASTRAL"
    );
  }
}
