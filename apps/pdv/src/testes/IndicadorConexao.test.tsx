import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ClienteAgente, EstadoConexaoNoAgente } from "@erp/agente-contrato";

import { definirAgenteParaTeste } from "../balcao.js";
import { IndicadorConexao } from "../telas/IndicadorConexao.js";

/**
 * O indicador é lido de relance, por alguém de pé e com pressa. Duas regras
 * valem mais que qualquer detalhe visual: **não aparece quando está tudo bem**,
 * e **nunca diz que a venda parou** — porque ela não parou.
 */

function instalarPonte(estado: EstadoConexaoNoAgente | undefined): void {
  definirAgenteParaTeste(
    estado === undefined
      ? undefined
      : ({ estado: vi.fn().mockResolvedValue(estado) } as unknown as ClienteAgente),
  );
}

afterEach(() => {
  instalarPonte(undefined);
  vi.restoreAllMocks();
});

describe("IndicadorConexao", () => {
  it("🔑 não mostra nada quando está conectado", async () => {
    // Selo verde permanente vira parte do cenário em dois dias, e o dia em que
    // mudar de cor ninguém repara.
    instalarPonte({ tipo: "CONECTADO", pendentes: 0, recusadas: 0 });

    const { container } = render(<IndicadorConexao aoTentarDeNovo={vi.fn()} />);

    await waitFor(() => {
      expect(container).toBeEmptyDOMElement();
    });
  });

  it("não mostra nada no navegador, onde não há contingência", () => {
    instalarPonte(undefined);

    const { container } = render(<IndicadorConexao aoTentarDeNovo={vi.fn()} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("🔑 offline avisa que a venda continua funcionando", async () => {
    // Pintar de vermelho ensinaria o operador a parar de vender e chamar o
    // suporte — o oposto do comportamento correto.
    instalarPonte({ tipo: "OFFLINE", pendentes: 3, recusadas: 0 });

    render(<IndicadorConexao aoTentarDeNovo={vi.fn()} />);

    const aviso = await screen.findByRole("status");

    expect(aviso).toHaveTextContent("Sem conexão com o servidor");
    expect(aviso).toHaveTextContent("3 vendas aguardando envio");
    expect(aviso).toHaveTextContent("continuam sendo registradas normalmente");
  });

  it("concorda em número com uma venda só", async () => {
    instalarPonte({ tipo: "OFFLINE", pendentes: 1, recusadas: 0 });

    render(<IndicadorConexao aoTentarDeNovo={vi.fn()} />);

    expect(await screen.findByRole("status")).toHaveTextContent("1 venda aguardando");
  });

  it("offline sem nada na fila não conta vendas fantasmas", async () => {
    instalarPonte({ tipo: "OFFLINE", pendentes: 0, recusadas: 0 });

    render(<IndicadorConexao aoTentarDeNovo={vi.fn()} />);

    expect(await screen.findByRole("status")).toHaveTextContent(
      "nenhuma venda aguardando envio",
    );
  });

  it("🔑 passadas horas, chama o responsável pela loja", async () => {
    // Aqui o problema deixou de ser do caixa: alguém precisa olhar a rede antes
    // que o fechamento do dia chegue com dezenas de vendas presas.
    instalarPonte({
      tipo: "OFFLINE_CRITICO",
      pendentes: 41,
      recusadas: 0,
      desdeMs: 5 * 60 * 60 * 1000,
    });

    render(<IndicadorConexao aoTentarDeNovo={vi.fn()} />);

    const aviso = await screen.findByRole("status");

    expect(aviso).toHaveTextContent("Sem servidor há horas");
    expect(aviso).toHaveTextContent("Avise o responsável pela loja");
  });

  it("agente que quebra não derruba a tela de venda", async () => {
    const estadoConexao = vi.fn().mockRejectedValue(new Error("agente morreu"));

    definirAgenteParaTeste({ estado: estadoConexao } as unknown as ClienteAgente);

    const { container } = render(<IndicadorConexao aoTentarDeNovo={vi.fn()} />);

    await waitFor(() => {
      expect(estadoConexao).toHaveBeenCalled();
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("🔑 venda recusada aparece mesmo com a rede boa, com o motivo e a saída", async () => {
    // É o único problema que não se resolve sozinho: o dinheiro está na gaveta e
    // a venda não está no sistema. Em silêncio, só apareceria como sobra.
    const parada = {
      tipo: "CONECTADO" as const,
      pendentes: 0,
      recusadas: 1,
      motivoDaRecusa: "Produto não encontrado.",
    };
    const sincronizar = vi.fn().mockResolvedValue(undefined);
    const estado = vi
      .fn()
      .mockResolvedValueOnce(parada)
      .mockResolvedValue({ ...parada, recusadas: 0 });
    definirAgenteParaTeste({ estado, sincronizar } as unknown as ClienteAgente);
    const aoTentarDeNovo = vi.fn();

    render(<IndicadorConexao aoTentarDeNovo={aoTentarDeNovo} />);

    const aviso = await screen.findByRole("status");
    expect(aviso).toHaveTextContent("1 venda sem conexão não entrou no sistema");
    expect(aviso).toHaveTextContent("Motivo: Produto não encontrado.");

    await userEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));

    // O leitor de código não pode ficar bipando num botão.
    expect(aoTentarDeNovo).toHaveBeenCalledTimes(1);
    expect(sincronizar).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
  });

  it("tentar de novo com o Agente fora não derruba a tela, e o aviso continua", async () => {
    definirAgenteParaTeste({
      estado: vi.fn().mockResolvedValue({
        tipo: "CONECTADO",
        pendentes: 0,
        recusadas: 2,
      }),
      sincronizar: vi.fn().mockRejectedValue(new Error("sem agente")),
    } as unknown as ClienteAgente);

    render(<IndicadorConexao aoTentarDeNovo={vi.fn()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }));

    expect(screen.getByRole("status")).toHaveTextContent(
      "2 vendas sem conexão não entraram no sistema",
    );
  });
});
