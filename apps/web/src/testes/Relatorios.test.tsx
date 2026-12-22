import { ClienteApi, ProvedorSessao, Sessao } from "@erp/cliente-api";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { diaLocal } from "../periodo.js";
import { Relatorios } from "../telas/Relatorios.js";

const PRODUTO = {
  produtoId: "p1",
  sku: "REF001",
  descricao: "Refrigerante",
  unidade: "UN",
  quantidade: "3000",
  total: "2970",
};

const VENDAS = {
  de: "2026-08-01",
  ate: "2026-08-02",
  resumo: {
    quantidadeVendas: 4,
    totalBruto: "13000",
    descontos: "500",
    devolvido: "0",
    totalVendido: "12500",
    ticketMedio: "3125",
    produtosDistintos: 1,
  },
  porDia: [
    { dia: "2026-08-01", quantidadeVendas: 1, total: "2500" },
    { dia: "2026-08-02", quantidadeVendas: 3, total: "10000" },
  ],
  porForma: [
    { forma: "CREDIARIO", total: "10000" },
    { forma: "FORMA_NOVA", total: "2500" },
  ],
  porOperador: [{ operadorId: "u1", nome: "Maria", quantidadeVendas: 4, total: "12500" }],
  porCategoria: [{ nome: "Sem categoria", total: "12500" }],
  porProduto: [PRODUTO],
};

const MARGEM = {
  resumo: {
    vendidoComCusto: "2000",
    custo: "1200",
    lucro: "800",
    margemBps: 4000,
    vendidoSemCusto: "10500",
  },
  porProduto: [
    {
      produtoId: "p1",
      sku: "REF001",
      descricao: "Refrigerante",
      vendido: "2000",
      custo: "2500",
      lucro: "-500",
      margemBps: -2500,
    },
    {
      produtoId: "p2",
      sku: "B1",
      descricao: "Brinde",
      vendido: "0",
      custo: "0",
      lucro: "0",
    },
  ],
};

function json(status: number, corpo: unknown): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface Opcoes {
  readonly permissoes?: readonly string[];
  readonly vendas?: (url: string) => Response | Promise<Response>;
  readonly margem?: unknown;
}

async function montar(opcoes: Opcoes = {}): Promise<{ readonly urls: string[] }> {
  const urls: string[] = [];

  const buscar = vi.fn((url: string) => {
    urls.push(url);

    if (url.includes("/api/relatorios/vendas")) {
      return Promise.resolve(opcoes.vendas?.(url) ?? json(200, VENDAS));
    }
    if (url.includes("/api/relatorios/margem")) {
      return Promise.resolve(json(200, opcoes.margem ?? MARGEM));
    }
    if (url.includes("/api/acesso/eu") || url.includes("/api/acesso/renovar")) {
      return Promise.resolve(
        json(200, {
          token: "t",
          id: "u1",
          nome: "Ana",
          papel: "Gerente",
          permissoes: opcoes.permissoes ?? ["relatorio:vendas"],
          usuario: {
            id: "u1",
            nome: "Ana",
            papel: "Gerente",
            permissoes: opcoes.permissoes ?? ["relatorio:vendas"],
          },
        }),
      );
    }

    return Promise.resolve(json(200, {}));
  });

  const cliente = new ClienteApi(new Sessao(), "", buscar as unknown as typeof fetch);

  render(
    <ProvedorSessao contexto="RETAGUARDA" cliente={cliente}>
      <Relatorios />
    </ProvedorSessao>,
  );

  await waitFor(() => {
    expect(urls.some((url) => url.includes("/api/relatorios/vendas"))).toBe(true);
  });

  return { urls };
}

