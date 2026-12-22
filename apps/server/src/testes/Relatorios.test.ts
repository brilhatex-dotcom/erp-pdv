import type { FastifyInstance } from "fastify";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { Container } from "../composicao/container.js";
import {
  cadastrarProduto,
  cadastrarUsuario,
  limparBanco,
  logar,
  montarServidorDeTeste,
  prepararBanco,
} from "./apoio.js";

/**
 * Relatórios pela API, com a venda feita pelo caminho de verdade.
 *
 * A soma é testada em `@erp/database`. Aqui interessa a borda: quem pode ver o
 * quê, em que **dia** a venda cai e se o custo congelado chega até o relatório.
 */

let servidor: FastifyInstance;
let container: Container;

const ESTACAO = "018f3a2b-7c1d-7e4f-8a9b-1c2d3e4f9301";
const PIN_OPERADOR = "419273";
const PIN_SUPERVISOR = "860412";
const PIN_GERENTE = "573914";

/** 22h30 em Brasília; em UTC já é o dia seguinte. */
const NOITE = new Date("2026-08-11T01:30:00.000Z");

beforeAll(async () => {
  prepararBanco();
  const montado = await montarServidorDeTeste({ FUSO_HORARIO: "America/Sao_Paulo" });
  servidor = montado.servidor;
  container = montado.container;
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await servidor.close();
  await container.encerrar();
});

beforeEach(async () => {
  // Só o `Date`: o token confere a validade pelo relógio do processo, e falsear
  // os temporizadores travaria a conexão com o banco.
  vi.useFakeTimers({ toFake: ["Date"], now: NOITE });

  await limparBanco(container);
  await cadastrarProduto(container);

  for (const [matricula, nome, papel, pin] of [
    ["42", "Maria Operadora", "OPERADOR_CAIXA", PIN_OPERADOR],
    ["7", "João Supervisor", "SUPERVISOR", PIN_SUPERVISOR],
    ["1", "Ana Gerente", "GERENTE", PIN_GERENTE],
  ] as const) {
    await cadastrarUsuario(container, { matricula, nome, papel, pin });
  }
});

async function entrar(
  matricula: string,
  pin: string,
): Promise<{ authorization: string }> {
  return { authorization: `Bearer ${(await logar(servidor, matricula, pin)).token}` };
}

async function consultar(url: string, headers: { authorization: string }) {
  return servidor.inject({ method: "GET", url, headers });
}

async function abrirCaixa(headers: { authorization: string }): Promise<void> {
  await servidor.inject({
    method: "POST",
    url: "/api/caixa/abrir",
    headers,
    payload: { estacaoId: ESTACAO, fundoTroco: "10000" },
  });
}

/** Um refrigerante de R$ 9,90, que custa R$ 6,50 no cadastro, pago com R$ 10. */
async function vender(headers: { authorization: string }): Promise<string> {
  const { id } = (
    await servidor.inject({
      method: "POST",
      url: "/api/vendas",
      headers,
      payload: { estacaoId: ESTACAO },
    })
  ).json<{ id: string }>();

  const enviar = async (acao: string, payload: Record<string, unknown>) =>
    servidor.inject({
      method: "POST",
      url: `/api/vendas/${id}/${acao}`,
      headers,
      payload,
    });

  const item = await enviar("itens", { codigo: "7891000315507" });
  await enviar("pagamentos", { forma: "DINHEIRO", valor: "1000" });
  const finalizada = await enviar("finalizar", {});
  expect(finalizada.statusCode).toBe(200);

  return item.body + finalizada.body;
}

describe("GET /api/relatorios/vendas", () => {
  it("🔑 a venda das 22h30 está no relatório de hoje", async () => {
    const operador = await entrar("42", PIN_OPERADOR);
    await abrirCaixa(operador);
    await vender(operador);

    const resposta = await consultar(
      "/api/relatorios/vendas",
      await entrar("7", PIN_SUPERVISOR),
    );

    expect(resposta.statusCode).toBe(200);
    expect(resposta.json()).toMatchObject({
      de: "2026-08-10",
      ate: "2026-08-10",
      resumo: { quantidadeVendas: 1, totalVendido: "990" },
      porDia: [{ dia: "2026-08-10", total: "990" }],
      porForma: [{ forma: "DINHEIRO", total: "990" }],
      porOperador: [{ nome: "Maria Operadora" }],
    });
  });

  it("o operador de caixa não vê o faturamento", async () => {
    const resposta = await consultar(
      "/api/relatorios/vendas",
      await entrar("42", PIN_OPERADOR),
    );

    expect(resposta.statusCode).toBe(403);
  });

  it("sem login é 401", async () => {
    const resposta = await servidor.inject({
      method: "GET",
      url: "/api/relatorios/vendas",
    });

    expect(resposta.statusCode).toBe(401);
  });

  it.each(["de=ontem", "de=2026-08-02&ate=2026-08-01", "de=2020-01-01&ate=2026-01-01"])(
    "período sem sentido é 400: %s",
    async (consulta) => {
      const cabecalho = await entrar("1", PIN_GERENTE);

      for (const relatorio of ["vendas", "margem"]) {
        const resposta = await consultar(
          `/api/relatorios/${relatorio}?${consulta}`,
          cabecalho,
        );

        expect(resposta.statusCode).toBe(400);
        expect(resposta.json()).toMatchObject({ erro: { codigo: "PERIODO_INVALIDO" } });
      }
    },
  );
});

