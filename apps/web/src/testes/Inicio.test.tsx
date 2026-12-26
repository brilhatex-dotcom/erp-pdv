import { ClienteApi, ProvedorSessao, Sessao } from "@erp/cliente-api";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "../App.js";

/** De 28/07 a 10/08/2026; hoje é segunda, 10 de agosto. */
const DIAS = Array.from({ length: 14 }, (_, indice) => {
  const data = new Date(Date.UTC(2026, 6, 28 + indice)).toISOString().slice(0, 10);
  const total = { 4: "480000", 13: "120050" }[indice] ?? "100000";

  return { dia: data, quantidadeVendas: indice === 13 ? 1 : 10, total };
});

const PAINEL = {
  hoje: "2026-08-10",
  atualizadoEm: new Date(2026, 7, 10, 14, 32).toISOString(),
  vendas: {
    hoje: { quantidadeVendas: 1, total: "120050" },
    semanaPassada: { quantidadeVendas: 9, total: "100000" },
    mes: { quantidadeVendas: 80, total: "900000" },
    mesPassado: { quantidadeVendas: 90, total: "1000000" },
    porDia: DIAS,
    maisVendidosHoje: [
      {
        produtoId: "p1",
        descricao: "Pão francês",
        unidade: "KG",
        quantidade: "12500",
        total: "23625",
      },
    ],
  },
  lucroDeHoje: { lucro: "40000", vendidoSemCusto: "5000" },
  caixasAbertos: [] as unknown[],
  avisos: [] as unknown[],
};

const GERENTE = [
  "relatorio:vendas",
  "relatorio:margem",
  "financeiro:ver",
  "backup:executar",
];

function json(status: number, corpo: unknown): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function montar(
  painel: () => Response = () => json(200, PAINEL),
  permissoes: readonly string[] = GERENTE,
): Promise<{ readonly urls: string[] }> {
  const urls: string[] = [];
  const buscar = vi.fn((url: string) => {
    urls.push(url);
    if (url.startsWith("/api/painel")) return Promise.resolve(painel());
    if (url.startsWith("/api/acesso/eu")) {
      return Promise.resolve(
        json(200, { id: "u1", nome: "Ana", papel: "GERENTE", permissoes }),
      );
    }
    if (url.startsWith("/api/caixa/sessoes")) {
      return Promise.resolve(json(200, { sessoes: [] }));
    }
    return Promise.resolve(json(200, { itens: [] }));
  });

  render(
    <ProvedorSessao
      contexto="RETAGUARDA"
      cliente={new ClienteApi(new Sessao(), "", buscar as unknown as typeof fetch)}
    >
      <App />
    </ProvedorSessao>,
  );
  await screen.findByRole("button", { name: "Sair" });

  return { urls };
}

const comAvisos =
  (avisos: unknown[], caixasAbertos: unknown[] = []) =>
  () =>
    json(200, { ...PAINEL, avisos, caixasAbertos });

