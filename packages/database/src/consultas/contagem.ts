import { normalizarParaBusca } from "@erp/utils";

import { Prisma, type PrismaClient } from "../gerado/index.js";

/**
 * O que as telas da contagem mostram e nenhum caso de uso opera (ADR-0038).
 *
 * As consultas de quem **conta** não trazem saldo nem no tipo da resposta: o que
 * não sai do banco não vaza por engano na rota.
 */

export interface ContagemNaLista {
  readonly id: string;
  readonly nome: string;
  readonly situacao: string;
  readonly abertaEm: string;
  readonly abertaPor: string;
  readonly encerradaEm?: string | undefined;
  readonly encerradaPor?: string | undefined;
}

/** As abertas primeiro, e depois as mais recentes. */
export async function contagensDeEstoque(
  prisma: PrismaClient,
  limite: number,
): Promise<readonly ContagemNaLista[]> {
  const linhas = await prisma.contagemDeEstoque.findMany({
    include: {
      abertaPor: { select: { nome: true } },
      encerradaPor: { select: { nome: true } },
    },
    orderBy: [{ encerradaEm: { sort: "desc", nulls: "first" } }, { abertaEm: "desc" }],
    take: limite,
  });

  return linhas.map((linha) => ({
    id: linha.id,
    nome: linha.categoriaNome ?? "Loja inteira",
    situacao: linha.situacao,
    abertaEm: linha.abertaEm.toISOString(),
    abertaPor: linha.abertaPor.nome,
    encerradaEm: linha.encerradaEm?.toISOString(),
    encerradaPor: linha.encerradaPor?.nome,
  }));
}

const LIMITE_DA_BUSCA = 20;

export interface ProdutoParaContar {
  readonly id: string;
  readonly sku: string;
  readonly descricao: string;
  readonly unidade: string;
  readonly embalagens: readonly { readonly unidade: string; readonly fator: string }[];
}

export interface ProdutosParaContar {
  readonly itens: readonly ProdutoParaContar[];
  /** O termo era o código exato de um produto só: a tela já pode pedir a quantidade. */
  readonly exato: boolean;
  /** O código lido é o da embalagem: quem bipou o fardo está contando fardos. */
  readonly unidade?: string | undefined;
}

/**
 * Acha o produto que alguém tem na mão.
 *
 * Aceita mais do que o caixa: também o código de barras do fardo, que é o que
 * está virado para fora na pilha do depósito, e o código da balança. Desativado
 * aparece — o resto de um item fora de linha também se conta.
 */
export async function produtosParaContar(
  prisma: PrismaClient,
  termo: string,
): Promise<ProdutosParaContar> {
  const limpo = termo.trim();
  if (limpo === "") return { itens: [], exato: false };

  const normalizado = normalizarParaBusca(limpo).replace(/[\s\-./]/g, "");
  const incluir = { embalagens: { orderBy: { unidade: "asc" } } } as const;

  const porCodigo = await prisma.produto.findMany({
    where: {
      OR: [
        { codigoBarras: limpo },
        { sku: { in: [limpo, limpo.toUpperCase()] } },
        { codigoBalanca: limpo },
        { embalagens: { some: { codigoBarras: limpo } } },
        ...(normalizado === "" ? [] : [{ referencias: { some: { normalizado } } }]),
      ],
    },
    include: incluir,
    orderBy: { descricaoBusca: "asc" },
    take: LIMITE_DA_BUSCA,
  });
  const [unico, ...outros] = porCodigo;

  if (unico !== undefined && outros.length === 0) {
    return {
      itens: [apresentar(unico)],
      exato: true,
      unidade: unico.embalagens.find((atual) => atual.codigoBarras === limpo)?.unidade,
    };
  }

  // A mesma referência de fabricante serve a várias peças: escolher uma pela
  // pessoa seria contar no produto errado.
  if (unico !== undefined) return { itens: porCodigo.map(apresentar), exato: false };

  const achados = await prisma.produto.findMany({
    where: { descricaoBusca: { contains: normalizarParaBusca(limpo) } },
    include: incluir,
    orderBy: [{ ativo: "desc" }, { descricaoBusca: "asc" }],
    take: LIMITE_DA_BUSCA,
  });

  return { itens: achados.map(apresentar), exato: false };
}

