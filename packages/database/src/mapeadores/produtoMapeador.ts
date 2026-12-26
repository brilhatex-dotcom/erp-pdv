import {
  CEST,
  CodigoBarras,
  ehOrigemMercadoria,
  Embalagem,
  NCM,
  Produto,
  ReferenciaProduto,
} from "@erp/domain";

import type {
  Embalagem as EmbalagemLinha,
  Produto as ProdutoLinha,
  ReferenciaProduto as ReferenciaLinha,
} from "../gerado/index.js";
import {
  ouNulo,
  paraDinheiro,
  paraId,
  paraIdOpcional,
  paraQuantidade,
  paraUnidade,
} from "./comuns.js";

export type ProdutoCompleto = ProdutoLinha & {
  readonly referencias: readonly ReferenciaLinha[];
  readonly embalagens: readonly EmbalagemLinha[];
};

/** Linha do banco → agregado. */
export function paraDominio(linha: ProdutoCompleto): Produto {
  return Produto.reconstituir({
    id: paraId(linha.id),
    sku: linha.sku,
    descricao: linha.descricao,
    descricaoPdv: linha.descricaoPdv,
    tipo: linha.tipo,
    unidadeBase: paraUnidade(linha.unidadeBase),
    precoVenda: paraDinheiro(linha.precoVenda),
    custo: paraDinheiro(linha.custo),
    codigoBarras:
      linha.codigoBarras === null
        ? undefined
        : // Já validado quando foi gravado; reconstituição não revalida.
          CodigoBarras.criarInterno(linha.codigoBarras).unwrap(),
    codigoBalanca: linha.codigoBalanca ?? undefined,
    categoriaId: paraIdOpcional(linha.categoriaId),
    perfilTributarioId: paraIdOpcional(linha.perfilTributarioId),
    ncm: linha.ncm === null ? undefined : NCM.criar(linha.ncm).unwrap(),
    cest: linha.cest === null ? undefined : CEST.criar(linha.cest).unwrap(),
    origem: ehOrigemMercadoria(linha.origem) ? linha.origem : undefined,
    ativo: linha.ativo,
    // O mínimo vive na unidade base: a mesma do produto, como na gravação.
    estoqueMinimo:
      linha.estoqueMinimo === null
        ? undefined
        : paraQuantidade(linha.estoqueMinimo, linha.unidadeBase),
    fornecedorId: paraIdOpcional(linha.fornecedorId),
    imagemId: paraIdOpcional(linha.imagemId),
    botaoRapido: linha.botaoRapido,
    referencias: linha.referencias.map((referencia) =>
      ReferenciaProduto.criar(referencia.tipo, referencia.valor).unwrap(),
    ),
    embalagens: linha.embalagens.map((embalagem) =>
      Embalagem.criar(
        paraUnidade(embalagem.unidade),
        embalagem.fator,
        embalagem.codigoBarras === null
          ? undefined
          : CodigoBarras.criarInterno(embalagem.codigoBarras).unwrap(),
      ).unwrap(),
    ),
  });
}

/** Agregado → colunas para gravar. */
export function paraLinha(
  produto: Produto,
): Omit<ProdutoLinha, "criadoEm" | "atualizadoEm"> {
  return {
    id: produto.id.valor,
    sku: produto.sku,
    descricao: produto.descricao,
    descricaoPdv: produto.descricaoPdv,
    descricaoBusca: produto.descricaoBusca,
    tipo: produto.tipo,
    unidadeBase: produto.unidadeBase.codigo,
    precoVenda: produto.precoVenda.centavos,
    custo: produto.custo.centavos,
    codigoBarras: ouNulo(produto.codigoBarras?.valor),
    codigoBalanca: ouNulo(produto.codigoBalanca),
    categoriaId: ouNulo(produto.categoriaId?.valor),
    perfilTributarioId: ouNulo(produto.perfilTributarioId?.valor),
    ncm: ouNulo(produto.ncm?.valor),
    cest: ouNulo(produto.cest?.valor),
    origem: produto.origem,
    ativo: produto.ativo,
    estoqueMinimo: ouNulo(produto.estoqueMinimo?.milesimos),
    fornecedorId: ouNulo(produto.fornecedorId?.valor),
    imagemId: ouNulo(produto.imagemId?.valor),
    botaoRapido: produto.botaoRapido,
  };
}
