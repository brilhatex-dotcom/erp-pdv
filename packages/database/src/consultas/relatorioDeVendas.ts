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
 *
 * ### Devolução desconta do dia em que aconteceu
 *
 * E não do dia da venda. O relatório de agosto já foi impresso e entregue ao
 * contador; uma troca feita em setembro não pode mudá-lo. É também de setembro o
 * caixa de onde o dinheiro saiu (`RegistrarDevolucao`). Toda quebra já vem
 * líquida; quem vendeu carrega a devolução, e não quem atendeu a troca — senão
 * o supervisor, que não vende, apareceria com total negativo.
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
    /** Devolvido **no período**, inclusive de venda anterior a ele. */
    readonly devolvido: string;
    /** Bruto − descontos − devolvido. É o que todas as quebras somam. */
    readonly totalVendido: string;
    /** Antes das devoluções: mede o tamanho da compra, não o que voltou. */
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
const TOTAL_BRUTO_DO_ITEM = Prisma.sql`((i."preco_unitario" * i."quantidade" + 500) / 1000)`;
const TOTAL_DO_ITEM = Prisma.sql`(${TOTAL_BRUTO_DO_ITEM} - i."desconto" - i."desconto_rateado")`;

type Intervalo = Omit<FiltroRelatorio, "fuso">;

function vendasDoPeriodo(filtro: Intervalo): Prisma.Sql {
  return Prisma.sql`
    v."status" = 'FINALIZADA'
    AND v."finalizada_em" >= ${filtro.de}
    AND v."finalizada_em" < ${filtro.ate}`;
}

function devolucoesDoPeriodo(filtro: Intervalo): Prisma.Sql {
  return Prisma.sql`
    d."ocorrida_em" >= ${filtro.de}
    AND d."ocorrida_em" < ${filtro.ate}`;
}

/**
 * CTE `movimento`: uma linha por item vendido, e uma **negativa** por item
 * devolvido. Vendas e margem somam a mesma origem, e por isso concordam.
 *
 * O custo só volta quando a mercadoria voltou para a prateleira. O iogurte
 * devolvido aberto foi para o lixo: a loja devolveu o dinheiro **e** perdeu o
 * produto, e o lucro precisa mostrar as duas coisas.
 */
export function movimentoDeItens(filtro: Intervalo): Prisma.Sql {
  return Prisma.sql`
    WITH movimento AS (
      SELECT i."produto_id", i."quantidade",
             ${TOTAL_DO_ITEM} AS total,
             (i."custo_unitario" * i."quantidade" + 500) / 1000 AS custo
      FROM "vendas" v
      JOIN "venda_itens" i ON i."venda_id" = v."id"
      WHERE ${vendasDoPeriodo(filtro)}
      UNION ALL
      SELECT r."produto_id", -r."quantidade", -r."valor",
             CASE
               WHEN i."custo_unitario" IS NULL THEN NULL
               WHEN r."destino" = 'PERDA' THEN 0
               ELSE -((i."custo_unitario" * r."quantidade" + 500) / 1000)
             END
      FROM "devolucoes" d
      JOIN "devolucao_itens" r ON r."devolucao_id" = d."id"
      JOIN "venda_itens" i
        ON i."venda_id" = d."venda_id" AND i."numero" = r."numero_item"
      WHERE ${devolucoesDoPeriodo(filtro)}
    )`;
}

/**
 * CTE `totais`: uma linha por venda e uma, negativa, por devolução. Base das
 * quebras que contam vendas: juntar direto com os itens contaria a mesma venda
 * uma vez por item. O painel soma daqui também, e por isso bate com o relatório.
 */
export function totaisPorVenda(filtro: Intervalo): Prisma.Sql {
  return Prisma.sql`
    WITH totais AS (
      SELECT 1 AS venda, v."operador_id", v."finalizada_em" AS momento,
             SUM(${TOTAL_BRUTO_DO_ITEM}) AS bruto,
             SUM(${TOTAL_DO_ITEM}) AS total
      FROM "vendas" v
      JOIN "venda_itens" i ON i."venda_id" = v."id"
      WHERE ${vendasDoPeriodo(filtro)}
      GROUP BY v."id"
      UNION ALL
      SELECT 0, v."operador_id", d."ocorrida_em", 0, -SUM(r."valor")
      FROM "devolucoes" d
      JOIN "vendas" v ON v."id" = d."venda_id"
      JOIN "devolucao_itens" r ON r."devolucao_id" = d."id"
      WHERE ${devolucoesDoPeriodo(filtro)}
      GROUP BY d."id", v."operador_id"
    )`;
}

