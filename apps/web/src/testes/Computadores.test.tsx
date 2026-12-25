import { ClienteApi, ProvedorSessao, Sessao } from "@erp/cliente-api";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "../App.js";

/** Ligar outro caixa: quem usa está entre dois computadores (ADR-0036). */

const ADMINISTRADOR = {
  id: "018f3a2b-7c1d-7e4f-8a9b-1c2d3e4f0001",
  nome: "Dona Lurdes",
  matricula: "1",
  papel: "ADMIN",
  permissoes: ["usuario:criar"],
};
const AGORA = new Date("2026-12-25T15:00:00.000Z");
const minutos = (quantos: number): string =>
  new Date(AGORA.getTime() + quantos * 60_000).toISOString();

const CAIXA = { id: "caixa-2", nome: "Caixa 2", situacao: "AGUARDANDO" };
const LIGADO = {
  ...CAIXA,
  situacao: "LIGADA",
  ligadaEm: minutos(-600),
  vistaEm: minutos(-90),
};
const OFERTA = { estacao: CAIXA, codigo: "ABCD-2345", expiraEm: minutos(10) };

const json = (status: number, corpo: unknown): Response =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });

interface Loja {
  estacoes: unknown[];
  instalador?: string;
  enderecos: string[];
  respostas: Record<string, () => Response>;
  readonly pedidos: { readonly rota: string; readonly corpo: unknown }[];
}

let loja: Loja;
const usuario = userEvent.setup({
  advanceTimers: (tempo) => vi.advanceTimersByTime(tempo),
});

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: AGORA });
  loja = {
    estacoes: [],
    instalador: "/caixa",
    enderecos: ["192.168.0.10"],
    respostas: {},
    pedidos: [],
  };
});

afterEach(() => {
  vi.useRealTimers();
});

async function abrir(): Promise<void> {
  const buscar = vi.fn((url: string, init?: RequestInit) => {
    const rota = `${init?.method ?? "GET"} ${url.split("?")[0] ?? url}`;
    const corpo: unknown =
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    loja.pedidos.push({ rota, corpo });

    const respostas: Record<string, () => Response> = {
      "GET /api/acesso/eu": () => json(200, ADMINISTRADOR),
      "GET /api/produtos": () => json(200, { itens: [] }),
      "GET /api/estacoes": () =>
        json(200, {
          servidor: { nome: "BALCAO-PC", enderecos: loja.enderecos, porta: 3000 },
          instalador: loja.instalador,
          estacoes: loja.estacoes,
        }),
      ...loja.respostas,
    };

    return Promise.resolve(
      respostas[rota]?.() ?? json(404, { erro: { codigo: "X", mensagem: "Sumiu." } }),
    );
  });

  render(
    <ProvedorSessao
      contexto="RETAGUARDA"
      cliente={new ClienteApi(new Sessao(), "", buscar as unknown as typeof fetch)}
    >
      <App />
    </ProvedorSessao>,
  );
  await usuario.click(await screen.findByRole("button", { name: "Computadores" }));
}

const clicar = async (name: string): Promise<void> =>
  usuario.click(await screen.findByRole("button", { name }));

/** Uma volta da conferência automática. */
const passarOTempo = async (): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });

