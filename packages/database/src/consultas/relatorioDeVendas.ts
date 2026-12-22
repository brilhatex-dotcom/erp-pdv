import { Prisma, type PrismaClient } from "../gerado/index.js";

/**
 * O que a loja vendeu no período, por todos os ângulos que o dono pergunta.
 *
 * ### Somado no banco, não na memória
 *
 * Um mês de mercadinho são dezenas de milhares de itens. Trazê-los para somar em
 * JavaScript ocuparia a mesma máquina que está rodando o caixa; aqui viajam só
 * as linhas do resultado.
 *
 * ### Todas as quebras batem com o total
 *
 * Por dia, por forma, por operador, por categoria e por produto somam **o mesmo
 * valor**, até o centavo. É a primeira coisa que o contador confere, e um
 * relatório que discorda de si mesmo perde a confiança de uma vez. Duas decisões
 * sustentam isso:
 *
 * - o total do item é refeito com o arredondamento do domínio (meio para cima,
 *   como `Dinheiro.escalar`), e o rateio do desconto já vem gravado;
 * - as consultas rodam num **retrato único** do banco (`RepeatableRead`). Sem
 *   ele, uma venda fechada entre a segunda e a terceira consulta apareceria
 *   numa quebra e não na outra.
 *
 * ### Dinheiro é líquido de troco
 *
 * Quem paga R$ 7 com uma nota de R$ 20 não gerou R$ 20 de venda. `pagamentos`
 * guarda o que foi **entregue**; o troco sai da linha de dinheiro, que é a única
 * forma que o devolve.
 */

export interface FiltroRelatorio {
  /** Início, inclusivo. */
  readonly de: Date;
  /** Fim, exclusivo. */
  readonly ate: Date;
  /** Nome IANA do fuso da loja: é ele que decide em que dia a venda caiu. */
  readonly fuso: string;
}

export interface RelatorioDeVendas {
  /** Dinheiro sempre em centavos, como texto (ADR-0019). */
  readonly resumo: {
    readonly quantidadeVendas: number;
    readonly totalBruto: string;
    readonly descontos: string;
    readonly totalVendido: string;
    readonly ticketMedio: string;
    /** Pode ser maior que o número de linhas em `porProduto`, que tem teto. */
    readonly produtosDistintos: number;
  };
  readonly porDia: readonly {
    readonly dia: string;
    readonly quantidadeVendas: number;
    readonly total: string;
  }[];
  readonly porForma: readonly { readonly forma: string; readonly total: string }[];
  readonly porOperador: readonly {
    readonly operadorId: string;
    readonly nome: string;
    readonly quantidadeVendas: number;
    readonly total: string;
  }[];
  readonly porCategoria: readonly {
    /** Ausente reúne os produtos sem categoria. */
    readonly categoriaId?: string | undefined;
    readonly nome: string;
    readonly total: string;
  }[];
  readonly porProduto: readonly {
    readonly produtoId: string;
    readonly sku: string;
    readonly descricao: string;
    readonly unidade: string;
    /** Milésimos. */
    readonly quantidade: string;
    readonly total: string;
  }[];
}

/** Além disso não é relatório, é exportação de banco. */
const MAXIMO_DE_PRODUTOS = 1000;

/**
 * Total do item. Divisão inteira com meio somado é o arredondamento meio para
 * cima de `Dinheiro.escalar` — vale porque `VendaItem` recusa
 * preço e quantidade negativos.
 */
export const TOTAL_BRUTO_DO_ITEM = Prisma.sql`((i."preco_unitario" * i."quantidade" + 500) / 1000)`;
export const TOTAL_DO_ITEM = Prisma.sql`(${TOTAL_BRUTO_DO_ITEM} - i."desconto" - i."desconto_rateado")`;

export function vendasDoPeriodo(filtro: FiltroRelatorio): Prisma.Sql {
  return Prisma.sql`
    v."status" = 'FINALIZADA'
    AND v."finalizada_em" >= ${filtro.de}
    AND v."finalizada_em" < ${filtro.ate}`;
}

