import { normalizarParaBusca } from "@erp/utils";

import type { Prisma, PrismaClient } from "../gerado/index.js";

/**
 * O que falta para os produtos saírem numa nota.
 *
 * Quais regras servem hoje, e quais exigem CEST, quem diz é o domínio: chegam
 * aqui como listas de identificadores. Escrever isso em SQL faria a tela e a
 * emissão discordarem na primeira nota técnica.
 */

export interface FiltroPendenciaFiscal {
  readonly perfisQueServem: readonly string[];
  readonly perfisQueExigemCest: readonly string[];
  readonly categoriaId?: string | undefined;
  readonly termo?: string | undefined;
  readonly limite: number;
}

export interface ProdutoSemDadosFiscais {
  readonly id: string;
  readonly sku: string;
  readonly descricao: string;
  readonly ncm?: string | undefined;
  readonly cest?: string | undefined;
  readonly perfilTributarioId?: string | undefined;
}

export interface ProdutosSemDadosFiscais {
  /** Todos os que casam com o filtro, e não só os devolvidos. */
  readonly total: number;
  readonly itens: readonly ProdutoSemDadosFiscais[];
}

export async function produtosSemDadosFiscais(
  prisma: PrismaClient,
  filtro: FiltroPendenciaFiscal,
): Promise<ProdutosSemDadosFiscais> {
  const termo = (filtro.termo ?? "").trim();
  const onde: Prisma.ProdutoWhereInput = {
    ativo: true,
    ...(filtro.categoriaId === undefined ? {} : { categoriaId: filtro.categoriaId }),
    AND: [
      {
        OR: [
          { ncm: null },
          { perfilTributarioId: null },
          { perfilTributarioId: { notIn: [...filtro.perfisQueServem] } },
          { cest: null, perfilTributarioId: { in: [...filtro.perfisQueExigemCest] } },
        ],
      },
      termo === ""
        ? {}
        : {
            OR: [
              { descricaoBusca: { contains: normalizarParaBusca(termo) } },
              { sku: termo },
              { codigoBarras: termo },
            ],
          },
    ],
  };

  const [total, linhas] = await Promise.all([
    prisma.produto.count({ where: onde }),
    prisma.produto.findMany({
      where: onde,
      select: {
        id: true,
        sku: true,
        descricao: true,
        ncm: true,
        cest: true,
        perfilTributarioId: true,
      },
      orderBy: { descricao: "asc" },
      take: filtro.limite,
    }),
  ]);

  return {
    total,
    itens: linhas.map((linha) => ({
      id: linha.id,
      sku: linha.sku,
      descricao: linha.descricao,
      ncm: linha.ncm ?? undefined,
      cest: linha.cest ?? undefined,
      perfilTributarioId: linha.perfilTributarioId ?? undefined,
    })),
  };
}

/** Quantos produtos ativos usam cada regra: é o tamanho de mexer nela. */
export async function produtosPorPerfil(
  prisma: PrismaClient,
): Promise<ReadonlyMap<string, number>> {
  const linhas = await prisma.produto.groupBy({
    by: ["perfilTributarioId"],
    where: { ativo: true, perfilTributarioId: { not: null } },
    _count: true,
  });

  return new Map(
    linhas.map((linha) => [linha.perfilTributarioId as string, linha._count]),
  );
}
