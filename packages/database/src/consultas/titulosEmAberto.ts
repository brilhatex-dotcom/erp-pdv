import type { FiltroTitulos } from "@erp/application";
import type { TipoTitulo } from "@erp/domain";

import { Prisma, type PrismaClient } from "../gerado/index.js";

/**
 * O que ainda falta receber e pagar, decidido no banco.
 *
 * O saldo é do agregado `Titulo`, e estas consultas o repetem em SQL por um
 * motivo só: escolher e somar **sem trazer** anos de contas já quitadas. A regra
 * é a mesma — pagamentos menos estornos —, e o teste as confronta com o domínio.
 */
const SALDO = Prisma.sql`(t."valor_original" - COALESCE((
  SELECT SUM(CASE WHEN b."tipo" = 'ESTORNO' THEN -b."valor" ELSE b."valor" END)
  FROM "baixas_titulo" b WHERE b."titulo_id" = t."id"
), 0))`;

type Cliente = PrismaClient | Prisma.TransactionClient;

/** Os ids em aberto, do vencimento mais antigo para o mais novo. */
export async function titulosEmAberto(
  prisma: Cliente,
  filtro: FiltroTitulos,
): Promise<readonly string[]> {
  const condicoes = [Prisma.sql`t."cancelado_em" IS NULL`];

  if (filtro.tipo !== undefined) {
    condicoes.push(Prisma.sql`t."tipo" = ${filtro.tipo}::"TipoTitulo"`);
  }
  if (filtro.contraparteId !== undefined) {
    condicoes.push(Prisma.sql`t."contraparte_id" = ${filtro.contraparteId.valor}::uuid`);
  }
  if (filtro.vencidosAte !== undefined) {
    condicoes.push(Prisma.sql`t."vencimento" < ${filtro.vencidosAte}`);
  }

  const linhas = await prisma.$queryRaw<{ id: string }[]>`
    SELECT t."id"::text AS id FROM "titulos" t
    WHERE ${Prisma.join(condicoes, " AND ")} AND ${SALDO} > 0
    ORDER BY t."vencimento", t."id"
    LIMIT ${filtro.limite}`;

  return linhas.map((linha) => linha.id);
}

export interface ContasDoDia {
  readonly tipo: TipoTitulo;
  readonly vencidas: { readonly quantidade: number; readonly total: string };
  readonly vencemHoje: { readonly quantidade: number; readonly total: string };
}

/**
 * Quanto está vencido e quanto vence hoje.
 *
 * `hoje` é o dia da loja, `AAAA-MM-DD`. O vencimento é comparado por dia em UTC,
 * como no domínio (`estaVencidoEm`): a conta que vence hoje não está vencida.
 */
export async function contasDoDia(
  prisma: PrismaClient,
  hoje: string,
): Promise<readonly ContasDoDia[]> {
  const inicio = new Date(`${hoje}T00:00:00.000Z`);
  const fim = new Date(inicio.getTime() + 24 * 60 * 60 * 1000);

  const linhas = await prisma.$queryRaw<
    {
      tipo: TipoTitulo;
      vencidas: number;
      total_vencido: bigint;
      de_hoje: number;
      total_de_hoje: bigint;
    }[]
  >`
    SELECT tipo::text AS tipo,
           COUNT(*) FILTER (WHERE vencimento < ${inicio})::int AS vencidas,
           COALESCE(SUM(saldo) FILTER (WHERE vencimento < ${inicio}), 0)::bigint AS total_vencido,
           COUNT(*) FILTER (WHERE vencimento >= ${inicio})::int AS de_hoje,
           COALESCE(SUM(saldo) FILTER (WHERE vencimento >= ${inicio}), 0)::bigint AS total_de_hoje
    FROM (
      SELECT t."tipo" AS tipo, t."vencimento" AS vencimento, ${SALDO} AS saldo
      FROM "titulos" t
      WHERE t."cancelado_em" IS NULL AND t."vencimento" < ${fim}
    ) AS abertas
    WHERE saldo > 0
    GROUP BY tipo`;

  return linhas.map((linha) => ({
    tipo: linha.tipo,
    vencidas: { quantidade: linha.vencidas, total: linha.total_vencido.toString() },
    vencemHoje: { quantidade: linha.de_hoje, total: linha.total_de_hoje.toString() },
  }));
}