describe("adicionar um caixa", () => {
  it("🔑 mostra o código, o endereço e avisa sozinha quando o outro computador liga", async () => {
    loja.respostas["POST /api/estacoes"] = () => {
      loja.estacoes = [CAIXA];
      return json(201, OFERTA);
    };
    await abrir();
    expect(await screen.findByText("Nenhum outro caixa ligado.")).toBeInTheDocument();

    await usuario.type(screen.getByLabelText("Nome do caixa"), "Caixa 2");
    await clicar("Adicionar caixa");

    const passos = await screen.findByRole("region", { name: "Ligar Caixa 2" });
    expect(passos).toHaveFocus();
    expect(passos).toHaveTextContent("ABCD-2345");
    expect(passos).toHaveTextContent("http://balcao-pc:3000/caixa");
    expect(passos).toHaveTextContent("http://192.168.0.10:3000/caixa");
    expect(loja.pedidos).toContainEqual({
      rota: "POST /api/estacoes",
      corpo: { nome: "Caixa 2" },
    });

    loja.estacoes = [{ ...CAIXA, situacao: "LIGADA", ligadaEm: minutos(1) }];
    await passarOTempo();

    expect(
      await screen.findByText("Caixa 2 está ligado. Já dá para vender nele."),
    ).toBeInTheDocument();
    expect(screen.queryByText("ABCD-2345")).not.toBeInTheDocument();
  });

  it("o nome recusado diz por quê, e fica no campo para corrigir", async () => {
    loja.respostas["POST /api/estacoes"] = () =>
      json(409, { erro: { codigo: "CAIXA_JA_EXISTE", mensagem: "Já existe." } });
    await abrir();

    await usuario.type(await screen.findByLabelText("Nome do caixa"), "Caixa 2");
    await clicar("Adicionar caixa");

    expect(await screen.findByRole("alert")).toHaveTextContent("Já existe.");
    expect(screen.getByLabelText("Nome do caixa")).toHaveValue("Caixa 2");
  });

  it("servidor sem o instalador e sem rede diz o que falta", async () => {
    loja = { ...loja, enderecos: [], estacoes: [CAIXA] };
    delete loja.instalador;
    loja.respostas["POST /api/estacoes/caixa-2/codigo"] = () => json(200, OFERTA);
    await abrir();
    await clicar("Gerar código para Caixa 2");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Este servidor não tem o instalador do caixa.",
    );
  });
});

describe("trocar o computador de um caixa", () => {
  it("🔑 o caixa já ligado só é anunciado quando o computador novo entra", async () => {
    loja.estacoes = [LIGADO];
    loja.respostas["POST /api/estacoes/caixa-2/codigo"] = () =>
      json(200, { ...OFERTA, estacao: LIGADO });
    await abrir();
    const linha = within(await screen.findByRole("table")).getAllByRole("row")[1];
    expect(linha).toHaveTextContent("Caixa 2Ligadohá 1 hora");

    await clicar("Gerar código para Caixa 2");
    await passarOTempo();
    expect(screen.getByText("ABCD-2345")).toBeInTheDocument();

    loja.estacoes = [{ ...LIGADO, ligadaEm: minutos(1) }];
    await passarOTempo();
    expect(await screen.findByText(/Caixa 2 está ligado/)).toBeInTheDocument();
  });

  it("🔑 o código vencido é dito, e uma conferência que falha não o apaga", async () => {
    loja.estacoes = [CAIXA];
    loja.respostas["POST /api/estacoes/caixa-2/codigo"] = () => json(200, OFERTA);
    await abrir();
    await clicar("Gerar código para Caixa 2");
    await screen.findByText("ABCD-2345");

    const responder = loja.respostas;
    loja.respostas = { ...responder, "GET /api/estacoes": () => json(500, {}) };
    await passarOTempo();
    expect(screen.getByText("ABCD-2345")).toBeInTheDocument();

    loja.respostas = responder;
    vi.setSystemTime(new Date(minutos(11)));
    await passarOTempo();
    expect(await screen.findByText(/Este código venceu/)).toBeInTheDocument();
    await clicar("Fechar");
    expect(screen.queryByText("ABCD-2345")).not.toBeInTheDocument();
  });
});

describe("desligar", () => {
  it("🔑 pede confirmação, dizendo o que acontece com as vendas", async () => {
    loja.estacoes = [LIGADO];
    loja.respostas["POST /api/estacoes/caixa-2/desligamento"] = () => {
      loja.estacoes = [{ ...CAIXA, situacao: "DESLIGADA" }];
      return json(200, {});
    };
    await abrir();

    await clicar("Desligar Caixa 2");
    const pergunta = await screen.findByRole("alertdialog");
    expect(pergunta).toHaveTextContent("ainda não entregou fica guardado nele");
    await clicar("Voltar");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(loja.pedidos.some(({ rota }) => rota.startsWith("POST"))).toBe(false);

    await clicar("Desligar Caixa 2");
    await clicar("Desligar");

    expect(await screen.findByText("Desligado")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Desligar Caixa 2" }),
    ).not.toBeInTheDocument();
  });
});

it("sem conexão ao abrir, dá para tentar de novo", async () => {
  loja.respostas["GET /api/estacoes"] = () =>
    json(500, { erro: { codigo: "X", mensagem: "Algo deu errado." } });
  await abrir();
  await screen.findByText("Algo deu errado.");

  loja.respostas = {};
  await clicar("Tentar de novo");

  expect(await screen.findByText("Nenhum outro caixa ligado.")).toBeInTheDocument();
});
