import type {
  AlvoDaPosicao,
  ContagemRepository,
  PosicaoDeEstoque,
} from "@erp/application";
import {
  ContagemDeEstoque,
  custoParaValorar,
  efeitoDoTipo,
  type Identificador,
  type ItemConfirmado,
  LancamentoDeContagem,
  type MovimentoConferido,
  type OrigemMovimento,
  type SituacaoDaContagem,
  type TipoDeLancamento,
  type TipoMovimento,
} from "@erp/domain";

import {
  type ContagemDeEstoque as LinhaDeContagem,
  type LancamentoDeContagem as LinhaDeLancamento,
  Prisma,
  type PrismaClient,
} from "../gerado/index.js";
import {
  ouNulo,
  paraDinheiro,
  paraId,
  paraIdOpcional,
  paraQuantidade,
  paraUnidade,
} from "../mapeadores/comuns.js";

type ClientePrisma = PrismaClient | Prisma.TransactionClient;

/** Uma linha por movimento; produto parado vem numa linha só, sem movimento. */
interface LinhaDePosicao {
  readonly produtoId: string;
  readonly sku: string;
  readonly descricao: string;
  readonly unidade: string;
  readonly custo: bigint;
  readonly saldo: bigint;
  readonly custoMedio: bigint;
  readonly movimentoId: string | null;
  readonly tipo: TipoMovimento | null;
  readonly quantidade: bigint | null;
  readonly origemTipo: OrigemMovimento["tipo"] | null;
  readonly documentoId: string | null;
  readonly ocorridoEm: Date | null;
}

export class ContagemRepositorioPrisma implements ContagemRepository {
  constructor(private readonly prisma: ClientePrisma) {}

  async porId(id: Identificador): Promise<ContagemDeEstoque | undefined> {
    const linha = await this.prisma.contagemDeEstoque.findUnique({
      where: { id: id.valor },
    });

    return linha === null ? undefined : contagemParaDominio(linha);
  }

  async paraLancar(id: Identificador): Promise<ContagemDeEstoque | undefined> {
    return this.#travada(id, Prisma.sql`FOR SHARE`);
  }

  async paraEncerrar(id: Identificador): Promise<ContagemDeEstoque | undefined> {
    return this.#travada(id, Prisma.sql`FOR UPDATE`);
  }

  async #travada(
    id: Identificador,
    trava: Prisma.Sql,
  ): Promise<ContagemDeEstoque | undefined> {
    await this.prisma.$queryRaw`
      SELECT 1 FROM "contagens_estoque" WHERE "id" = ${id.valor}::uuid ${trava}
    `;

    return this.porId(id);
  }

  async abertas(): Promise<readonly ContagemDeEstoque[]> {
    const linhas = await this.prisma.contagemDeEstoque.findMany({
      where: { situacao: "ABERTA" },
      orderBy: { abertaEm: "asc" },
    });

    return linhas.map(contagemParaDominio);
  }

  async salvar(contagem: ContagemDeEstoque): Promise<void> {
    const linha = {
      categoriaId: ouNulo(contagem.categoria?.id.valor),
      categoriaNome: ouNulo(contagem.categoria?.nome),
      situacao: contagem.situacao,
      abertaEm: contagem.abertaEm,
      abertaPorId: contagem.abertaPorId.valor,
      encerradaEm: ouNulo(contagem.encerramento?.em),
      encerradaPorId: ouNulo(contagem.encerramento?.porId.valor),
    };

    await this.prisma.contagemDeEstoque.upsert({
      where: { id: contagem.id.valor },
      create: { id: contagem.id.valor, ...linha },
      update: linha,
    });
  }

  async lancamento(id: Identificador): Promise<LancamentoDeContagem | undefined> {
    const linha = await this.prisma.lancamentoDeContagem.findUnique({
      where: { id: id.valor },
    });

    return linha === null ? undefined : lancamentoParaDominio(linha);
  }

  async lancamentos(contagemId: Identificador): Promise<readonly LancamentoDeContagem[]> {
    const linhas = await this.prisma.lancamentoDeContagem.findMany({
      where: { contagemId: contagemId.valor },
      orderBy: { ordem: "asc" },
    });

    return linhas.map(lancamentoParaDominio);
  }

  async lancar(lancamentos: readonly LancamentoDeContagem[]): Promise<void> {
    await this.prisma.lancamentoDeContagem.createMany({
      data: lancamentos.map((atual) => ({
        id: atual.id.valor,
        contagemId: atual.contagemId.valor,
        produtoId: atual.produtoId.valor,
        tipo: atual.tipo,
        quantidade: ouNulo(atual.quantidade?.milesimos),
        unidade: ouNulo(atual.quantidade?.unidade.codigo),
        quantidadeInformada: ouNulo(atual.informada?.milesimos),
        unidadeInformada: ouNulo(atual.informada?.unidade.codigo),
        contadoEm: atual.contadoEm,
        registradoEm: atual.registradoEm,
        usuarioId: atual.usuarioId.valor,
        anulaId: ouNulo(atual.anulaId?.valor),
      })),
    });
  }

  /**
   * Uma instrução só, de propósito.
   *
   * Em `READ COMMITTED` cada instrução vê o banco de um instante próprio.
   * Saldo numa e movimentos noutra deixariam uma venda concluída no meio
   * aparecer num e faltar no outro.
   */
  async posicoes(alvos: readonly AlvoDaPosicao[]): Promise<readonly PosicaoDeEstoque[]> {
    const linhas = await this.prisma.$queryRaw<LinhaDePosicao[]>`
      SELECT
        p."id"::text                     AS "produtoId",
        p."sku"                          AS "sku",
        p."descricao"                    AS "descricao",
        p."unidade_base"                 AS "unidade",
        p."custo"                        AS "custo",
        COALESCE(s."milesimos", 0)       AS "saldo",
        COALESCE(s."custo_medio", 0)     AS "custoMedio",
        m."id"::text                     AS "movimentoId",
        m."tipo"::text                   AS "tipo",
        m."quantidade"                   AS "quantidade",
        m."origem_tipo"::text            AS "origemTipo",
        m."origem_documento_id"::text    AS "documentoId",
        m."ocorrido_em"                  AS "ocorridoEm"
      FROM unnest(
        ${alvos.map((alvo) => alvo.produtoId.valor)}::text[]::uuid[],
        ${alvos.map((alvo) => alvo.desde?.toISOString() ?? null)}::text[]::timestamptz[]
      ) AS alvo("produto_id", "desde")
      JOIN "produtos" p ON p."id" = alvo."produto_id"
      LEFT JOIN "saldos_estoque" s ON s."produto_id" = p."id"
      LEFT JOIN "movimentos_estoque" m
        ON m."produto_id" = p."id" AND m."ocorrido_em" >= alvo."desde"
      ORDER BY p."descricao_busca", p."id"
    `;

    const produtos = new Map<
      string,
      { linha: LinhaDePosicao; movimentos: MovimentoConferido[] }
    >();

    for (const linha of linhas) {
      const atual = produtos.get(linha.produtoId) ?? { linha, movimentos: [] };
      produtos.set(linha.produtoId, atual);

      const movimento = movimentoConferido(linha);
      if (movimento !== undefined) atual.movimentos.push(movimento);
    }

    return [...produtos.values()].map(({ linha, movimentos }) => ({
      produto: {
        id: paraId(linha.produtoId),
        sku: linha.sku,
        descricao: linha.descricao,
        unidade: paraUnidade(linha.unidade),
      },
      saldo: linha.saldo,
      custo: custoParaValorar(paraDinheiro(linha.custoMedio), paraDinheiro(linha.custo)),
      movimentos,
    }));
  }

  async guardarResultado(
    contagemId: Identificador,
    itens: readonly ItemConfirmado[],
  ): Promise<void> {
    await this.prisma.itemDeContagem.createMany({
      data: itens.map((item) => ({
        contagemId: contagemId.valor,
        produtoId: item.produtoId.valor,
        contado: item.contado,
        esperado: item.esperado,
        custoUnitario: ouNulo(item.custo?.centavos),
      })),
    });
  }
}

