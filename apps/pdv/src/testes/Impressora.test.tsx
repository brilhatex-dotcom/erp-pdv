import type { ImpressoraNoAgente } from "@erp/agente-contrato";
import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { definirAgenteParaTeste } from "../balcao.js";
import {
  type AgenteFalso,
  instalarAgente,
  montar,
  OPERADOR,
  type OpcoesServidor,
  pularOrientacao,
  recusa,
  type ServidorFalso,
  SUPERVISORA,
} from "./servidorFalso.js";

/**
 * A impressora do caixa, escolhida pela tela em vez de no arquivo.
 *
 * O que importa: testar não guarda, a gaveta não abre sem o servidor saber quem
 * mandou, e toda situação sem saída diz o que fazer.
 */

beforeEach(() => {
  globalThis.localStorage.clear();
  pularOrientacao();
  definirAgenteParaTeste(undefined);
});

afterEach(() => {
  definirAgenteParaTeste(undefined);
  vi.restoreAllMocks();
});

const COM_USB: ImpressoraNoAgente = {
  impressora: { tipo: "NENHUMA" },
  semAcentos: false,
  instaladas: [
    { nome: "TÉRMICA DO BALCÃO", desconectada: false },
    { nome: "EPSON TM-T20", desconectada: true },
  ],
};

interface Janela {
  readonly servidor: ServidorFalso;
  readonly usuario: UserEvent;
  readonly agente: AgenteFalso;
  readonly janela: HTMLElement;
}

async function abrir(
  situacao: ImpressoraNoAgente = COM_USB,
  opcoes: OpcoesServidor = {},
): Promise<Janela> {
  const agente = instalarAgente({ impressora: vi.fn().mockResolvedValue(situacao) });
  const { servidor, usuario } = montar({ operador: SUPERVISORA, ...opcoes });
  await usuario.click(await screen.findByRole("button", { name: /Caixa: sangria/ }));
  await usuario.keyboard("8");
  const janela = await screen.findByRole("dialog", { name: "Impressora deste caixa" });
  await waitFor(() => {
    expect(within(janela).queryByText(/Carregando/)).not.toBeInTheDocument();
  });

  return { servidor, usuario, agente, janela };
}

const naJanela = (janela: HTMLElement, botao: string): HTMLElement =>
  within(janela).getByRole("button", { name: botao });