function apresentar(
  linha: Prisma.ProdutoGetPayload<{ include: { embalagens: true } }>,
): ProdutoParaContar {
  return {
    id: linha.id,
    sku: linha.sku,
    descricao: linha.descricao,
    unidade: linha.unidadeBase,
    embalagens: linha.embalagens.map(({ unidade, fator }) => ({
      unidade,
      fator: fator.toString(),
    })),
  };
}

export interface NomesDaContagem {
  readonly produtos: ReadonlyMap<
    string,
    { readonly sku: string; readonly descricao: string }
  >;
  readonly usuarios: ReadonlyMap<string, string>;
}

/** Os nomes para mostrar ao lado dos lançamentos. */
export async function nomesDaContagem(
  prisma: PrismaClient,
  ids: { readonly produtos: readonly string[]; readonly usuarios: readonly string[] },
): Promise<NomesDaContagem> {
  const [produtos, usuarios] = await Promise.all([
    prisma.produto.findMany({
      where: { id: { in: [...new Set(ids.produtos)] } },
      select: { id: true, sku: true, descricao: true },
    }),
    prisma.usuario.findMany({
      where: { id: { in: [...new Set(ids.usuarios)] } },
      select: { id: true, nome: true },
    }),
  ]);

  return {
    produtos: new Map(produtos.map((atual) => [atual.id, atual])),
    usuarios: new Map(usuarios.map((atual) => [atual.id, atual.nome])),
  };
}

export interface ProdutoNaoContado {
  readonly produtoId: string;
  readonly sku: string;
  readonly descricao: string;
  readonly unidade: string;
  /** Milésimos em texto, com sinal. */
  readonly saldo: string;
}

/**
 * O que deveria estar na loja e ninguém contou.
 *
 * Só com saldo diferente de zero: o que o sistema já dá por acabado, e ninguém
 * achou, está certo. Os maiores primeiro, que são os que mais provavelmente
 * alguém esqueceu num canto — e não os que sumiram.
 */
export async function produtosNaoContados(
  prisma: PrismaClient,
  filtro: {
    readonly categoriaId: string | undefined;
    readonly contados: readonly string[];
    readonly limite: number;
  },
): Promise<{ readonly total: number; readonly itens: readonly ProdutoNaoContado[] }> {
  const daCategoria =
    filtro.categoriaId === undefined
      ? Prisma.empty
      : Prisma.sql`AND p."categoria_id" = ${filtro.categoriaId}::uuid`;

  const linhas = await prisma.$queryRaw<
    (Omit<ProdutoNaoContado, "saldo"> & { saldo: bigint; total: bigint })[]
  >`
    SELECT
      p."id"::text        AS "produtoId",
      p."sku"             AS "sku",
      p."descricao"       AS "descricao",
      p."unidade_base"    AS "unidade",
      s."milesimos"       AS "saldo",
      COUNT(*) OVER ()    AS "total"
    FROM "saldos_estoque" s
    JOIN "produtos" p ON p."id" = s."produto_id"
    WHERE s."milesimos" <> 0
      AND p."id" <> ALL(${[...filtro.contados]}::text[]::uuid[])
      ${daCategoria}
    ORDER BY ABS(s."milesimos") * GREATEST(s."custo_medio", 1) DESC, p."descricao_busca"
    LIMIT ${filtro.limite}
  `;

  return {
    total: Number(linhas[0]?.total ?? 0n),
    itens: linhas.map(({ total: _total, saldo, ...linha }) => ({
      ...linha,
      saldo: saldo.toString(),
    })),
  };
}

export interface ItemDoResultado {
  readonly produtoId: string;
  readonly sku: string;
  readonly descricao: string;
  readonly unidade: string;
  /** Milésimos. */
  readonly contado: bigint;
  readonly esperado: bigint;
  /** Centavos. */
  readonly custo: bigint | undefined;
}

/** O que a confirmação encontrou. Vazio enquanto a contagem não foi confirmada. */
export async function resultadoDaContagem(
  prisma: PrismaClient,
  contagemId: string,
): Promise<readonly ItemDoResultado[]> {
  const linhas = await prisma.itemDeContagem.findMany({
    where: { contagemId },
    include: { produto: { select: { sku: true, descricao: true, unidadeBase: true } } },
  });

  return linhas.map((linha) => ({
    produtoId: linha.produtoId,
    sku: linha.produto.sku,
    descricao: linha.produto.descricao,
    unidade: linha.produto.unidadeBase,
    contado: linha.contado,
    esperado: linha.esperado,
    custo: linha.custoUnitario ?? undefined,
  }));
}
