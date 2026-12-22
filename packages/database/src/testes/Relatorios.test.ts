import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { relatorioDeMargem } from "../consultas/relatorioDeMargem.js";
import { relatorioDeVendas } from "../consultas/relatorioDeVendas.js";
import { criarClienteDeTeste, limparBanco, prepararBanco } from "./banco.js";

/**
 * Os relatórios contra o PostgreSQL de verdade.
 *
 * As linhas são gravadas direto, e não pelos casos de uso, porque o que se
 * verifica é a **soma**: cada cenário precisa controlar centavo, hora e situação
 * da venda. A gravação do custo pelo fluxo real é coberta na suíte do servidor.
 */

const prisma = criarClienteDeTeste();
const FUSO = "America/Sao_Paulo";

const id = (final: number): string =>
  `018f3a2b-7c1d-7e4f-8a9b-${final.toString().padStart(12, "0")}`;

const ESTACAO = id(1);
const MARIA = id(2);
const CAIXA = id(3);
const REFRI = id(4);
const PICANHA = id(5);
const BEBIDAS = id(6);

/** O dia 10 inteiro em Brasília, que em UTC começa às 03h. */
const DIA_10 = {
  de: new Date("2026-08-10T03:00:00.000Z"),
  ate: new Date("2026-08-11T03:00:00.000Z"),
  fuso: FUSO,
};
const MANHA = "2026-08-10T13:00:00.000Z";

interface ItemDeTeste {
  readonly produtoId: string;
  readonly quantidade: bigint;
  readonly precoUnitario: bigint;
  readonly desconto?: bigint;
  readonly descontoRateado?: bigint;
  readonly custoUnitario?: bigint;
}

let numero = 0;

async function vender(dados: {
  readonly em: string;
  readonly itens: readonly ItemDeTeste[];
  readonly pagamentos: readonly (readonly [forma: string, valor: bigint])[];
  readonly troco?: bigint;
  readonly status?: "FINALIZADA" | "CANCELADA";
  readonly operadorId?: string;
}): Promise<void> {
  numero += 1;

  await prisma.venda.create({
    data: {
      id: id(1000 + numero),
      numero,
      sessaoCaixaId: CAIXA,
      operadorId: dados.operadorId ?? MARIA,
      estacaoId: ESTACAO,
      status: dados.status ?? "FINALIZADA",
      troco: dados.troco ?? 0n,
      abertaEm: new Date(dados.em),
      finalizadaEm: new Date(dados.em),
      itens: {
        create: dados.itens.map((item, indice) => ({
          numero: indice + 1,
          descricao: "congelada",
          unidade: "UN",
          ...item,
        })),
      },
      pagamentos: {
        create: dados.pagamentos.map(([forma, valor], indice) => ({
          ordem: indice + 1,
          forma,
          valor,
        })),
      },
    },
  });
}

beforeAll(() => {
  prepararBanco();
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await limparBanco(prisma);
  numero = 0;

  await prisma.papel.create({
    data: {
      id: id(7),
      codigo: "OPERADOR",
      nome: "Operador",
      usuarios: { create: { id: MARIA, matricula: "42", nome: "Maria" } },
    },
  });
  await prisma.categoria.create({
    data: { id: BEBIDAS, nome: "Bebidas", nomeBusca: "bebidas" },
  });
  await prisma.produto.createMany({
    data: [
      {
        id: REFRI,
        sku: "REF001",
        descricao: "Refrigerante",
        descricaoPdv: "REFRI",
        descricaoBusca: "refrigerante",
        tipo: "UNITARIO",
        unidadeBase: "UN",
        precoVenda: 990n,
        categoriaId: BEBIDAS,
      },
      {
        id: PICANHA,
        sku: "CAR010",
        descricao: "Picanha",
        descricaoPdv: "PICANHA",
        descricaoBusca: "picanha",
        tipo: "PESAVEL",
        unidadeBase: "KG",
        precoVenda: 7990n,
      },
    ],
  });
  await prisma.sessaoCaixa.create({
    data: {
      id: CAIXA,
      estacaoId: ESTACAO,
      operadorId: MARIA,
      fundoTroco: 0n,
      abertaEm: new Date(MANHA),
    },
  });
});

