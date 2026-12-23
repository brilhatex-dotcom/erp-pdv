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
 * O painel pela API, com a venda feita pelo caminho de verdade.
 *
 * As somas são testadas em `@erp/database`. Aqui interessa a borda: quem recebe
 * o quê, em que **dia** as coisas caem e quais avisos aparecem.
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

interface Painel {
  readonly hoje: string;
  readonly vendas: { readonly hoje: { quantidadeVendas: number; total: string } };
  readonly lucroDeHoje?: { readonly lucro: string };
  readonly caixasAbertos: readonly { operadorNome: string; deOutroDia: boolean }[];
  readonly avisos: readonly { tipo: string; quantidade: number; total?: string }[];
}

async function painel(headers: { authorization: string }): Promise<Painel> {
  const resposta = await consultar("/api/painel", headers);
  expect(resposta.statusCode).toBe(200);
  return resposta.json<Painel>();
}

async function lancarConta(
  headers: { authorization: string },
  tipo: "PAGAR" | "RECEBER",
  dia: string,
): Promise<void> {
  const resposta = await servidor.inject({
    method: "POST",
    url: "/api/financeiro/titulos",
    headers,
    payload: {
      tipo,
      contraparteNome: "Energia",
      valor: "15000",
      vencimento: `${dia}T12:00:00.000Z`,
    },
  });
  expect(resposta.statusCode).toBe(201);
}

describe("GET /api/painel", () => {
  it("🔑 a venda das 22h30 é de hoje, e o gerente vê o lucro dela", async () => {
    const operador = await entrar("42", PIN_OPERADOR);
    await abrirCaixa(operador);
    await vender(operador);

    const visto = await painel(await entrar("1", PIN_GERENTE));

    expect(visto).toMatchObject({
      hoje: "2026-08-10",
      vendas: { hoje: { quantidadeVendas: 1, total: "990" } },
      lucroDeHoje: { lucro: "340" },
      caixasAbertos: [{ operadorNome: "Maria Operadora", deOutroDia: false }],
    });
  });

  it("🔑 o supervisor não recebe lucro, contas nem cópias — nem na resposta", async () => {
    await lancarConta(await entrar("1", PIN_GERENTE), "PAGAR", "2026-08-01");

    const visto = await painel(await entrar("7", PIN_SUPERVISOR));

    expect(visto).not.toHaveProperty("lucroDeHoje");
    expect(visto.avisos).toEqual([]);
  });

  it("o operador de caixa não vê o painel, e sem login é 401", async () => {
    const operador = await consultar("/api/painel", await entrar("42", PIN_OPERADOR));
    const ninguem = await servidor.inject({ method: "GET", url: "/api/painel" });

    expect(operador.statusCode).toBe(403);
    expect(ninguem.statusCode).toBe(401);
  });

  it("🔑 às 22h30, a conta que vence hoje não está vencida", async () => {
    const gerente = await entrar("1", PIN_GERENTE);
    await lancarConta(gerente, "PAGAR", "2026-08-10");
    await lancarConta(gerente, "PAGAR", "2026-08-09");
    await lancarConta(gerente, "RECEBER", "2026-08-09");
    await lancarConta(gerente, "RECEBER", "2026-08-10");

    const { avisos } = await painel(gerente);

    expect(avisos).toEqual([
      // A suíte sobe sem pasta de cópias: é o pior aviso, e vem primeiro.
      { tipo: "COPIA_DE_SEGURANCA", quantidade: 1 },
      { tipo: "PAGAR_VENCIDAS", quantidade: 1, total: "15000" },
      { tipo: "PAGAR_HOJE", quantidade: 1, total: "15000" },
      { tipo: "RECEBER_VENCIDAS", quantidade: 1, total: "15000" },
    ]);
  });

  it("🔑 caixa que passou a noite aberto e estoque negativo viram aviso", async () => {
    const operador = await entrar("42", PIN_OPERADOR);
    await abrirCaixa(operador);
    await vender(operador);

    vi.setSystemTime(new Date("2026-08-11T11:00:00.000Z"));
    const visto = await painel(await entrar("7", PIN_SUPERVISOR));

    expect(visto.caixasAbertos).toMatchObject([{ deOutroDia: true }]);
    // Vendeu sem nunca ter dado entrada.
    expect(visto.avisos).toEqual([
      { tipo: "CAIXA_DE_OUTRO_DIA", quantidade: 1 },
      { tipo: "ESTOQUE_NEGATIVO", quantidade: 1 },
    ]);
  });
});