export async function relatorioDeVendas(
  prisma: PrismaClient,
  filtro: FiltroRelatorio,
): Promise<RelatorioDeVendas> {
  const periodo = vendasDoPeriodo(filtro);

  // Uma linha por venda, com o total dela. Base das quebras que contam vendas:
  // juntar direto com os itens contaria a mesma venda uma vez por item.
  const totais = Prisma.sql`
    WITH totais AS (
      SELECT v."id", v."operador_id", v."finalizada_em",
             SUM(${TOTAL_BRUTO_DO_ITEM}) AS bruto,
             SUM(${TOTAL_DO_ITEM}) AS total
      FROM "vendas" v
      JOIN "venda_itens" i ON i."venda_id" = v."id"
      WHERE ${periodo}
      GROUP BY v."id"
    )`;

  const [resumo, distintos, porDia, porForma, porOperador, porCategoria, porProduto] =
    await prisma.$transaction(
      [
        prisma.$queryRaw<{ vendas: number; bruto: bigint; total: bigint }[]>`
          ${totais}
          SELECT COUNT(*)::int AS vendas,
                 COALESCE(SUM(bruto), 0)::bigint AS bruto,
                 COALESCE(SUM(total), 0)::bigint AS total
          FROM totais`,

        prisma.$queryRaw<{ produtos: number }[]>`
          SELECT COUNT(DISTINCT i."produto_id")::int AS produtos
          FROM "vendas" v JOIN "venda_itens" i ON i."venda_id" = v."id"
          WHERE ${periodo}`,

        prisma.$queryRaw<{ dia: string; vendas: number; total: bigint }[]>`
          ${totais}
          SELECT to_char("finalizada_em" AT TIME ZONE ${filtro.fuso}, 'YYYY-MM-DD') AS dia,
                 COUNT(*)::int AS vendas, SUM(total)::bigint AS total
          FROM totais GROUP BY 1 ORDER BY 1`,

        prisma.$queryRaw<{ forma: string; total: bigint }[]>`
          SELECT forma, SUM(valor)::bigint AS total
          FROM (
            SELECT p."forma" AS forma, p."valor" AS valor
            FROM "vendas" v JOIN "pagamentos" p ON p."venda_id" = v."id"
            WHERE ${periodo}
            UNION ALL
            SELECT 'DINHEIRO', -v."troco" FROM "vendas" v
            WHERE ${periodo} AND v."troco" > 0
          ) AS recebidos
          GROUP BY forma ORDER BY total DESC, forma`,

        prisma.$queryRaw<
          { id: string; nome: string | null; vendas: number; total: bigint }[]
        >`
          ${totais}
          SELECT t."operador_id"::text AS id, u."nome" AS nome,
                 COUNT(*)::int AS vendas, SUM(t.total)::bigint AS total
          FROM totais t LEFT JOIN "usuarios" u ON u."id" = t."operador_id"
          GROUP BY 1, 2 ORDER BY total DESC, id`,

        prisma.$queryRaw<{ id: string | null; nome: string | null; total: bigint }[]>`
          SELECT c."id"::text AS id, c."nome" AS nome, SUM(${TOTAL_DO_ITEM})::bigint AS total
          FROM "vendas" v
          JOIN "venda_itens" i ON i."venda_id" = v."id"
          JOIN "produtos" p ON p."id" = i."produto_id"
          LEFT JOIN "categorias" c ON c."id" = p."categoria_id"
          WHERE ${periodo}
          GROUP BY 1, 2 ORDER BY total DESC, nome`,

        // O nome é o do cadastro, e não o congelado no item: produto renomeado
        // no meio do mês precisa somar numa linha só.
        prisma.$queryRaw<
          {
            id: string;
            sku: string;
            descricao: string;
            unidade: string;
            quantidade: bigint;
            total: bigint;
          }[]
        >`
          SELECT p."id"::text AS id, p."sku" AS sku, p."descricao" AS descricao,
                 p."unidade_base" AS unidade,
                 SUM(i."quantidade")::bigint AS quantidade,
                 SUM(${TOTAL_DO_ITEM})::bigint AS total
          FROM "vendas" v
          JOIN "venda_itens" i ON i."venda_id" = v."id"
          JOIN "produtos" p ON p."id" = i."produto_id"
          WHERE ${periodo}
          GROUP BY p."id" ORDER BY total DESC, id
          LIMIT ${MAXIMO_DE_PRODUTOS}`,
      ],
      { isolationLevel: "RepeatableRead" },
    );

  const { vendas, bruto, total } = unicaLinha(resumo);

  return {
    resumo: {
      quantidadeVendas: vendas,
      totalBruto: bruto.toString(),
      descontos: (bruto - total).toString(),
      totalVendido: total.toString(),
      ticketMedio: (vendas === 0 ? 0n : total / BigInt(vendas)).toString(),
      produtosDistintos: unicaLinha(distintos).produtos,
    },
    porDia: porDia.map((linha) => ({
      dia: linha.dia,
      quantidadeVendas: linha.vendas,
      total: linha.total.toString(),
    })),
    porForma: porForma.map((linha) => ({
      forma: linha.forma,
      total: linha.total.toString(),
    })),
    porOperador: porOperador.map((linha) => ({
      operadorId: linha.id,
      nome: linha.nome ?? "—",
      quantidadeVendas: linha.vendas,
      total: linha.total.toString(),
    })),
    porCategoria: porCategoria.map((linha) => ({
      categoriaId: linha.id ?? undefined,
      nome: linha.nome ?? "Sem categoria",
      total: linha.total.toString(),
    })),
    porProduto: porProduto.map((linha) => ({
      produtoId: linha.id,
      sku: linha.sku,
      descricao: linha.descricao,
      unidade: linha.unidade,
      quantidade: linha.quantidade.toString(),
      total: linha.total.toString(),
    })),
  };
}

/** Agregação sem `GROUP BY` devolve exatamente uma linha, mesmo sem venda. */
export function unicaLinha<T>(linhas: readonly T[]): T {
  const [linha] = linhas;

  /* v8 ignore next -- inalcançável: ver o comentário acima */
  if (linha === undefined) throw new Error("Agregação sem linha de resultado");

  return linha;
}
