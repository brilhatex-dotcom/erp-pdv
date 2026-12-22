import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { caixasAbertos, painelDeVendas } from "../consultas/painel.js";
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
const SUPERVISOR = id(8);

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
}): Promise<string> {
  numero += 1;
  const vendaId = id(1000 + numero);

  await prisma.venda.create({
    data: {
      id: vendaId,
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

  return vendaId;
}

/** Devolve parte do primeiro item da venda. */
async function devolver(dados: {
  readonly vendaId: string;
  readonly em: string;
  readonly produtoId: string;
  readonly quantidade: bigint;
  readonly valor: bigint;
  readonly forma?: "DINHEIRO" | "PIX" | "CARTAO" | "ABATER_FIADO";
  readonly destino?: "ESTOQUE" | "PERDA";
}): Promise<void> {
  numero += 1;

  await prisma.devolucao.create({
    data: {
      id: id(5000 + numero),
      vendaId: dados.vendaId,
      numeroVenda: 1,
      formaReembolso: dados.forma ?? "DINHEIRO",
      motivo: "Cliente desistiu",
      // Quem atende a troca não é quem vendeu.
      usuarioId: SUPERVISOR,
      sessaoCaixaId: CAIXA,
      ocorridaEm: new Date(dados.em),
      itens: {
        create: {
          numeroItem: 1,
          produtoId: dados.produtoId,
          descricao: "congelada",
          quantidade: dados.quantidade,
          unidade: "UN",
          valor: dados.valor,
          destino: dados.destino ?? "ESTOQUE",
        },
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
      usuarios: {
        create: [
          { id: MARIA, matricula: "42", nome: "Maria" },
          { id: SUPERVISOR, matricula: "7", nome: "João" },
        ],
      },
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
      devolvido: "0",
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

describe("devoluções nas vendas", () => {
  const TRES_REFRIS = {
    em: MANHA,
    itens: [{ produtoId: REFRI, quantidade: 3000n, precoUnitario: 990n }],
  };

  it("🔑 toda quebra continua somando o total, já sem o que voltou", async () => {
    const vendaId = await vender({
      ...TRES_REFRIS,
      pagamentos: [["CARTAO_DEBITO", 2970n]],
    });
    await devolver({
      vendaId,
      em: MANHA,
      produtoId: REFRI,
      quantidade: 1000n,
      valor: 990n,
      forma: "CARTAO",
    });

    const relatorio = await relatorioDeVendas(prisma, DIA_10);

    expect(relatorio.resumo).toEqual({
      quantidadeVendas: 1,
      totalBruto: "2970",
      descontos: "0",
      devolvido: "990",
      totalVendido: "1980",
      ticketMedio: "2970",
      produtosDistintos: 1,
    });
    for (const quebra of [
      relatorio.porDia,
      relatorio.porForma,
      relatorio.porOperador,
      relatorio.porCategoria,
      relatorio.porProduto,
    ]) {
      expect(somar(quebra)).toBe("1980");
    }
    expect(relatorio.porProduto[0]?.quantidade).toBe("2000");
    // A devolução é de quem vendeu: o supervisor não aparece com total negativo.
    expect(relatorio.porOperador.map((linha) => linha.nome)).toEqual(["Maria"]);
    expect(relatorio.porForma).toEqual([
      { forma: "CARTAO_DEBITO", total: "2970" },
      { forma: "CARTAO", total: "-990" },
    ]);
  });

  it("🔑 a troca de amanhã não muda o relatório de hoje", async () => {
    const vendaId = await vender({ ...TRES_REFRIS, pagamentos: [["PIX", 2970n]] });
    await devolver({
      vendaId,
      em: "2026-08-11T13:00:00.000Z",
      produtoId: REFRI,
      quantidade: 1000n,
      valor: 990n,
    });

    const hoje = await relatorioDeVendas(prisma, DIA_10);
    const amanha = await relatorioDeVendas(prisma, {
      de: DIA_10.ate,
      ate: new Date("2026-08-12T03:00:00.000Z"),
      fuso: FUSO,
    });

    expect(hoje.resumo).toMatchObject({ totalVendido: "2970", devolvido: "0" });
    expect(amanha.resumo).toMatchObject({
      quantidadeVendas: 0,
      devolvido: "990",
      totalVendido: "-990",
      ticketMedio: "0",
    });
    expect(amanha.porForma).toEqual([{ forma: "DINHEIRO", total: "-990" }]);
  });

  it("abater do fiado diminui o crediário, e não o dinheiro", async () => {
    const vendaId = await vender({ ...TRES_REFRIS, pagamentos: [["CREDIARIO", 2970n]] });
    await devolver({
      vendaId,
      em: MANHA,
      produtoId: REFRI,
      quantidade: 1000n,
      valor: 990n,
      forma: "ABATER_FIADO",
    });

    const { porForma } = await relatorioDeVendas(prisma, DIA_10);

    expect(porForma).toEqual([{ forma: "CREDIARIO", total: "1980" }]);
  });
});

describe("relatorioDeMargem", () => {
  it.each([
    // Voltou à prateleira: sai a venda e sai o custo. 2 × (10 − 6) = 8.
    ["ESTOQUE", { vendidoComCusto: "2000", custo: "1200", lucro: "800" }],
    // Voltou estragado: o dinheiro foi devolvido e a mercadoria se perdeu.
    ["PERDA", { vendidoComCusto: "2000", custo: "1800", lucro: "200" }],
  ] as const)("🔑 devolução para %s", async (destino, esperado) => {
    const vendaId = await vender({
      em: MANHA,
      itens: [
        {
          produtoId: REFRI,
          quantidade: 3000n,
          precoUnitario: 1000n,
          custoUnitario: 600n,
        },
      ],
      pagamentos: [["PIX", 3000n]],
    });
    await devolver({
      vendaId,
      em: MANHA,
      produtoId: REFRI,
      quantidade: 1000n,
      valor: 1000n,
      destino,
    });

    const { resumo, porProduto } = await relatorioDeMargem(prisma, DIA_10);

    expect(resumo).toMatchObject(esperado);
    expect(porProduto[0]).toMatchObject({ lucro: esperado.lucro });
  });

  it("devolução de item sem custo sai do que ficou fora da conta", async () => {
    const vendaId = await vender({
      em: MANHA,
      itens: [{ produtoId: REFRI, quantidade: 3000n, precoUnitario: 990n }],
      pagamentos: [["PIX", 2970n]],
    });
    await devolver({
      vendaId,
      em: MANHA,
      produtoId: REFRI,
      quantidade: 1000n,
      valor: 990n,
    });

    const { resumo } = await relatorioDeMargem(prisma, DIA_10);

    expect(resumo).toMatchObject({ custo: "0", vendidoSemCusto: "1980" });
  });

  it("🔑 período só de devolução não tem margem: ela sairia com o sinal trocado", async () => {
    const vendaId = await vender({
      em: "2026-08-01T13:00:00.000Z",
      itens: [
        {
          produtoId: REFRI,
          quantidade: 1000n,
          precoUnitario: 1000n,
          custoUnitario: 600n,
        },
      ],
      pagamentos: [["PIX", 1000n]],
    });
    await devolver({
      vendaId,
      em: MANHA,
      produtoId: REFRI,
      quantidade: 1000n,
      valor: 1000n,
    });

    const { resumo } = await relatorioDeMargem(prisma, DIA_10);

    expect(resumo).toMatchObject({ lucro: "-400", margemBps: undefined });
  });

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
});

describe("painelDeVendas", () => {
  /** Terça, 11 de agosto, 10h em Brasília. */
  const PERIODOS = {
    hoje: {
      de: new Date("2026-08-11T03:00:00.000Z"),
      ate: new Date("2026-08-12T03:00:00.000Z"),
    },
    semanaPassada: {
      de: new Date("2026-08-04T03:00:00.000Z"),
      ate: new Date("2026-08-04T13:00:00.000Z"),
    },
    mes: {
      de: new Date("2026-08-01T03:00:00.000Z"),
      ate: new Date("2026-08-12T03:00:00.000Z"),
    },
    mesPassado: {
      de: new Date("2026-07-01T03:00:00.000Z"),
      ate: new Date("2026-07-11T13:00:00.000Z"),
    },
    dias: ["2026-08-09", "2026-08-10", "2026-08-11"],
    inicioDoGrafico: new Date("2026-08-09T03:00:00.000Z"),
    fuso: FUSO,
  };

  const umRefri = (em: string, quantidade = 1000n) =>
    vender({
      em,
      itens: [{ produtoId: REFRI, quantidade, precoUnitario: 1000n }],
      pagamentos: [["PIX", quantidade]],
    });

  it("🔑 cada venda cai no seu intervalo, e a de hoje também é do mês", async () => {
    await umRefri("2026-08-11T12:00:00.000Z", 5000n);
    await umRefri("2026-08-04T12:59:00.000Z", 2000n);
    // Terça passada, mas depois da hora de agora: fora da comparação, no mês.
    await umRefri("2026-08-04T13:00:00.000Z", 3000n);
    await umRefri("2026-07-11T12:59:00.000Z", 4000n);
    await umRefri("2026-07-11T13:00:00.000Z", 9000n);

    const painel = await painelDeVendas(prisma, PERIODOS);

    expect(painel).toMatchObject({
      hoje: { quantidadeVendas: 1, total: "5000" },
      semanaPassada: { quantidadeVendas: 1, total: "2000" },
      mes: { quantidadeVendas: 3, total: "10000" },
      mesPassado: { quantidadeVendas: 1, total: "4000" },
    });
  });

  it("🔑 dia sem venda aparece zerado, e a venda das 23h fica no dia dela", async () => {
    // 02h UTC do dia 11 são 23h do dia 10 na loja.
    await umRefri("2026-08-11T02:00:00.000Z");

    const { porDia } = await painelDeVendas(prisma, PERIODOS);

    expect(porDia).toEqual([
      { dia: "2026-08-09", quantidadeVendas: 0, total: "0" },
      { dia: "2026-08-10", quantidadeVendas: 1, total: "1000" },
      { dia: "2026-08-11", quantidadeVendas: 0, total: "0" },
    ]);
  });

  it("🔑 concorda com o relatório do mesmo dia, com devolução e desconto", async () => {
    const vendaId = await vender({
      em: "2026-08-11T12:00:00.000Z",
      itens: [
        { produtoId: REFRI, quantidade: 3000n, precoUnitario: 990n, desconto: 70n },
        { produtoId: PICANHA, quantidade: 1235n, precoUnitario: 6990n },
      ],
      pagamentos: [["PIX", 11532n]],
    });
    await devolver({
      vendaId,
      em: "2026-08-11T12:30:00.000Z",
      produtoId: REFRI,
      quantidade: 1000n,
      valor: 967n,
    });

    const painel = await painelDeVendas(prisma, PERIODOS);
    const relatorio = await relatorioDeVendas(prisma, { ...PERIODOS.hoje, fuso: FUSO });

    expect(painel.hoje.total).toBe(relatorio.resumo.totalVendido);
    expect(painel.porDia.at(-1)?.total).toBe(relatorio.resumo.totalVendido);
    expect(painel.maisVendidosHoje.map((linha) => linha.total)).toEqual(
      relatorio.porProduto.map((linha) => linha.total),
    );
  });

  it("produto só devolvido não entra nos mais vendidos", async () => {
    const vendaId = await umRefri("2026-08-10T13:00:00.000Z");
    await devolver({
      vendaId,
      em: "2026-08-11T12:00:00.000Z",
      produtoId: REFRI,
      quantidade: 1000n,
      valor: 1000n,
    });

    const painel = await painelDeVendas(prisma, PERIODOS);

    expect(painel.hoje).toEqual({ quantidadeVendas: 0, total: "-1000" });
    expect(painel.maisVendidosHoje).toEqual([]);
  });

  it("🔑 o caixa aberto há dias aparece, e o fechado não", async () => {
    await prisma.sessaoCaixa.deleteMany({});
    const sessao = (
      numeroDoId: number,
      abertaEm: string,
      status: "ABERTA" | "FECHADA",
    ) => ({
      id: id(numeroDoId),
      estacaoId: id(numeroDoId + 100),
      operadorId: MARIA,
      fundoTroco: 0n,
      status,
      abertaEm: new Date(abertaEm),
      totalVendido: 1500n,
      quantidadeVendas: 2,
    });
    await prisma.sessaoCaixa.createMany({
      data: [
        sessao(701, "2026-08-11T11:00:00.000Z", "ABERTA"),
        sessao(702, "2026-08-08T11:00:00.000Z", "ABERTA"),
        sessao(703, "2026-08-07T11:00:00.000Z", "FECHADA"),
      ],
    });

    const abertos = await caixasAbertos(prisma);

    expect(abertos.map((caixa) => caixa.id)).toEqual([id(702), id(701)]);
    expect(abertos[0]).toMatchObject({ operadorNome: "Maria", totalVendido: "1500" });
  });
});
