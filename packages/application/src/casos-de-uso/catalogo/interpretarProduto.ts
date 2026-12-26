import {
  CEST,
  CodigoBarras,
  type CodigoUnidade,
  Dinheiro,
  Embalagem,
  type DadosFiscaisDoProduto,
  type ErroValidacao,
  type Identificador,
  NCM,
  ORIGEM_PADRAO,
  type OrigemMercadoria,
  Quantidade,
  type Result,
  ReferenciaProduto,
  type TipoReferencia,
} from "@erp/domain";
import { textoOpcional } from "@erp/utils";

/**
 * Tradução do formulário de produto para objetos de valor.
 *
 * Mora na aplicação, e não em cada porta de entrada, pelo mesmo motivo de
 * `interpretar.ts` nos cadastros: a conversão é a mesma para a tela da
 * retaguarda, para a importação de planilha e para a entrada de mercadoria por
 * XML. Repetida em cada adapter, uma delas aceitaria um código de barras que a
 * outra recusa.
 *
 * Acumula os erros em vez de parar no primeiro: cadastro de produto é um
 * formulário longo, e descobrir um erro por vez é desperdício do tempo de quem
 * está cadastrando cem itens (CLAUDE.md §8, papel UX).
 */

export interface ReferenciaBruta {
  readonly tipo: TipoReferencia;
  readonly valor: string;
}

export interface EmbalagemBruta {
  readonly unidade: CodigoUnidade;
  /** Quantas unidades base a embalagem contém. */
  readonly fator: bigint;
  readonly codigoBarras?: string | undefined;
}

export function interpretarCodigoBarras(
  bruto: string | undefined,
  erros: ErroValidacao[],
): CodigoBarras | undefined {
  const texto = textoOpcional(bruto);
  if (texto === undefined) return undefined;

  const resultado = CodigoBarras.criar(texto);

  if (resultado.isErr()) {
    erros.push(resultado.error);
    return undefined;
  }

  return resultado.unwrap();
}

export function interpretarReferencias(
  brutas: readonly ReferenciaBruta[] | undefined,
  erros: ErroValidacao[],
): ReferenciaProduto[] {
  const referencias: ReferenciaProduto[] = [];

  for (const bruta of brutas ?? []) {
    const resultado = ReferenciaProduto.criar(bruta.tipo, bruta.valor);

    if (resultado.isErr()) {
      erros.push(resultado.error);
      continue;
    }

    referencias.push(resultado.unwrap());
  }

  return referencias;
}

export function interpretarEmbalagens(
  brutas: readonly EmbalagemBruta[] | undefined,
  erros: ErroValidacao[],
): Embalagem[] {
  const embalagens: Embalagem[] = [];

  for (const bruta of brutas ?? []) {
    // O código de barras da embalagem é opcional e independente: uma caixa sem
    // DUN-14 continua sendo uma caixa válida. Erro nele não descarta a
    // embalagem inteira, só o código.
    const codigoBarras = interpretarCodigoBarras(bruta.codigoBarras, erros);

    const resultado = Embalagem.criar(bruta.unidade, bruta.fator, codigoBarras);

    if (resultado.isErr()) {
      erros.push(resultado.error);
      continue;
    }

    embalagens.push(resultado.unwrap());
  }

  return embalagens;
}

/**
 * Converte centavos em `Dinheiro`.
 *
 * Recebe `bigint`, e não `number`: dinheiro atravessa a fronteira como inteiro
 * em texto (ADR-0019), e quem converte para número no caminho reintroduz o
 * `double` que o ADR-0009 proíbe.
 */
/**
 * O estoque mínimo, na unidade do produto. Ausente é "não acompanhar".
 *
 * Chega em milésimos, como toda quantidade que cruza a fronteira: 12 unidades
 * são `12000`, meio quilo é `500`.
 */
export function interpretarEstoqueMinimo(
  milesimos: bigint | undefined,
  unidade: CodigoUnidade,
  erros: ErroValidacao[],
): Quantidade | undefined {
  if (milesimos === undefined) return undefined;

  const resultado = Quantidade.deMilesimos(milesimos, unidade);

  if (resultado.isErr()) {
    erros.push(resultado.error);
    return undefined;
  }

  return resultado.unwrap();
}

export function interpretarCentavos(
  centavos: bigint | undefined,
  erros: ErroValidacao[],
): Dinheiro | undefined {
  if (centavos === undefined) return undefined;

  const resultado = Dinheiro.deCentavos(centavos);

  if (resultado.isErr()) {
    erros.push(resultado.error);
    return undefined;
  }

  return resultado.unwrap();
}

export interface FiscalBruto {
  readonly ncm?: string | undefined;
  readonly cest?: string | undefined;
  readonly origem?: OrigemMercadoria | undefined;
  readonly perfilTributarioId?: Identificador | undefined;
}

/** Ausente continua ausente: quem não vê os campos fiscais não os apaga. */
export function interpretarFiscal(
  bruto: FiscalBruto | undefined,
  erros: ErroValidacao[],
): DadosFiscaisDoProduto | undefined {
  if (bruto === undefined) return undefined;

  return {
    ncm: interpretarCodigoFiscal(bruto.ncm, (texto) => NCM.criar(texto), erros),
    cest: interpretarCodigoFiscal(bruto.cest, (texto) => CEST.criar(texto), erros),
    origem: bruto.origem ?? ORIGEM_PADRAO,
    perfilTributarioId: bruto.perfilTributarioId,
  };
}

export function interpretarCodigoFiscal<T>(
  bruto: string | undefined,
  criar: (texto: string) => Result<T, ErroValidacao>,
  erros: ErroValidacao[],
): T | undefined {
  const texto = textoOpcional(bruto);
  if (texto === undefined) return undefined;

  const resultado = criar(texto);
  if (resultado.isOk()) return resultado.unwrap();

  erros.push(resultado.error);

  return undefined;
}
