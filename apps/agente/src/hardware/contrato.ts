/**
 * O que toda impressora do caixa sabe fazer.
 *
 * ### O resultado é valor, nunca exceção
 *
 * Impressora sem papel, desligada ou com a tampa aberta é **rotina** no balcão,
 * não excepcional. Quem chama precisa decidir o que fazer — e o que se faz
 * nunca é parar a venda (princípio 1).
 */

export type ResultadoImpressao =
  | { readonly tipo: "IMPRESSO" }
  | { readonly tipo: "FALHOU"; readonly motivo: string }
  /** Não há impressora nesta estação: quem pediu imprime por outro caminho. */
  | { readonly tipo: "SEM_IMPRESSORA" };

export interface Impressora {
  imprimir(bytes: Uint8Array): Promise<ResultadoImpressao>;
}
