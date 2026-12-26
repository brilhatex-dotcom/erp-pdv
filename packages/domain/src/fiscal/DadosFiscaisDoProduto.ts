import type { Identificador } from "../shared/Identificador.js";

import type { CEST, NCM, OrigemMercadoria } from "./codigos.js";
import type { ContextoFiscal, PerfilTributario } from "./PerfilTributario.js";

/** O que a nota precisa saber do produto além de nome e preço. */
export interface DadosFiscaisDoProduto {
  readonly ncm?: NCM | undefined;
  readonly cest?: CEST | undefined;
  readonly origem: OrigemMercadoria;
  readonly perfilTributarioId?: Identificador | undefined;
}

/** O que falta para o produto sair numa nota. */
export type PendenciaFiscal = "SEM_NCM" | "SEM_REGRA" | "REGRA_NAO_SERVE" | "SEM_CEST";

/**
 * O que falta neste produto.
 *
 * Existe para a loja descobrir **antes** da venda: a nota recusada por falta de
 * NCM aparece com o cliente no balcão, e quem está no caixa não tem como
 * resolver.
 */
export function pendenciasFiscais(
  dados: Pick<DadosFiscaisDoProduto, "ncm" | "cest">,
  perfil: PerfilTributario | undefined,
  contexto: ContextoFiscal,
): readonly PendenciaFiscal[] {
  const pendencias: PendenciaFiscal[] = [];

  if (dados.ncm === undefined) pendencias.push("SEM_NCM");

  if (perfil === undefined) pendencias.push("SEM_REGRA");
  else if (!perfil.serveEm(contexto)) pendencias.push("REGRA_NAO_SERVE");

  if (perfil?.exigeCest === true && dados.cest === undefined) pendencias.push("SEM_CEST");

  return pendencias;
}
