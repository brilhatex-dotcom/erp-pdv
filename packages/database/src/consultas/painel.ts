import { Prisma, type PrismaClient } from "../gerado/index.js";
import { movimentoDeItens, totaisPorVenda, unicaLinha } from "./relatorioDeVendas.js";
import { nomesDosOperadores } from "./sessoesDeCaixa.js";

/**
 * O que o dono quer saber quando abre a retaguarda: como está o dia.
 *
 * Soma da **mesma origem** dos relatórios (`totaisPorVenda`, `movimentoDeItens`),
 * com devolução descontada do dia em que aconteceu. Um painel que diz R$ 1.200
 * ao lado de um relatório que diz R$ 1.180 tira a confiança dos dois.
 */

interface Intervalo {
  /** Início, inclusivo. */
  readonly de: Date;
  /** Fim, exclusivo. */
  readonly ate: Date;
}

export interface PeriodosDoPainel {
  readonly hoje: Intervalo;
  /** O mesmo dia da semana passada, até esta mesma hora. */
  readonly semanaPassada: Intervalo;
  readonly mes: Intervalo;
  /** O mês passado, até o mesmo dia e hora. */
  readonly mesPassado: Intervalo;
  /** Dias do gráfico, `AAAA-MM-DD`, do mais antigo até hoje. */
  readonly dias: readonly string[];
  readonly inicioDoGrafico: Date;
  /** Nome IANA do fuso da loja. */
  readonly fuso: string;
}

export interface VendidoNoPeriodo {
  readonly quantidadeVendas: number;
  /** Centavos, como texto. Negativo quando só houve devolução. */
  readonly total: string;
}

export interface PainelDeVendas {
  readonly hoje: VendidoNoPeriodo;
  readonly semanaPassada: VendidoNoPeriodo;
  readonly mes: VendidoNoPeriodo;
  readonly mesPassado: VendidoNoPeriodo;
  /** Um item por dia pedido. Dia sem venda vem zerado, e não ausente. */
  readonly porDia: readonly (VendidoNoPeriodo & { readonly dia: string })[];
  readonly maisVendidosHoje: readonly {
    readonly produtoId: string;
    readonly descricao: string;
    readonly unidade: string;
    /** Milésimos. */
    readonly quantidade: string;
    readonly total: string;
  }[];
}

const MAIS_VENDIDOS = 5;

const PARCELAS = ["hoje", "semanaPassada", "mes", "mesPassado"] as const;

export async function painelDeVendas(
  prisma: PrismaClient,
  periodos: PeriodosDoPainel,
): Promise<PainelDeVendas> {
  const { hoje, mesPassado, inicioDoGrafico, fuso } = periodos;
  const intervalos = Prisma.join(
    PARCELAS.map((nome) => {
      const { de, ate } = periodos[nome];
      return Prisma.sql`(${nome}, ${de}::timestamptz, ${ate}::timestamptz)`;
    }),
  );

  const [somas, dias, produtos] = await prisma.$transaction(
    [
      // Uma leitura só, do começo do mês passado até agora, repartida nos quatro
      // intervalos — que se sobrepõem: hoje também é parte do mês.
      prisma.$queryRaw<{ nome: string; vendas: number; total: bigint }[]>`
        ${totaisPorVenda({ de: mesPassado.de, ate: hoje.ate })}
        SELECT p.nome AS nome, COALESCE(SUM(t.venda), 0)::int AS vendas,
               COALESCE(SUM(t.total), 0)::bigint AS total
        FROM (VALUES ${intervalos}) AS p(nome, de, ate)
        LEFT JOIN totais t ON t.momento >= p.de AND t.momento < p.ate
        GROUP BY p.nome`,

      prisma.$queryRaw<{ dia: string; vendas: number; total: bigint }[]>`
        ${totaisPorVenda({ de: inicioDoGrafico, ate: hoje.ate })}
        SELECT to_char(momento AT TIME ZONE ${fuso}, 'YYYY-MM-DD') AS dia,
               SUM(venda)::int AS vendas, SUM(total)::bigint AS total
        FROM totais GROUP BY 1`,

      prisma.$queryRaw<
        {
          id: string;
          descricao: string;
          unidade: string;
          quantidade: bigint;
          total: bigint;
        }[]
      >`
        ${movimentoDeItens(hoje)}
        SELECT p."id"::text AS id, p."descricao" AS descricao, p."unidade_base" AS unidade,
               SUM(m."quantidade")::bigint AS quantidade, SUM(m.total)::bigint AS total
        FROM movimento m JOIN "produtos" p ON p."id" = m."produto_id"
        GROUP BY p."id" HAVING SUM(m.total) > 0
        ORDER BY total DESC, id LIMIT ${MAIS_VENDIDOS}`,
    ],
    { isolationLevel: "RepeatableRead" },
  );

  const parcela = (nome: (typeof PARCELAS)[number]): VendidoNoPeriodo =>
    vendido(somas.find((linha) => linha.nome === nome));
  const doDia = new Map(dias.map((linha) => [linha.dia, linha]));

  return {
    hoje: parcela("hoje"),
    semanaPassada: parcela("semanaPassada"),
    mes: parcela("mes"),
    mesPassado: parcela("mesPassado"),
    porDia: periodos.dias.map((dia) => ({ dia, ...vendido(doDia.get(dia)) })),
    maisVendidosHoje: produtos.map((linha) => ({
      produtoId: linha.id,
      descricao: linha.descricao,
      unidade: linha.unidade,
      quantidade: linha.quantidade.toString(),
      total: linha.total.toString(),
    })),
  };
}