describe("escolher a impressora", () => {
  it("🔑 USB: testa, confere o papel e salva — sem mexer em arquivo", async () => {
    const { servidor, usuario, agente, janela } = await abrir();

    await usuario.click(within(janela).getByRole("radio", { name: /cabo USB/ }));
    await usuario.selectOptions(within(janela).getByLabelText("Largura do papel"), "58");
    await usuario.click(naJanela(janela, "Imprimir teste"));

    expect(await within(janela).findByRole("status")).toHaveTextContent("Falta salvar");
    const escolha = {
      impressora: { tipo: "WINDOWS", nome: "TÉRMICA DO BALCÃO" },
      larguraPapel: 58,
      semAcentos: false,
    };
    expect(agente.testarImpressora).toHaveBeenCalledWith(escolha, "PAPEL");
    // Testar o papel não guarda nem anota nada.
    expect(agente.escolherImpressora).not.toHaveBeenCalled();
    expect(servidor.chamadasA("POST /api/caixa/impressora")).toHaveLength(0);

    await usuario.click(naJanela(janela, "Salvar"));

    expect(await within(janela).findByText(/próximo comprovante/)).toBeVisible();
    expect(agente.escolherImpressora).toHaveBeenCalledWith(escolha);
    expect(servidor.chamadasA("POST /api/caixa/impressora")[0]?.corpo).toMatchObject({
      ajuste: "ESCOLHA",
      impressora: "TÉRMICA DO BALCÃO, no Windows",
    });
  });

  it("🔑 rede: só com o teclado, e o endereço errado é apontado antes", async () => {
    const { usuario, agente, janela } = await abrir({ ...COM_USB, instaladas: [] });

    // O foco entra na opção marcada; a seta sobe para "Na rede da loja".
    await usuario.keyboard("{ArrowUp}");
    const endereco = await within(janela).findByLabelText("Endereço da impressora");
    await usuario.type(endereco, "http://impressora/{Enter}");
    expect(within(janela).getByRole("alert")).toHaveTextContent("como 192.168.0.50");

    await usuario.clear(endereco);
    await usuario.type(endereco, "192.168.0.50");
    const porta = within(janela).getByLabelText("Porta");
    await usuario.clear(porta);
    await usuario.type(porta, "0{Enter}");
    expect(within(janela).getByRole("alert")).toHaveTextContent("use 9100");
    expect(agente.escolherImpressora).not.toHaveBeenCalled();

    await usuario.clear(porta);
    await usuario.type(porta, "9100{Enter}");
    await within(janela).findByText(/próximo comprovante/);
    expect(agente.escolherImpressora).toHaveBeenCalledWith({
      impressora: { tipo: "REDE", host: "192.168.0.50", porta: 9100 },
      larguraPapel: 80,
      semAcentos: false,
    });
  });

  it("abre com o que já estava guardado", async () => {
    const { usuario, agente, janela } = await abrir({
      impressora: { tipo: "REDE", host: "10.0.0.9", porta: 9101 },
      larguraPapel: 58,
      semAcentos: true,
      instaladas: [],
    });

    expect(within(janela).getByLabelText("Endereço da impressora")).toHaveValue(
      "10.0.0.9",
    );
    expect(within(janela).getByLabelText("Porta")).toHaveValue("9101");
    expect(within(janela).getByLabelText("Largura do papel")).toHaveValue("58");
    const acentos = within(janela).getByRole("checkbox", { name: /sem acentos/ });
    expect(acentos).toBeChecked();

    await usuario.click(acentos);
    await usuario.click(within(janela).getByRole("radio", { name: /Sem impressora/ }));
    // Sem impressora não há papel nem gaveta para testar.
    expect(
      within(janela).queryByRole("button", { name: "Imprimir teste" }),
    ).not.toBeInTheDocument();
    await usuario.click(naJanela(janela, "Salvar"));

    await within(janela).findByText(/próximo comprovante/);
    expect(agente.escolherImpressora).toHaveBeenCalledWith({
      impressora: { tipo: "NENHUMA" },
      larguraPapel: 58,
      semAcentos: false,
    });
  });

  it("🔑 o botão perdeu o foco ao trabalhar, e o Esc ainda fecha", async () => {
    const { usuario, janela } = await abrir();
    await usuario.click(naJanela(janela, "Salvar"));
    await within(janela).findByText(/próximo comprovante/);

    // O navegador tira o foco do botão desabilitado; o jsdom, não.
    (document.activeElement as HTMLElement).blur();
    await usuario.keyboard("a");
    expect(janela).toBeVisible();
    await usuario.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("a que o Windows não acha mais continua na lista, e diz isso", async () => {
    const { usuario, janela } = await abrir({
      ...COM_USB,
      impressora: { tipo: "WINDOWS", nome: "BEMATECH" },
    });
    const lista = within(janela).getByLabelText("Qual delas");

    expect(lista).toHaveValue("BEMATECH");
    expect(
      within(lista)
        .getAllByRole("option")
        .map((opcao) => opcao.textContent),
    ).toEqual([
      "BEMATECH (não encontrada)",
      "TÉRMICA DO BALCÃO",
      "EPSON TM-T20 (desligada ou sem cabo)",
    ]);

    await usuario.selectOptions(lista, "EPSON TM-T20");
    expect(within(janela).queryByText(/não encontrada/)).not.toBeInTheDocument();
  });

  it("a apontada à mão continua valendo até salvar outra", async () => {
    const { usuario, agente, janela } = await abrir({
      ...COM_USB,
      impressora: { tipo: "ARQUIVO", caminho: "\\\\localhost\\TERMICA" },
    });

    expect(within(janela).getByText(/apontada à mão/)).toHaveTextContent(
      "\\\\localhost\\TERMICA",
    );
    await usuario.click(naJanela(janela, "Salvar"));

    expect(within(janela).getByRole("alert")).toHaveTextContent("Escolha como");
    expect(agente.escolherImpressora).not.toHaveBeenCalled();
  });

  it("nenhuma instalada: diz o que fazer, e procura de novo", async () => {
    const { usuario, agente, janela } = await abrir({ ...COM_USB, instaladas: [] });
    await usuario.click(within(janela).getByRole("radio", { name: /cabo USB/ }));
    expect(within(janela).getByText(/Nenhuma impressora de cupom/)).toBeVisible();
    await usuario.click(naJanela(janela, "Salvar"));
    expect(within(janela).getByRole("alert")).toHaveTextContent(
      "Nenhuma impressora escolhida",
    );

    agente.impressora.mockResolvedValue(COM_USB);
    await usuario.click(naJanela(janela, "Procurar de novo"));
    await usuario.click(await within(janela).findByRole("radio", { name: /cabo USB/ }));

    expect(within(janela).getByLabelText("Qual delas")).toHaveValue("TÉRMICA DO BALCÃO");
  });
});

describe("a gaveta", () => {
  it("🔑 o servidor anota antes de ela abrir", async () => {
    const { servidor, usuario, agente, janela } = await abrir();
    await usuario.click(within(janela).getByRole("radio", { name: /cabo USB/ }));

    await usuario.click(naJanela(janela, "Abrir a gaveta"));

    expect(await within(janela).findByRole("status")).toHaveTextContent("não abriu?");
    expect(servidor.chamadasA("POST /api/caixa/impressora")[0]?.corpo).toMatchObject({
      ajuste: "TESTE_DA_GAVETA",
    });
    expect(agente.testarImpressora).toHaveBeenCalledWith(expect.anything(), "GAVETA");
  });

  it("🔑 o servidor recusou: a gaveta não abre", async () => {
    const { servidor, usuario, agente, janela } = await abrir();
    await usuario.click(within(janela).getByRole("radio", { name: /cabo USB/ }));
    servidor.responder("POST /api/caixa/impressora", () =>
      recusa(403, "PERMISSAO_NEGADA", "Você não tem permissão para esta operação."),
    );

    await usuario.click(naJanela(janela, "Abrir a gaveta"));

    expect(await within(janela).findByRole("alert")).toHaveTextContent(
      "Você não tem permissão",
    );
    expect(agente.testarImpressora).not.toHaveBeenCalled();
  });
});

describe("quando algo falta", () => {
  it("🔑 a impressora não respondeu: a mensagem diz o que conferir", async () => {
    const { usuario, agente, janela } = await abrir();
    agente.testarImpressora.mockResolvedValueOnce({
      tipo: "NAO_IMPRESSO",
      mensagem: "A impressora não respondeu. Confira se ela está ligada.",
    });
    await usuario.click(within(janela).getByRole("radio", { name: /cabo USB/ }));
    await usuario.click(naJanela(janela, "Imprimir teste"));
    expect(await within(janela).findByRole("alert")).toHaveTextContent("está ligada");

    agente.testarImpressora.mockRejectedValueOnce(new Error("sem resposta"));
    await usuario.click(naJanela(janela, "Imprimir teste"));
    expect(await within(janela).findByText(/programa do caixa/)).toBeVisible();
  });

  it("🔑 o programa do caixa antigo pede para ser atualizado", async () => {
    const { usuario, agente, janela } = await abrir();
    await usuario.click(within(janela).getByRole("radio", { name: /cabo USB/ }));
    agente.impressora.mockResolvedValue(undefined);
    await usuario.click(naJanela(janela, "Procurar de novo"));

    expect(await within(janela).findByText(/versão anterior/)).toBeVisible();

    agente.impressora.mockRejectedValue(new Error("caiu"));
    await usuario.click(naJanela(janela, "Procurar de novo"));
    expect(await within(janela).findByText(/Tente de novo/)).toBeVisible();
  });

  it("sem o programa do caixa, explica por onde o comprovante sai", async () => {
    const { usuario } = montar({ operador: SUPERVISORA });
    await usuario.click(await screen.findByRole("button", { name: /Caixa: sangria/ }));
    await usuario.keyboard("8");

    expect(await screen.findByText(/impressão do navegador/)).toBeVisible();
    await usuario.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("quem pode", () => {
  it("🔑 o operador vê quem chamar, e o Agente nem é consultado", async () => {
    const agente = instalarAgente();
    const { usuario } = montar({ operador: OPERADOR });
    await usuario.click(await screen.findByRole("button", { name: /Caixa: sangria/ }));
    await usuario.keyboard("8");

    expect(await screen.findByText(/supervisor ou o gerente/)).toBeVisible();
    expect(agente.impressora).not.toHaveBeenCalled();
  });

  it("🔑 quem instala ajusta antes de abrir o caixa", async () => {
    instalarAgente({ impressora: vi.fn().mockResolvedValue(COM_USB) });
    const { usuario } = montar({ operador: SUPERVISORA, caixaAberto: false });

    await usuario.click(await screen.findByRole("button", { name: "Impressora" }));
    await screen.findByRole("radio", { name: /cabo USB/ });
    await usuario.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("na abertura, o operador não vê o botão", async () => {
    montar({ operador: OPERADOR, caixaAberto: false });

    await screen.findByRole("heading", { name: "Abrir o caixa" });
    expect(screen.queryByRole("button", { name: "Impressora" })).not.toBeInTheDocument();
  });
});
