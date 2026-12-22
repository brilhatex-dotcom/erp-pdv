import type { PrismaClient } from "../gerado/index.js";
import {
  type FiltroRelatorio,
  TOTAL_DO_ITEM,
  unicaLinha,
  vendasDoPeriodo,
} from "./relatorioDeVendas.js";

/**
 * Quanto sobrou do que foi vendido.
 *
 * Usa o custo **congelado no item** (ADR-0026), nunca o do cadastro de hoje: a
 * compra de amanhã não pode mudar o lucro de ontem.
 *
 * ### Item sem custo fica de fora, e o relatório diz quanto ficou
 *
 * Somá-lo com custo zero contaria a venda inteira como lucro. Descartá-lo em
 * silêncio seria quase tão ruim: o dono veria uma margem boa sem saber que ela
 * cobre metade da loja. `vendidoSemCusto` é o aviso, com o tamanho do buraco.
 */
export interface RelatorioDeMargem {
  readonly resumo: {
    /** Centavos — só dos itens com custo conhecido. */
    readonly vendidoComCusto: string;
    readonly custo: string;
    readonly lucro: string;
    /** Sobre a venda, em centésimos de por cento. Ausente sem venda com custo. */
    readonly margemBps?: number | undefined;
    readonly vendidoSemCusto: string;
  };
  readonly porProduto: readonly {
    readonly produtoId: string;
    readonly sku: string;
    readonly descricao: string;
    readonly vendido: string;
    readonly custo: string;
    readonly lucro: string;
    readonly margemBps?: number | undefined;
  }[];
}

const MAXIMO_DE_PRODUTOS = 1000;

export async function relatorioDeMargem(
  prisma: PrismaClient,
  filtro: FiltroRelatorio,
): Promise<RelatorioDeMargem> {
  const periodo = vendasDoPeriodo(filtro);

  const [resumo, produtos] = await prisma.$transaction(
    [
      prisma.$queryRaw<{ vendido: bigint; custo: bigint; sem_custo: bigint }[]>`
        SELECT
          COALESCE(SUM(${TOTAL_DO_ITEM}) FILTER (WHERE i."custo_unitario" IS NOT NULL), 0)::bigint AS vendido,
          COALESCE(SUM((i."custo_unitario" * i."quantidade" + 500) / 1000), 0)::bigint AS custo,
          COALESCE(SUM(${TOTAL_DO_ITEM}) FILTER (WHERE i."custo_unitario" IS NULL), 0)::bigint AS sem_custo
        FROM "vendas" v JOIN "venda_itens" i ON i."venda_id" = v."id"
        WHERE ${periodo}`,

      // Menor lucro primeiro: o produto que dá prejuízo é o que exige decisão.
      prisma.$queryRaw<
        { id: string; sku: string; descricao: string; vendido: bigint; custo: bigint }[]
      >`
        SELECT id, sku, descricao, vendido, custo FROM (
          SELECT p."id"::text AS id, p."sku" AS sku, p."descricao" AS descricao,
                 SUM(${TOTAL_DO_ITEM})::bigint AS vendido,
                 SUM((i."custo_unitario" * i."quantidade" + 500) / 1000)::bigint AS custo
          FROM "vendas" v
          JOIN "venda_itens" i ON i."venda_id" = v."id"
          JOIN "produtos" p ON p."id" = i."produto_id"
          WHERE ${periodo} AND i."custo_unitario" IS NOT NULL
          GROUP BY p."id"
        ) AS por_produto
        ORDER BY vendido - custo, id
        LIMIT ${MAXIMO_DE_PRODUTOS}`,
    ],
    { isolationLevel: "RepeatableRead" },
  );

  const { vendido, custo, sem_custo: semCusto } = unicaLinha(resumo);

  return {
    resumo: {
      vendidoComCusto: vendido.toString(),
      custo: custo.toString(),
      lucro: (vendido - custo).toString(),
      margemBps: margem(vendido, custo),
      vendidoSemCusto: semCusto.toString(),
    },
    porProduto: produtos.map((linha) => ({
      produtoId: linha.id,
      sku: linha.sku,
      descricao: linha.descricao,
      vendido: linha.vendido.toString(),
      custo: linha.custo.toString(),
      lucro: (linha.vendido - linha.custo).toString(),
      margemBps: margem(linha.vendido, linha.custo),
    })),
  };
}

/** Item dado de brinde sai por zero, e margem sobre zero não existe. */
function margem(vendido: bigint, custo: bigint): number | undefined {
  return vendido === 0n ? undefined : Number(((vendido - custo) * 10_000n) / vendido);
}
