import type { RegimeTributario } from "../cadastros/Empresa.js";

/**
 * O que a SEFAZ aceita numa NFC-e — **dado, com data**, e não regra espalhada.
 *
 * Mudança de nota técnica é uma entrada nova no começo de `VERSOES`, com o dia
 * em que passa a valer. A entrada antiga fica: documento de um dia anterior
 * continua sendo conferido pela regra daquele dia (ARQUITETURA.md §15.7).
 *
 * Fontes, conferidas em 26/12/2026: regras I08-150, N12a-20, N12a-40 e N12a-44
 * (NT 2023.003 e NT 2026.002), N12a-81 e N12a-91 para o MEI (NT 2024.001) e o
 * Ato Conjunto RFB/CGIBS 7/2026 para o prazo da reforma no Simples.
 *
 * Ficam de fora os códigos que dependem do estado (CSOSN 900, CFOP 5.949):
 * entram quando houver loja num estado que os use.
 */

/** Situação do ICMS no Simples Nacional. */
export const SITUACOES_ICMS = {
  "102": "Tributado pelo Simples, sem crédito",
  "500": "ICMS já pago antes, por substituição tributária",
  "300": "Imune",
  "400": "Não tributado pelo Simples",
  "103": "Isento pela faixa de faturamento",
} as const;

export type SituacaoIcms = keyof typeof SITUACOES_ICMS;

/** Natureza da venda (CFOP), só as que cabem numa NFC-e. */
export const NATUREZAS_DE_VENDA = {
  "5102": "Venda de mercadoria comprada para revender",
  "5101": "Venda de produto feito na loja",
  "5405": "Revenda com o ICMS já pago por substituição",
  "5656": "Venda de combustível, gás ou lubrificante",
  "5667": "Venda de combustível a consumidor de outro estado",
  "5115": "Venda de mercadoria recebida em consignação",
  "5104": "Revenda feita fora da loja",
  "5103": "Venda, fora da loja, de produto feito nela",
} as const;

export type NaturezaDeVenda = keyof typeof NATUREZAS_DE_VENDA;

/**
 * Regimes em que o sistema sabe emitir.
 *
 * O regime normal e o Simples acima do sublimite destacam ICMS com alíquota e
 * base de cálculo na nota: outro conjunto de códigos e um motor de cálculo que
 * ainda não existe (ADR-0039).
 */
export type RegimeAtendido = Extract<RegimeTributario, "SIMPLES_NACIONAL" | "MEI">;

export function regimeAtendido(regime: RegimeTributario): regime is RegimeAtendido {
  return regime === "SIMPLES_NACIONAL" || regime === "MEI";
}

/** Situação do ICMS → naturezas que combinam com ela. */
export type CombinacoesAceitas = Readonly<
  Partial<Record<SituacaoIcms, readonly NaturezaDeVenda[]>>
>;

interface VersaoDaTabela {
  /** `AAAA-MM-DD`, no calendário da loja. */
  readonly desde: string;
  readonly combinacoes: Readonly<Record<RegimeAtendido, CombinacoesAceitas>>;
  /** Regimes que passam a informar IBS e CBS, e desde quando. */
  readonly classificacaoDaReforma: Readonly<
    Partial<Record<RegimeAtendido, { readonly obrigatoriaDesde: string }>>
  >;
}

const REVENDA_E_PRODUCAO = ["5102", "5101", "5115", "5104", "5103"] as const;

const VERSOES: readonly VersaoDaTabela[] = [
  {
    desde: "2025-04-01",
    combinacoes: {
      SIMPLES_NACIONAL: {
        "102": REVENDA_E_PRODUCAO,
        "500": ["5405", "5656", "5667"],
        "300": REVENDA_E_PRODUCAO,
        "400": REVENDA_E_PRODUCAO,
        "103": REVENDA_E_PRODUCAO,
      },
      MEI: { "102": ["5102"], "300": ["5102"] },
    },
    classificacaoDaReforma: {
      // O MEI não informa o grupo de IBS e CBS (NT 2026.005).
      SIMPLES_NACIONAL: { obrigatoriaDesde: "2027-03-01" },
    },
  },
];

function versaoEm(dia: string): VersaoDaTabela {
  const vigente = VERSOES.find((versao) => versao.desde <= dia);

  // Dia anterior à primeira versão só acontece com relógio errado; a regra mais
  // antiga que se conhece é resposta melhor que nenhuma.
  return vigente ?? (VERSOES[VERSOES.length - 1] as VersaoDaTabela);
}

export function combinacoesAceitas(
  regime: RegimeAtendido,
  dia: string,
): CombinacoesAceitas {
  return versaoEm(dia).combinacoes[regime];
}

/** Desde quando o regime precisa da classificação da reforma. Ausente: não precisa. */
export function classificacaoObrigatoriaDesde(
  regime: RegimeAtendido,
  dia: string,
): string | undefined {
  return versaoEm(dia).classificacaoDaReforma[regime]?.obrigatoriaDesde;
}

/** Ponto de partida para quem nunca montou uma regra — a conferir com o contador. */
export interface ModeloDePerfil {
  readonly nome: string;
  readonly situacaoIcms: SituacaoIcms;
  readonly natureza: NaturezaDeVenda;
}

export function modelosDePerfil(regime: RegimeAtendido): readonly ModeloDePerfil[] {
  if (regime === "MEI") {
    return [{ nome: "Venda comum", situacaoIcms: "102", natureza: "5102" }];
  }

  return [
    { nome: "Revenda comum", situacaoIcms: "102", natureza: "5102" },
    { nome: "Imposto já pago (substituição)", situacaoIcms: "500", natureza: "5405" },
    { nome: "Feito na loja", situacaoIcms: "102", natureza: "5101" },
  ];
}