function movimentoConferido(linha: LinhaDePosicao): MovimentoConferido | undefined {
  const { movimentoId, tipo, quantidade, origemTipo, ocorridoEm } = linha;

  if (
    movimentoId === null ||
    tipo === null ||
    quantidade === null ||
    origemTipo === null ||
    ocorridoEm === null
  ) {
    return undefined;
  }

  // O UUIDv7 carrega o instante em que o servidor criou o movimento. É o que
  // separa a venda feita às 10h da que só chegou às 15h.
  const criadoEm = paraId(movimentoId).criadoEmMilissegundos;

  return {
    tipo,
    delta: quantidade * efeitoDoTipo(tipo),
    origem: { tipo: origemTipo, documentoId: paraIdOpcional(linha.documentoId) },
    ocorridoEm,
    registradoEm: criadoEm === undefined ? ocorridoEm : new Date(criadoEm),
  };
}

function contagemParaDominio(linha: LinhaDeContagem): ContagemDeEstoque {
  return ContagemDeEstoque.reconstituir({
    id: paraId(linha.id),
    categoria:
      linha.categoriaId === null || linha.categoriaNome === null
        ? undefined
        : { id: paraId(linha.categoriaId), nome: linha.categoriaNome },
    abertaEm: linha.abertaEm,
    abertaPorId: paraId(linha.abertaPorId),
    // O `CHECK` da tabela garante os três valores.
    situacao: linha.situacao as SituacaoDaContagem,
    encerramento:
      linha.encerradaEm === null || linha.encerradaPorId === null
        ? undefined
        : { em: linha.encerradaEm, porId: paraId(linha.encerradaPorId) },
  });
}

function lancamentoParaDominio(linha: LinhaDeLancamento): LancamentoDeContagem {
  return LancamentoDeContagem.reconstituir({
    id: paraId(linha.id),
    contagemId: paraId(linha.contagemId),
    produtoId: paraId(linha.produtoId),
    // Garantido pelo `CHECK`, como a situação da contagem.
    tipo: linha.tipo as TipoDeLancamento,
    quantidade: quantidadeOpcional(linha.quantidade, linha.unidade),
    informada: quantidadeOpcional(linha.quantidadeInformada, linha.unidadeInformada),
    contadoEm: linha.contadoEm,
    registradoEm: linha.registradoEm,
    usuarioId: paraId(linha.usuarioId),
    anulaId: paraIdOpcional(linha.anulaId),
  });
}

function quantidadeOpcional(milesimos: bigint | null, unidade: string | null) {
  return milesimos === null || unidade === null
    ? undefined
    : paraQuantidade(milesimos, unidade);
}