function vendido(
  linha: { readonly vendas: number; readonly total: bigint } | undefined,
): VendidoNoPeriodo {
  return {
    quantidadeVendas: linha?.vendas ?? 0,
    total: (linha?.total ?? 0n).toString(),
  };
}

export interface CaixaAberto {
  readonly id: string;
  readonly operadorNome: string;
  readonly abertaEm: Date;
  readonly quantidadeVendas: number;
  readonly totalVendido: string;
}

/**
 * Os caixas abertos agora, do mais antigo para o mais novo.
 *
 * Sem filtro de data de propósito: o caixa que ficou aberto desde anteontem é
 * justamente o que a conferência "de hoje" não mostra.
 */
export async function caixasAbertos(
  prisma: PrismaClient,
): Promise<readonly CaixaAberto[]> {
  const linhas = await prisma.sessaoCaixa.findMany({
    where: { status: "ABERTA" },
    orderBy: [{ abertaEm: "asc" }, { id: "asc" }],
  });

  const nomes = await nomesDosOperadores(
    prisma,
    linhas.map((linha) => linha.operadorId),
  );

  return linhas.map((linha) => ({
    id: linha.id,
    operadorNome: nomes.get(linha.operadorId) ?? "—",
    abertaEm: linha.abertaEm,
    quantidadeVendas: linha.quantidadeVendas,
    totalVendido: linha.totalVendido.toString(),
  }));
}

/**
 * Quantos produtos estão negativos e quantos estão abaixo do mínimo.
 *
 * Os mesmos critérios dos filtros da tela de Estoque (`saldosDeEstoque`), que é
 * para onde o aviso leva: o número daqui tem de ser o tamanho da lista de lá.
 */
export async function estoquePedindoAtencao(
  prisma: PrismaClient,
): Promise<{ readonly negativos: number; readonly abaixoDoMinimo: number }> {
  const linhas = await prisma.$queryRaw<{ negativos: number; abaixo: number }[]>`
    SELECT COUNT(*) FILTER (WHERE s."milesimos" < 0)::int AS negativos,
           COUNT(*) FILTER (
             WHERE p."ativo" AND COALESCE(s."milesimos", 0) < p."estoque_minimo"
           )::int AS abaixo
    FROM "produtos" p LEFT JOIN "saldos_estoque" s ON s."produto_id" = p."id"`;

  const { negativos, abaixo } = unicaLinha(linhas);

  return { negativos, abaixoDoMinimo: abaixo };
}