const somar = (linhas: readonly { readonly total: string }[]): string =>
  linhas.reduce((soma, linha) => soma + BigInt(linha.total), 0n).toString();

describe("relatorioDeVendas", () => {
  it("🔑 toda quebra soma exatamente o total vendido", async () => {
    // Peso quebrado, desconto no item, desconto rateado, dois pagamentos e
    // troco: tudo o que faz um centavo sumir.
    await vender({
      em: MANHA,
      itens: [
        { produtoId: REFRI, quantidade: 3000n, precoUnitario: 990n, desconto: 70n },
        {
          produtoId: PICANHA,
          quantidade: 1237n,
          precoUnitario: 7990n,
          descontoRateado: 101n,
        },
      ],
      // 2970 − 70 + 9884 − 101 = 12683 (1,237 kg × 79,90 = 98,8363 → 98,84)
      pagamentos: [
        ["PIX", 2683n],
        ["DINHEIRO", 15000n],
      ],
      troco: 5000n,
    });
    await vender({
      em: MANHA,
      itens: [{ produtoId: REFRI, quantidade: 1000n, precoUnitario: 990n }],
      pagamentos: [["CREDIARIO", 990n]],
    });

    const relatorio = await relatorioDeVendas(prisma, DIA_10);

    expect(relatorio.resumo).toEqual({
      quantidadeVendas: 2,
      totalBruto: "13844",
      descontos: "171",
      totalVendido: "13673",
      ticketMedio: "6836",
      produtosDistintos: 2,
    });

    for (const quebra of [
      relatorio.porDia,
      relatorio.porForma,
      relatorio.porOperador,
      relatorio.porCategoria,
      relatorio.porProduto,
    ]) {
      expect(somar(quebra)).toBe("13673");
    }
  });

  it("🔑 o troco sai do dinheiro: nota de vinte não é venda de vinte", async () => {
    await vender({
      em: MANHA,
      itens: [{ produtoId: REFRI, quantidade: 1000n, precoUnitario: 990n }],
      pagamentos: [["DINHEIRO", 2000n]],
      troco: 1010n,
    });

    const { porForma } = await relatorioDeVendas(prisma, DIA_10);

    expect(porForma).toEqual([{ forma: "DINHEIRO", total: "990" }]);
  });

  it("🔑 a venda das 22h pertence ao dia em que a loja estava aberta", async () => {
    const item = { produtoId: REFRI, quantidade: 1000n, precoUnitario: 990n };

    // 22h30 do dia 10 em Brasília já é dia 11 em UTC.
    await vender({
      em: "2026-08-11T01:30:00.000Z",
      itens: [item],
      pagamentos: [["PIX", 990n]],
    });
    // Meia-noite em ponto: a primeira venda do dia 11, e não a última do 10.
    await vender({
      em: "2026-08-11T03:00:00.000Z",
      itens: [item],
      pagamentos: [["PIX", 990n]],
    });

    const { porDia } = await relatorioDeVendas(prisma, DIA_10);
    expect(porDia).toEqual([{ dia: "2026-08-10", quantidadeVendas: 1, total: "990" }]);

    const doisDias = await relatorioDeVendas(prisma, {
      ...DIA_10,
      ate: new Date("2026-08-12T03:00:00.000Z"),
    });
    expect(doisDias.porDia.map((linha) => linha.dia)).toEqual([
      "2026-08-10",
      "2026-08-11",
    ]);
  });

  it("🔑 venda cancelada não é venda", async () => {
    await vender({
      em: MANHA,
      status: "CANCELADA",
      itens: [{ produtoId: REFRI, quantidade: 1000n, precoUnitario: 990n }],
      pagamentos: [["PIX", 990n]],
    });

    const relatorio = await relatorioDeVendas(prisma, DIA_10);

    expect(relatorio.resumo.quantidadeVendas).toBe(0);
    expect(relatorio.porForma).toEqual([]);
  });

  it("venda com vários itens conta uma vez só", async () => {
    await vender({
      em: MANHA,
      itens: [
        { produtoId: REFRI, quantidade: 1000n, precoUnitario: 990n },
        { produtoId: REFRI, quantidade: 2000n, precoUnitario: 990n },
      ],
      pagamentos: [["PIX", 2970n]],
    });

    const relatorio = await relatorioDeVendas(prisma, DIA_10);

    expect(relatorio.porOperador).toEqual([
      { operadorId: MARIA, nome: "Maria", quantidadeVendas: 1, total: "2970" },
    ]);
    expect(relatorio.porProduto).toEqual([
      {
        produtoId: REFRI,
        sku: "REF001",
        descricao: "Refrigerante",
        unidade: "UN",
        quantidade: "3000",
        total: "2970",
      },
    ]);
  });

  it("produto sem categoria e operador sem cadastro aparecem, em vez de sumir", async () => {
    await vender({
      em: MANHA,
      operadorId: id(99),
      itens: [{ produtoId: PICANHA, quantidade: 1000n, precoUnitario: 7990n }],
      pagamentos: [["PIX", 7990n]],
    });

    const relatorio = await relatorioDeVendas(prisma, DIA_10);

    expect(relatorio.porCategoria).toEqual([
      { categoriaId: undefined, nome: "Sem categoria", total: "7990" },
    ]);
    expect(relatorio.porOperador[0]?.nome).toBe("—");
  });

  it("dia sem venda devolve zeros, não erro de divisão", async () => {
    const { resumo } = await relatorioDeVendas(prisma, DIA_10);

    expect(resumo).toMatchObject({
      quantidadeVendas: 0,
      totalVendido: "0",
      ticketMedio: "0",
    });
  });
});

