/** O que o servidor conta sobre o módulo fiscal. */

export interface Opcao {
  readonly codigo: string;
  readonly descricao: string;
}

export interface SituacaoIcms extends Opcao {
  /** Só as que combinam com ela no regime da loja. */
  readonly naturezas: readonly Opcao[];
}

export interface SituacaoFiscal {
  readonly ativo: boolean;
  /** Por que a loja não pode emitir agora. Ausente: pode. */
  readonly impedimento?: string;
  /** `AAAA-MM-DD`. Ausente: o regime da loja não informa. */
  readonly classificacaoObrigatoriaDesde?: string;
  readonly origens: readonly Opcao[];
  readonly situacoesIcms: readonly SituacaoIcms[];
}

export interface RegraDeImposto {
  readonly id: string;
  readonly nome: string;
  readonly situacaoIcms: string;
  readonly natureza: string;
  readonly classificacaoReforma?: string;
  readonly ativo: boolean;
  readonly exigeCest: boolean;
  /** `false` numa regra ativa: a loja mudou de regime, ou a lei mudou. */
  readonly serve: boolean;
  readonly produtos: number;
}

/** `2027-03-01` → `01/03/2027`, sem passar por `Date` e pelo fuso. */
export function dataPorExtenso(dia: string): string {
  return dia.split("-").reverse().join("/");
}