beforeEach(() => {
  globalThis.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("relatório de vendas", () => {
  it("🔑 abre no dia de hoje com o total em destaque", async () => {
    const { urls } = await montar();

    // O total também aparece nas quebras — e tem de ser o mesmo.
    expect((await screen.findAllByText("R$ 125,00")).length).toBeGreaterThan(1);
    expect(urls.some((url) => url.includes(`de=${diaLocal()}&ate=${diaLocal()}`))).toBe(
      true,
    );
  });

  it("fala a língua do lojista, e não a do sistema", async () => {
    await montar();

    const formas = await screen.findByRole("region", {
      name: "Como os clientes pagaram",
    });

    expect(within(formas).getByText("Crediário (a receber)")).toBeInTheDocument();
    // Forma que a tela ainda não conhece aparece crua, em vez de sumir da soma.
    expect(within(formas).getByText("FORMA_NOVA")).toBeInTheDocument();
  });

  it("num dia só não mostra a tabela dia a dia, que teria uma linha", async () => {
    await montar({
      vendas: () =>
        json(200, { ...VENDAS, ate: VENDAS.de, porDia: VENDAS.porDia.slice(0, 1) }),
    });

    expect(await screen.findByText("Total vendido · 01/08/2026")).toBeInTheDocument();
    expect(screen.queryByText("Dia a dia")).not.toBeInTheDocument();
  });

  it("período sem venda é dito, com o motivo mais comum", async () => {
    await montar({
      vendas: () =>
        json(200, { ...VENDAS, resumo: { ...VENDAS.resumo, quantidadeVendas: 0 } }),
    });

    expect(await screen.findByText("Nenhuma venda no período")).toBeInTheDocument();
  });

  it("🔑 dia só com devolução é mostrado: saiu dinheiro da gaveta", async () => {
    await montar({
      vendas: () =>
        json(200, {
          ...VENDAS,
          resumo: {
            ...VENDAS.resumo,
            quantidadeVendas: 0,
            devolvido: "990",
            totalVendido: "-990",
          },
        }),
    });

    expect(await screen.findByText("Devoluções (já descontadas)")).toBeInTheDocument();
    expect(screen.getByText("-R$ 9,90")).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma venda no período")).not.toBeInTheDocument();
  });

  it("erro do servidor vira mensagem, e dá para tentar de novo", async () => {
    let tentativas = 0;
    await montar({
      vendas: () => {
        tentativas += 1;
        return tentativas === 1
          ? json(400, {
              erro: { codigo: "PERIODO_INVALIDO", mensagem: "Confira as datas" },
            })
          : json(200, VENDAS);
      },
    });

    expect(await screen.findByText("Confira as datas")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));

    expect(await screen.findByText("Média por venda")).toBeInTheDocument();
  });

  it("mostra os primeiros produtos e abre o resto a pedido", async () => {
    const porProduto = Array.from({ length: 20 }, (_, indice) => ({
      ...PRODUTO,
      produtoId: `p${String(indice)}`,
      descricao: `Produto ${String(indice)}`,
    }));
    await montar({ vendas: () => json(200, { ...VENDAS, porProduto }) });

    await screen.findByText("Produto 14");
    expect(screen.queryByText("Produto 15")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Mostrar todos (20)" }));
    expect(screen.getByText("Produto 19")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Mostrar menos" }));
    expect(screen.queryByText("Produto 19")).not.toBeInTheDocument();
  });
});

describe("período", () => {
  it("atalho busca na hora e fica marcado", async () => {
    const { urls } = await montar();
    await screen.findByText("Média por venda");

    await userEvent.click(screen.getByRole("button", { name: "Este mês" }));
    await screen.findByText("Média por venda");

    expect(urls.some((url) => url.includes(`de=${diaLocal().slice(0, 8)}01`))).toBe(true);
    expect(screen.getByRole("button", { name: "Este mês" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("datas digitadas valem com Enter, sem mouse", async () => {
    const { urls } = await montar();
    await screen.findByText("Média por venda");

    for (const [rotulo, dia] of [
      [/^De/, "2026-07-01"],
      [/^Até/, "2026-07-15"],
    ] as const) {
      await userEvent.clear(screen.getByLabelText(rotulo));
      await userEvent.type(screen.getByLabelText(rotulo), dia);
    }
    await userEvent.keyboard("{Enter}");

    await waitFor(() => {
      expect(urls.some((url) => url.includes("de=2026-07-01&ate=2026-07-15"))).toBe(true);
    });
  });

  it("🔑 a resposta lenta do período antigo não cobre a do novo", async () => {
    let responderAntigo: (resposta: Response) => void = () => undefined;
    let pedidos = 0;

    await montar({
      vendas: () => {
        pedidos += 1;
        return pedidos === 1
          ? new Promise<Response>((resolver) => {
              responderAntigo = resolver;
            })
          : json(200, { ...VENDAS, de: "2026-07-01", ate: "2026-07-31" });
      },
    });

    await userEvent.click(screen.getByRole("button", { name: "Mês passado" }));
    const novo = "Total vendido · 01/07/2026 a 31/07/2026";
    await screen.findByText(novo);

    responderAntigo(json(200, VENDAS));
    await new Promise((resolver) => setTimeout(resolver, 20));

    expect(screen.getByText(novo)).toBeInTheDocument();
  });
});

describe("margem", () => {
  it("🔑 quem não pode ver custo nem chega a pedi-lo", async () => {
    const { urls } = await montar();
    await screen.findByText("Média por venda");

    expect(urls.some((url) => url.includes("margem"))).toBe(false);
    expect(screen.queryByText("Lucro sobre a mercadoria")).not.toBeInTheDocument();
  });

  it("🔑 avisa quanto da venda ficou fora da conta, e o que fazer", async () => {
    await montar({ permissoes: ["relatorio:vendas", "relatorio:margem"] });
    await userEvent.click(screen.getByRole("button", { name: "Hoje" }));

    const aviso = await screen.findByRole("note");

    expect(aviso).toHaveTextContent("R$ 105,00 em vendas ficaram fora desta conta");
    expect(aviso).toHaveTextContent("Informe o custo");
    expect(screen.getByText("40,0%")).toBeInTheDocument();
  });

  it("prejuízo é dito com palavra, não só com sinal", async () => {
    await montar({ permissoes: ["relatorio:vendas", "relatorio:margem"] });
    await userEvent.click(screen.getByRole("button", { name: "Hoje" }));

    expect(await screen.findByText("prejuízo")).toBeInTheDocument();
    expect(screen.getByText("-R$ 5,00")).toBeInTheDocument();
    // Brinde não tem margem; 0% diria que ele empatou.
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("com todo custo conhecido não há aviso nem lista vazia", async () => {
    await montar({
      permissoes: ["relatorio:vendas", "relatorio:margem"],
      margem: { resumo: { ...MARGEM.resumo, vendidoSemCusto: "0" }, porProduto: [] },
    });
    await userEvent.click(screen.getByRole("button", { name: "Hoje" }));

    await screen.findByText("Lucro sobre a mercadoria");
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.queryByText(/Lucro por produto/)).not.toBeInTheDocument();
  });
});

describe("planilha", () => {
  it("🔑 baixa todas as linhas, com números que o Excel soma", async () => {
    const arquivos: Blob[] = [];
    const nomes: string[] = [];
    URL.createObjectURL = vi.fn((arquivo: Blob) => {
      arquivos.push(arquivo);
      return "blob:teste";
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      nomes.push(this.download);
    });

    await montar({ permissoes: ["relatorio:vendas", "relatorio:margem"] });
    await userEvent.click(screen.getByRole("button", { name: "Hoje" }));
    await screen.findByText("Lucro sobre a mercadoria");

    for (const botao of screen.getAllByRole("button", { name: /^Baixar planilha/ })) {
      await userEvent.click(botao);
    }

    const textos = await Promise.all(arquivos.map((arquivo) => arquivo.text()));

    expect(nomes).toContain("produtos-vendidos-2026-08-01-a-2026-08-02.csv");
    expect(textos.some((texto) => texto.includes("REF001;Refrigerante;3;UN;29,70"))).toBe(
      true,
    );
    expect(textos.some((texto) => texto.includes("20,00;25,00;-5,00;-25,00"))).toBe(true);
  });
});