describe("devolução pelo caminho de verdade", () => {
  it("🔑 devolver a mercadoria zera a venda, o custo e o lucro", async () => {
    const operador = await entrar("42", PIN_OPERADOR);
    await abrirCaixa(operador);
    await vender(operador);

    const venda = await container.prisma.venda.findFirstOrThrow();
    const supervisor = await entrar("7", PIN_SUPERVISOR);
    const devolucao = await servidor.inject({
      method: "POST",
      url: `/api/vendas/${venda.id}/devolucoes`,
      headers: supervisor,
      payload: {
        estacaoId: ESTACAO,
        itens: [
          {
            numeroItem: 1,
            quantidade: { milesimos: "1000", unidade: "UN" },
            destino: "ESTOQUE",
          },
        ],
        formaReembolso: "DINHEIRO",
        motivo: "Cliente desistiu",
      },
    });
    expect(devolucao.statusCode).toBe(201);

    const vendas = await consultar("/api/relatorios/vendas", supervisor);
    const margem = await consultar(
      "/api/relatorios/margem",
      await entrar("1", PIN_GERENTE),
    );

    expect(vendas.json()).toMatchObject({
      resumo: { quantidadeVendas: 1, devolvido: "990", totalVendido: "0" },
      porForma: [{ forma: "DINHEIRO", total: "0" }],
    });
    expect(margem.json()).toMatchObject({
      resumo: { vendidoComCusto: "0", custo: "0", lucro: "0" },
    });
  });
});

describe("GET /api/relatorios/margem", () => {
  it("🔑 o supervisor vê a venda, e não quanto a loja paga", async () => {
    const operador = await entrar("42", PIN_OPERADOR);
    await abrirCaixa(operador);
    const respostasDoBalcao = await vender(operador);

    const supervisor = await entrar("7", PIN_SUPERVISOR);
    const vendas = await consultar("/api/relatorios/vendas", supervisor);

    expect((await consultar("/api/relatorios/margem", supervisor)).statusCode).toBe(403);
    // O custo é gravado na venda; não pode voltar por nenhuma outra porta.
    expect(vendas.body).not.toMatch(/custo/i);
    expect(respostasDoBalcao).not.toMatch(/custo/i);
  });

  it("🔑 mudar o custo do produto não muda o lucro do que já foi vendido", async () => {
    const operador = await entrar("42", PIN_OPERADOR);
    await abrirCaixa(operador);
    await vender(operador);

    await container.prisma.produto.updateMany({ data: { custo: 900n } });

    const resposta = await consultar(
      "/api/relatorios/margem",
      await entrar("1", PIN_GERENTE),
    );

    expect(resposta.json()).toMatchObject({
      resumo: {
        vendidoComCusto: "990",
        custo: "650",
        lucro: "340",
        margemBps: 3434,
        vendidoSemCusto: "0",
      },
    });
  });
});

describe("o dia da loja nas outras telas", () => {
  it("🔑 o caixa aberto à noite aparece na conferência de hoje", async () => {
    await abrirCaixa(await entrar("42", PIN_OPERADOR));

    const gerente = await entrar("1", PIN_GERENTE);
    const hoje = await consultar(
      "/api/caixa/sessoes?de=2026-08-10&ate=2026-08-10",
      gerente,
    );
    const semFiltro = await consultar("/api/caixa/sessoes", gerente);

    expect(hoje.json<{ sessoes: unknown[] }>().sessoes).toHaveLength(1);
    expect(semFiltro.json<{ sessoes: unknown[] }>().sessoes).toHaveLength(1);
  });

  it("🔑 a sangria das 22h30 está na auditoria de hoje", async () => {
    await container.prisma.registroAuditoria.create({
      data: {
        id: "018f3a2b-7c1d-7e4f-8a9b-1c2d3e4f9401",
        ocorridoEm: NOITE,
        acao: "SANGRIA",
        descricao: "Sangria de R$ 100,00",
      },
    });
    const gerente = await entrar("1", PIN_GERENTE);

    for (const consulta of ["", "&de=2026-08-10&ate=2026-08-10"]) {
      const resposta = await consultar(`/api/auditoria?acao=SANGRIA${consulta}`, gerente);
      expect(resposta.json<{ registros: unknown[] }>().registros).toHaveLength(1);
    }

    const invertido = await consultar(
      "/api/auditoria?de=2026-08-10&ate=2026-08-01",
      gerente,
    );
    expect(invertido.statusCode).toBe(400);
  });

  it("período de caixa invertido é recusado", async () => {
    const resposta = await consultar(
      "/api/caixa/sessoes?de=2026-08-10&ate=2026-08-01",
      await entrar("1", PIN_GERENTE),
    );

    expect(resposta.statusCode).toBe(400);
  });

  it("🔑 a conta que vence hoje não está vencida às 22h30", async () => {
    const gerente = await entrar("1", PIN_GERENTE);

    const criado = await servidor.inject({
      method: "POST",
      url: "/api/financeiro/titulos",
      headers: gerente,
      payload: {
        tipo: "PAGAR",
        contraparteNome: "Companhia de energia",
        valor: "15000",
        vencimento: "2026-08-10T12:00:00.000Z",
      },
    });

    expect(criado.statusCode).toBe(201);
    expect(criado.json()).toMatchObject({ itens: [{ vencido: false, diasEmAtraso: 0 }] });
  });
});