beforeEach(() => {
  globalThis.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Início", () => {
  it("🔑 abre no dia da loja: total, comparação, lucro e a hora dos números", async () => {
    await montar();

    const hoje = await screen.findByRole("region", { name: "Vendido hoje" });
    expect(hoje).toHaveTextContent("R$ 1.200,50");
    expect(hoje).toHaveTextContent(
      "20% a mais que segunda-feira, 03/08, até esta hora (R$ 1.000,00).",
    );
    expect(hoje).toHaveTextContent("R$ 400,00");
    expect(hoje).toHaveTextContent("Sem contar R$ 50,00 em produtos sem custo");
    expect(screen.getByRole("region", { name: "Vendido neste mês" })).toHaveTextContent(
      "10% a menos que o mês passado",
    );
    expect(screen.getByText(/10\/08\/2026 · números das 14:32/)).toBeVisible();
    expect(screen.getByText("12,5 kg")).toBeVisible();
    expect(screen.getByText("Nada pendente agora.")).toBeVisible();
  });

  it("🔑 quem não pode ver faturamento abre em Produtos, e o painel nem é pedido", async () => {
    const { urls } = await montar(undefined, ["venda:criar"]);

    expect(await screen.findByRole("heading", { name: "Produtos" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Início" })).not.toBeInTheDocument();
    expect(urls.some((url) => url.startsWith("/api/painel"))).toBe(false);
  });

  it("sem margem na resposta, não há quadro de lucro nem R$ 0,00 no lugar", async () => {
    await montar(() => json(200, { ...PAINEL, lucroDeHoje: undefined }));

    const hoje = await screen.findByRole("region", { name: "Vendido hoje" });
    expect(hoje).not.toHaveTextContent("Lucro");
  });

  it.each([
    ["0", "Sem vendas para comparar com segunda-feira"],
    ["-500", "Sem vendas para comparar com segunda-feira"],
    ["120000", "Praticamente igual a segunda-feira"],
  ])("comparação com base %s não inventa porcentagem", async (total, frase) => {
    await montar(() =>
      json(200, {
        ...PAINEL,
        vendas: { ...PAINEL.vendas, semanaPassada: { quantidadeVendas: 0, total } },
      }),
    );

    const hoje = await screen.findByRole("region", { name: "Vendido hoje" });
    expect(hoje).toHaveTextContent(frase);
    expect(hoje).not.toHaveTextContent("%");
  });

  it("loja recém-instalada: tudo zerado, e nada quebra", async () => {
    const zero = { quantidadeVendas: 0, total: "0" };
    await montar(() =>
      json(200, {
        ...PAINEL,
        vendas: {
          hoje: zero,
          semanaPassada: zero,
          mes: zero,
          mesPassado: zero,
          porDia: DIAS.map(({ dia }) => ({ dia, ...zero })),
          maisVendidosHoje: [],
        },
        lucroDeHoje: { lucro: "0", vendidoSemCusto: "0" },
      }),
    );

    expect(await screen.findByText(/Nenhuma venda nos últimos 14 dias/)).toBeVisible();
    expect(screen.getByText("Nenhuma venda hoje ainda.")).toBeVisible();
    expect(screen.getByText("Nenhum caixa aberto.")).toBeVisible();
  });
});

describe("Avisos do Início", () => {
  it.each([
    [
      { tipo: "PAGAR_VENCIDAS", quantidade: 2, total: "30000" },
      "2 contas a pagar vencidas: R$ 300,00.",
      "Ver vencidas a pagar",
      /titulos\?tipo=PAGAR&.*vencidosAte=/,
    ],
    [
      { tipo: "PAGAR_HOJE", quantidade: 1, total: "15000" },
      "1 conta a pagar vence hoje: R$ 150,00.",
      "Ver contas a pagar",
      /titulos\?tipo=PAGAR&apenasEmAberto=true$/,
    ],
    [
      { tipo: "RECEBER_VENCIDAS", quantidade: 1, total: "5000" },
      "1 conta a receber vencida: R$ 50,00.",
      "Ver quem deve",
      /titulos\?tipo=RECEBER&.*vencidosAte=/,
    ],
    [
      { tipo: "ESTOQUE_NEGATIVO", quantidade: 3 },
      "3 produtos com estoque negativo: falta lançar a entrada.",
      "Ver negativos",
      /saldos\?.*situacao=NEGATIVO/,
    ],
    [
      { tipo: "ESTOQUE_ABAIXO_DO_MINIMO", quantidade: 1 },
      "1 produto abaixo do estoque mínimo.",
      "Ver o que repor",
      /saldos\?.*situacao=ABAIXO_DO_MINIMO/,
    ],
    [
      { tipo: "COPIA_DE_SEGURANCA", quantidade: 1 },
      /A cópia de segurança não está em dia/,
      "Ver cópias",
      /copias-de-seguranca/,
    ],
  ])("🔑 $tipo leva à lista já filtrada", async (aviso, texto, botao, url) => {
    const { urls } = await montar(comAvisos([aviso]));

    expect(await screen.findByText(texto)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: botao }));

    await waitFor(() => {
      expect(urls.some((atual) => url.test(atual))).toBe(true);
    });
  });

  it("🔑 caixa de outro dia abre a conferência a partir do dia em que ele abriu", async () => {
    const { urls } = await montar(
      comAvisos(
        [{ tipo: "CAIXA_DE_OUTRO_DIA", quantidade: 1 }],
        [
          {
            id: "c1",
            operadorNome: "Maria",
            abertaEm: new Date(2026, 7, 8, 7, 5).toISOString(),
            quantidadeVendas: 12,
            totalVendido: "50000",
            deOutroDia: true,
          },
        ],
      ),
    );

    expect(await screen.findByText("desde 08/08, 07:05 · 12 vendas")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Ver caixas" }));

    await waitFor(() => {
      expect(urls.some((url) => url.includes("sessoes?de=2026-08-08&"))).toBe(true);
    });
    // Sem isto, quem usa teclado voltaria ao topo da página.
    expect(screen.getByRole("main")).toHaveFocus();
  });

  it.each([
    [
      { tipo: "PAGAR_VENCIDAS", quantidade: 1, total: "100" },
      "1 conta a pagar vencida: R$ 1,00.",
    ],
    [
      { tipo: "PAGAR_HOJE", quantidade: 2, total: "100" },
      "2 contas a pagar vencem hoje: R$ 1,00.",
    ],
    [
      { tipo: "RECEBER_VENCIDAS", quantidade: 2, total: "100" },
      "2 contas a receber vencidas: R$ 1,00.",
    ],
    [
      { tipo: "ESTOQUE_NEGATIVO", quantidade: 1 },
      "1 produto com estoque negativo: falta lançar a entrada.",
    ],
    [
      { tipo: "ESTOQUE_ABAIXO_DO_MINIMO", quantidade: 5 },
      "5 produtos abaixo do estoque mínimo.",
    ],
    [
      { tipo: "CAIXA_DE_OUTRO_DIA", quantidade: 2 },
      "2 caixas ficaram abertos de um dia para o outro.",
    ],
  ])("concorda em número: $tipo", async (aviso, texto) => {
    await montar(comAvisos([aviso]));

    expect(await screen.findByText(texto)).toBeVisible();
  });

  it("aviso que esta versão não conhece é ignorado", async () => {
    await montar(comAvisos([{ tipo: "NOVIDADE", quantidade: 1 }]));

    expect(await screen.findByText("Nada pendente agora.")).toBeVisible();
  });
});

describe("Gráfico de dias", () => {
  const grafico = () => screen.findByRole("group", { name: /Gráfico de vendas por dia/ });

  it("🔑 as setas percorrem os dias, param nas pontas e mostram o valor", async () => {
    await montar();
    const area = await grafico();
    const leitura = () => screen.getByText(/ em \d+ vendas?$/);

    // Sem apontar, o melhor dia.
    expect(leitura()).toHaveTextContent("Melhor dia: sábado, 01/08 · R$ 4.800,00");

    act(() => {
      area.focus();
    });
    await userEvent.keyboard("{ArrowLeft}");
    expect(leitura()).toHaveTextContent(
      "hoje, segunda-feira, 10/08 · R$ 1.200,50 em 1 venda",
    );
    await userEvent.keyboard("{ArrowRight}");
    expect(leitura()).toHaveTextContent("10/08");
    await userEvent.keyboard("{ArrowLeft}");
    expect(leitura()).toHaveTextContent("09/08");
    await userEvent.keyboard("{Home}{ArrowLeft}");
    expect(leitura()).toHaveTextContent("28/07");
    await userEvent.keyboard("{End}");
    expect(leitura()).toHaveTextContent("10/08");
    await userEvent.keyboard("a");
    expect(leitura()).toHaveTextContent("10/08");

    await userEvent.tab();
    expect(leitura()).toHaveTextContent("Melhor dia");
  });

  it("o mouse mostra o dia apontado, e sair volta ao melhor", async () => {
    await montar();
    const area = await grafico();
    const faixa = area.querySelector('[data-dia="2026-08-05"]');
    if (faixa === null) throw new Error("faixa do dia não encontrada");

    fireEvent.pointerEnter(faixa);
    expect(screen.getByText(/quarta-feira, 05\/08 ·/)).toBeVisible();
    fireEvent.pointerLeave(area);
    expect(screen.getByText(/Melhor dia:/)).toBeVisible();
  });

  it("🔑 a tabela traz todos os dias, do mais novo para o mais antigo", async () => {
    await montar();
    await grafico();
    await userEvent.click(screen.getByText("Ver em números"));

    const linhas = within(screen.getByRole("table")).getAllByRole("row");
    expect(linhas).toHaveLength(15);
    expect(linhas[1]).toHaveTextContent("hoje, segunda-feira, 10/08");
    expect(linhas[14]).toHaveTextContent("terça-feira, 28/07");
  });

  it("dia só de devolução não desenha coluna para baixo; eixo grande vira 'mil'", async () => {
    await montar(() =>
      json(200, {
        ...PAINEL,
        vendas: {
          ...PAINEL.vendas,
          porDia: DIAS.map((dia, indice) => ({
            ...dia,
            total: indice === 0 ? "-5000" : "3700000",
          })),
        },
      }),
    );

    const area = await grafico();
    expect(area).toHaveTextContent("40 mil");
    expect(area.querySelector('[data-dia="2026-07-28"] > div')).toHaveStyle({
      height: "0%",
    });
  });
});

describe("Atualização do Início", () => {
  it("🔑 falha ao atualizar mantém os números e diz de quando são", async () => {
    let falhar = false;
    await montar(() =>
      falhar
        ? json(500, { erro: { codigo: "X", mensagem: "Servidor ocupado." } })
        : json(200, PAINEL),
    );
    await screen.findByRole("region", { name: "Vendido hoje" });

    falhar = true;
    await userEvent.click(screen.getByRole("button", { name: "Atualizar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não deu para atualizar: Servidor ocupado. Os números abaixo são das 14:32.",
    );
    expect(screen.getByRole("region", { name: "Vendido hoje" })).toHaveTextContent(
      "R$ 1.200,50",
    );
  });

  it("falha na primeira carga oferece tentar de novo", async () => {
    let falhar = true;
    await montar(() =>
      falhar
        ? json(500, { erro: { codigo: "X", mensagem: "Servidor ocupado." } })
        : json(200, PAINEL),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Servidor ocupado.");
    falhar = false;
    await userEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("region", { name: "Vendido hoje" })).toBeVisible();
  });

  it("🔑 voltar à janela atualiza, mas só se os números já têm mais de um minuto", async () => {
    const { urls } = await montar();
    await screen.findByRole("region", { name: "Vendido hoje" });
    const pedidos = () => urls.filter((url) => url.startsWith("/api/painel")).length;
    const agora = Date.now();
    const relogio = vi.spyOn(Date, "now");

    relogio.mockReturnValue(agora + 30_000);
    fireEvent.focus(window);
    expect(pedidos()).toBe(1);

    relogio.mockReturnValue(agora + 90_000);
    const visibilidade = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(pedidos()).toBe(1);

    visibilidade.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    // Os dois eventos chegam juntos no navegador; um pedido basta.
    fireEvent.focus(window);
    await waitFor(() => {
      expect(pedidos()).toBe(2);
    });
  });
});