export async function relatorioDeVendas(
  prisma: PrismaClient,
  filtro: FiltroRelatorio,
): Promise<RelatorioDeVendas> {
  const vendido = vendasDoPeriodo(filtro);
  const devolvidoNoPeriodo = devolucoesDoPeriodo(filtro);
  const totais = totaisPorVenda(filtro);
  const itens = movimentoDeItens(filtro);

  const [resumo, distintos, porDia, porForma, porOperador, porCategoria, porProduto] =
    await prisma.$transaction(
      [
        prisma.$queryRaw<
          { vendas: number; bruto: bigint; vendido: bigint; devolvido: bigint }[]
        >`
          ${totais}
          SELECT COALESCE(SUM(venda), 0)::int AS vendas,
                 COALESCE(SUM(bruto), 0)::bigint AS bruto,
                 COALESCE(SUM(total) FILTER (WHERE venda = 1), 0)::bigint AS vendido,
                 COALESCE(-SUM(total) FILTER (WHERE venda = 0), 0)::bigint AS devolvido
          FROM totais`,

        prisma.$queryRaw<{ produtos: number }[]>`
          SELECT COUNT(DISTINCT i."produto_id")::int AS produtos
          FROM "vendas" v JOIN "venda_itens" i ON i."venda_id" = v."id"
          WHERE ${vendido}`,

        prisma.$queryRaw<{ dia: string; vendas: number; total: bigint }[]>`
          ${totais}
          SELECT to_char(momento AT TIME ZONE ${filtro.fuso}, 'YYYY-MM-DD') AS dia,
                 SUM(venda)::int AS vendas, SUM(total)::bigint AS total
          FROM totais GROUP BY 1 ORDER BY 1`,

        // `CARTAO` fica numa linha própria: a devolução não diz se o estorno foi
        // no débito ou no crédito, e escolher um dos dois erraria o outro.
        prisma.$queryRaw<{ forma: string; total: bigint }[]>`
          SELECT forma, SUM(valor)::bigint AS total
          FROM (
            SELECT p."forma" AS forma, p."valor" AS valor
            FROM "vendas" v JOIN "pagamentos" p ON p."venda_id" = v."id"
            WHERE ${vendido}
            UNION ALL
            SELECT 'DINHEIRO', -v."troco" FROM "vendas" v
            WHERE ${vendido} AND v."troco" > 0
            UNION ALL
            SELECT CASE d."forma_reembolso"
                     WHEN 'ABATER_FIADO' THEN 'CREDIARIO'
                     ELSE d."forma_reembolso"
                   END, -r."valor"
            FROM "devolucoes" d JOIN "devolucao_itens" r ON r."devolucao_id" = d."id"
            WHERE ${devolvidoNoPeriodo}
          ) AS recebidos
          GROUP BY forma ORDER BY total DESC, forma`,

        prisma.$queryRaw<
          { id: string; nome: string | null; vendas: number; total: bigint }[]
        >`
          ${totais}
          SELECT t."operador_id"::text AS id, u."nome" AS nome,
                 SUM(t.venda)::int AS vendas, SUM(t.total)::bigint AS total
          FROM totais t LEFT JOIN "usuarios" u ON u."id" = t."operador_id"
          GROUP BY 1, 2 ORDER BY total DESC, id`,

        prisma.$queryRaw<{ id: string | null; nome: string | null; total: bigint }[]>`
          ${itens}
          SELECT c."id"::text AS id, c."nome" AS nome, SUM(m.total)::bigint AS total
          FROM movimento m
          JOIN "produtos" p ON p."id" = m."produto_id"
          LEFT JOIN "categorias" c ON c."id" = p."categoria_id"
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
          ${itens}
          SELECT p."id"::text AS id, p."sku" AS sku, p."descricao" AS descricao,
                 p."unidade_base" AS unidade,
                 SUM(m."quantidade")::bigint AS quantidade,
                 SUM(m.total)::bigint AS total
          FROM movimento m
          JOIN "produtos" p ON p."id" = m."produto_id"
          GROUP BY p."id" ORDER BY total DESC, id
          LIMIT ${MAXIMO_DE_PRODUTOS}`,
      ],
      { isolationLevel: "RepeatableRead" },
    );

  const { vendas, bruto, vendido: antesDasDevolucoes, devolvido } = unicaLinha(resumo);

  return {
    resumo: {
      quantidadeVendas: vendas,
      totalBruto: bruto.toString(),
      descontos: (bruto - antesDasDevolucoes).toString(),
      devolvido: devolvido.toString(),
      totalVendido: (antesDasDevolucoes - devolvido).toString(),
      ticketMedio: (vendas === 0 ? 0n : antesDasDevolucoes / BigInt(vendas)).toString(),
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
