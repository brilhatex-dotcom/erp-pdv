/**
 * Para onde um aviso do Início leva, e como a tela deve abrir.
 *
 * Só o que muda a **abertura** da tela. Depois disso ela é dona do próprio
 * filtro, como se a pessoa tivesse chegado pelo menu.
 */

export type SituacaoDeEstoque =
  "TODOS" | "ABAIXO_DO_MINIMO" | "NEGATIVO" | "ZERADO" | "COM_SALDO";

export type Destino =
  | { readonly secao: "RELATORIOS" | "COPIAS" }
  | { readonly secao: "ESTOQUE"; readonly situacao: SituacaoDeEstoque }
  | {
      readonly secao: "FINANCEIRO";
      readonly aba: "RECEBER" | "PAGAR";
      readonly apenasVencidos: boolean;
    }
  /** `desde`: `AAAA-MM-DD`, o dia do caixa mais antigo ainda aberto. */
  | { readonly secao: "CAIXAS"; readonly desde?: string };