describe("relatorioDeMargem", () => {
  it("🔑 item sem custo fica fora da conta, e o relatório diz quanto ficou", async () => {
    await vender({
      em: MANHA,
      itens: [
        {
          produtoId: REFRI,
          quantidade: 2000n,
          precoUnitario: 1000n,
          custoUnitario: 600n,
        },
        { produtoId: PICANHA, quantidade: 1000n, precoUnitario: 7990n },
      ],
      pagamentos: [["PIX", 9990n]],
    });

    const { resumo, porProduto } = await relatorioDeMargem(prisma, DIA_10);

    // Contar a picanha com custo zero daria 88% de margem. O certo é 40%.
    expect(resumo).toEqual({
      vendidoComCusto: "2000",
      custo: "1200",
      lucro: "800",
      margemBps: 4000,
      vendidoSemCusto: "7990",
    });
    expect(porProduto.map((linha) => linha.produtoId)).toEqual([REFRI]);
  });

  it("🔑 prejuízo aparece primeiro, com o sinal", async () => {
    await vender({
      em: MANHA,
      itens: [
        {
          produtoId: REFRI,
          quantidade: 1000n,
          precoUnitario: 1000n,
          custoUnitario: 600n,
        },
        {
          produtoId: PICANHA,
          quantidade: 500n,
          precoUnitario: 4000n,
          custoUnitario: 5000n,
        },
      ],
      pagamentos: [["PIX", 3000n]],
    });

    const { porProduto } = await relatorioDeMargem(prisma, DIA_10);

    expect(porProduto[0]).toMatchObject({
      produtoId: PICANHA,
      vendido: "2000",
      custo: "2500",
      lucro: "-500",
      margemBps: -2500,
    });
  });

  it("brinde tem custo e não tem margem", async () => {
    await vender({
      em: MANHA,
      itens: [
        {
          produtoId: REFRI,
          quantidade: 1000n,
          precoUnitario: 990n,
          desconto: 990n,
          custoUnitario: 600n,
        },
      ],
      pagamentos: [],
    });

    const { resumo } = await relatorioDeMargem(prisma, DIA_10);

    expect(resumo).toMatchObject({ lucro: "-600", margemBps: undefined });
  });

  it("o banco recusa custo zero, que passaria por 100% de lucro", async () => {
    await expect(
      vender({
        em: MANHA,
        itens: [
          {
            produtoId: REFRI,
            quantidade: 1000n,
            precoUnitario: 990n,
            custoUnitario: 0n,
          },
        ],
        pagamentos: [["PIX", 990n]],
      }),
    ).rejects.toThrow(/ck_venda_itens_custo_positivo/);
  });
});
