import { ClienteApi, ProvedorSessao, Sessao } from "@erp/cliente-api";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "../App.js";

/** Contar em pé, com o celular; conferir sentado, com o que sumiu (ADR-0038). */

const CONTAGENS = "/api/estoque/contagens";
const ESTOQUISTA = {
  id: "018f3a2b-7c1d-7e4f-8a9b-1c2d3e4f0001",
  nome: "Bruno",
  matricula: "2",
  papel: "ESTOQUISTA",
  permissoes: ["estoque:inventario"],
};
const GERENTE = {
  ...ESTOQUISTA,
  nome: "Ana",
  papel: "GERENTE",
  permissoes: ["estoque:inventario", "estoque:confirmar_inventario", "produto:ver_custo"],
};

const ABERTA = {
  id: "c1",
  nome: "Loja inteira",
  situacao: "ABERTA",
  abertaEm: "2026-12-25T13:00:00.000Z",
  abertaPor: "Bruno",
};
const ENCERRADA = {
  encerradaEm: "2026-12-26T13:00:00.000Z",
  encerradaPor: "Ana",
};
const REFRIGERANTE = {
  id: "p1",
  sku: "REF001",
  descricao: "Refrigerante",
  unidade: "UN",
  embalagens: [{ unidade: "FD", fator: "12" }],
};
const SABAO = {
  id: "p2",
  sku: "SAB001",
  descricao: "Sabão",
  unidade: "UN",
  embalagens: [],
};
const LANCADO = {
  id: "l1",
  descricao: "Refrigerante",
  quantidade: "18000",
  unidade: "UN",
  contadoEm: "2026-12-25T13:05:00.000Z",
  quem: "Bruno",
  meu: true,
};

const json = (status: number, corpo: unknown): Response =>
  new Response(status === 204 ? null : JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });
const recusa =
  (codigo: string, mensagem: string, status = 409) =>
  (): Response =>
    json(status, { erro: { codigo, mensagem } });
const feito = (): Response => json(204, undefined);

interface Pedido {
  readonly rota: string;
  readonly corpo: Record<string, unknown> | undefined;
}

let contagem: Record<string, unknown>;
let conferencia: Record<string, unknown>;
let respostas: Record<string, () => Response>;
let pedidos: Pedido[];
const usuario = userEvent.setup();

beforeEach(() => {
  contagem = {
    ...ABERTA,
    produtosContados: 0,
    aRecontar: [],
    ultimos: [],
  };
  conferencia = {
    ...ABERTA,
    versao: 3,
    conferidos: 2,
    comDiferenca: 1,
    valores: { falta: "-1000", sobra: "0", semCusto: 0 },
    diferencas: [
      {
        ...REFRIGERANTE,
        produtoId: "p1",
        contado: "18000",
        esperado: "20000",
        diferenca: "-2000",
        valor: "-1000",
      },
    ],
    duvidas: [],
    aRecontar: [],
    naoContados: { total: 0, itens: [] },
    caixasSemSinal: [],
  };
  pedidos = [];
  respostas = {
    [`GET ${CONTAGENS}`]: () => json(200, { itens: [ABERTA] }),
    "GET /api/categorias": () => json(200, { itens: [{ id: "k1", nome: "Bebidas" }] }),
    [`GET ${CONTAGENS}/c1`]: () => json(200, contagem),
    [`GET ${CONTAGENS}/c1/conferencia`]: () => json(200, conferencia),
    [`GET ${CONTAGENS}/c1/produtos`]: () =>
      json(200, { itens: [REFRIGERANTE], exato: true }),
    [`POST ${CONTAGENS}/c1/lancamentos`]: () => json(201, { id: "l1" }),
  };
});

async function abrir(quem: typeof ESTOQUISTA = ESTOQUISTA): Promise<void> {
  const buscar = vi.fn((url: string, init?: RequestInit) => {
    const rota = `${init?.method ?? "GET"} ${url.split("?")[0] ?? url}`;
    pedidos.push({
      rota,
      corpo:
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined,
    });
    if (rota === "GET /api/acesso/eu") return Promise.resolve(json(200, quem));

    return Promise.resolve((respostas[rota] ?? recusa("X", "Sumiu.", 404))());
  });

  render(
    <ProvedorSessao
      contexto="RETAGUARDA"
      cliente={new ClienteApi(new Sessao(), "", buscar as unknown as typeof fetch)}
    >
      <App />
    </ProvedorSessao>,
  );
  await clicar("Contagem");
}

const clicar = async (name: string): Promise<void> =>
  usuario.click(await screen.findByRole("button", { name }));

async function contar(quem?: typeof ESTOQUISTA): Promise<HTMLElement> {
  await abrir(quem);
  await clicar("Continuar a contar: Loja inteira");
  return screen.findByLabelText("Código ou nome do produto");
}

async function conferir(): Promise<void> {
  await abrir(GERENTE);
  await clicar("Conferir: Loja inteira");
  await screen.findByRole("heading", { name: "Conferir: Loja inteira" });
}

const enviados = (rota: string): Pedido[] =>
  pedidos.filter((pedido) => pedido.rota === `POST ${CONTAGENS}${rota}`);

describe("contar", () => {
  it("🔑 código, quantidade e Enter, sem tirar a mão do teclado", async () => {
    await contar();
    await waitFor(() => {
      expect(screen.getByLabelText("Código ou nome do produto")).toHaveFocus();
    });

    await usuario.keyboard("7891000315507{Enter}");
    await waitFor(() => {
      expect(screen.getByLabelText("Quantos você contou")).toHaveFocus();
    });
    await usuario.keyboard("18{Enter}");

    expect(
      await screen.findByText("Registrado: 18 un de Refrigerante."),
    ).toBeInTheDocument();
    expect(enviados("/c1/lancamentos")[0]?.corpo).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      produtoId: "p1",
      quantidade: "18000",
      unidade: "UN",
    });
    // Pronto para o próximo.
    const campo = screen.getByLabelText("Código ou nome do produto");
    await waitFor(() => {
      expect(campo).toHaveFocus();
    });
    expect(campo).toHaveValue("");
  });

  it("quem conta não vê esperado, nem como conferir ou cancelar a começada", async () => {
    contagem = { ...contagem, produtosContados: 1, ultimos: [LANCADO] };
    await contar();

    expect(screen.getByText(/1 produto contado\./)).toBeInTheDocument();
    expect(screen.queryByText(/esperado|saldo/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Conferir" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Cancelar contagem" }),
    ).not.toBeInTheDocument();
  });

  it("o código do fardo já escolhe contar em fardos", async () => {
    respostas[`GET ${CONTAGENS}/c1/produtos`] = () =>
      json(200, { itens: [REFRIGERANTE], exato: true, unidade: "FD" });
    await usuario.type(await contar(), "789{Enter}");

    expect(await screen.findByLabelText("Contado em")).toHaveValue("FD");
    await usuario.type(screen.getByLabelText("Quantos você contou"), "2{Enter}");

    await screen.findByText("Registrado: 2 fd de Refrigerante.");
    expect(enviados("/c1/lancamentos")[0]?.corpo).toMatchObject({ unidade: "FD" });
  });

  it("pelo nome, escolhe na lista; e avisa quando já contaram aquele", async () => {
    respostas[`GET ${CONTAGENS}/c1/produtos`] = () =>
      json(200, { itens: [REFRIGERANTE, { ...SABAO, jaContado: "5000" }], exato: false });
    await usuario.type(await contar(), "sab{Enter}");
    await clicar("Sabão · SAB001");

    expect(screen.getByText(/Já contaram 5 un/)).toBeInTheDocument();
    // Sem embalagem não há o que escolher.
    expect(screen.queryByLabelText("Contado em")).not.toBeInTheDocument();

    await usuario.keyboard("{Escape}");
    expect(await screen.findByLabelText("Código ou nome do produto")).toHaveValue("");
  });

  it("não acha, ou o servidor não responde: diz o que houve e continua ali", async () => {
    respostas[`GET ${CONTAGENS}/c1/produtos`] = () =>
      json(200, { itens: [], exato: false });
    const campo = await contar();
    await usuario.type(campo, "{Enter}");
    expect(pedidos.some(({ rota }) => rota.endsWith("/c1/produtos"))).toBe(false);

    await usuario.type(campo, "xyz{Enter}");
    expect(
      await screen.findByText("Nenhum produto com esse código ou nome."),
    ).toBeInTheDocument();

    respostas[`GET ${CONTAGENS}/c1/produtos`] = recusa("X", "Servidor ocupado.", 500);
    await clicar("Procurar");
    expect(await screen.findByText("Servidor ocupado.")).toBeInTheDocument();
  });

  it("recusa o código de barras no lugar da quantidade, e o que não é número", async () => {
    await usuario.type(await contar(), "1{Enter}");
    const quantidade = await screen.findByLabelText("Quantos você contou");

    await usuario.type(quantidade, "7891000315507{Enter}");
    expect(await screen.findByText(/parece um código de barras/)).toBeInTheDocument();
    await usuario.clear(quantidade);
    await usuario.type(quantidade, "dez{Enter}");
    expect(await screen.findByText(/Digite quantos você contou/)).toBeInTheDocument();

    expect(enviados("/c1/lancamentos")).toEqual([]);
  });

  it("🔑 o envio que falhou é repetido com o mesmo identificador", async () => {
    respostas[`POST ${CONTAGENS}/c1/lancamentos`] = recusa("X", "Sem conexão.", 500);
    await usuario.type(await contar(), "1{Enter}");
    await usuario.type(await screen.findByLabelText("Quantos você contou"), "0{Enter}");
    expect(await screen.findByText("Sem conexão.")).toBeInTheDocument();

    respostas[`POST ${CONTAGENS}/c1/lancamentos`] = () => json(201, { id: "l1" });
    await clicar("Registrar");
    await screen.findByText("Registrado: 0 un de Refrigerante.");

    const [primeiro, segundo] = enviados("/c1/lancamentos");
    expect(segundo?.corpo).toEqual(primeiro?.corpo);
  });

  it("se o anterior já tinha chegado, mostra a lista em vez de insistir", async () => {
    respostas[`POST ${CONTAGENS}/c1/lancamentos`] = () => {
      contagem = { ...contagem, ultimos: [LANCADO] };
      return recusa("LANCAMENTO_JA_REGISTRADO", "Já tinha sido registrada.")();
    };
    await usuario.type(await contar(), "1{Enter}");
    await usuario.type(await screen.findByLabelText("Quantos você contou"), "9{Enter}");

    expect(await screen.findByText("Já tinha sido registrada.")).toBeInTheDocument();
    expect(await screen.findByText("Refrigerante", { exact: false })).toBeInTheDocument();
    expect(await screen.findByLabelText("Código ou nome do produto")).toBeInTheDocument();
  });

  it("passando do papel, vale a hora do papel, e ela fica para os próximos", async () => {
    await usuario.type(await contar(), "1{Enter}");
    await usuario.click(await screen.findByLabelText("Estou passando do papel"));
    await usuario.type(screen.getByLabelText("Quantos você contou"), "5{Enter}");
    expect(await screen.findByText(/Diga a data e a hora/)).toBeInTheDocument();

    await usuario.type(
      screen.getByLabelText("Contado em que data e hora"),
      "2026-12-25T10:00",
    );
    await clicar("Registrar");
    await screen.findByText("Registrado: 5 un de Refrigerante.");

    expect(enviados("/c1/lancamentos")[0]?.corpo?.["contadoEm"]).toBe(
      new Date("2026-12-25T10:00").toISOString(),
    );
    await usuario.type(screen.getByLabelText("Código ou nome do produto"), "1{Enter}");
    expect(await screen.findByLabelText("Estou passando do papel")).toBeChecked();
    await clicar("Outro produto");
  });

  it("desfaz o próprio lançamento, e mostra o que recontar", async () => {
    contagem = {
      ...contagem,
      produtosContados: 2,
      aRecontar: ["Sabão"],
      ultimos: [LANCADO, { ...LANCADO, id: "l2", descricao: "Pão", meu: false }],
    };
    respostas[`POST ${CONTAGENS}/c1/lancamentos/l1/anulacao`] = () => {
      contagem = { ...contagem, ultimos: [] };
      return feito();
    };
    await contar();
    expect(screen.getByText("Contar de novo:").parentElement).toHaveTextContent("Sabão");
    expect(
      screen.queryByRole("button", { name: "Desfazer Pão" }),
    ).not.toBeInTheDocument();

    await clicar("Desfazer Refrigerante");

    expect(
      await screen.findByText("Desfeito: 18 un de Refrigerante."),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText("Últimos lançamentos")).not.toBeInTheDocument();
    });
  });

  it("não deu para desfazer: diz por quê", async () => {
    contagem = { ...contagem, ultimos: [LANCADO] };
    respostas[`POST ${CONTAGENS}/c1/lancamentos/l1/anulacao`] = recusa(
      "X",
      "Já encerrada.",
    );
    await contar();
    await clicar("Desfazer Refrigerante");
    expect(await screen.findByText("Já encerrada.")).toBeInTheDocument();
  });

  it("encerrada por outra pessoa, só mostra", async () => {
    contagem = { ...contagem, situacao: "CONFIRMADA", ultimos: [LANCADO] };
    await abrir();
    await clicar("Continuar a contar: Loja inteira");

    expect(
      await screen.findByText("Esta contagem já foi encerrada."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Desfazer/ })).not.toBeInTheDocument();
    await clicar("Voltar");
    expect(await screen.findByText("Começar contagem")).toBeInTheDocument();
  });

  it("cancelar pergunta antes, e volta para a lista", async () => {
    respostas[`POST ${CONTAGENS}/c1/cancelamento`] = recusa("X", "Alguém já contou.");
    await contar();

    await clicar("Cancelar contagem");
    const pergunta = screen.getByRole("alertdialog");
    expect(within(pergunta).getByRole("button", { name: "Voltar" })).toHaveFocus();
    await usuario.click(within(pergunta).getByRole("button", { name: "Voltar" }));

    await clicar("Cancelar contagem");
    await clicar("Cancelar contagem");
    expect(await screen.findByText("Alguém já contou.")).toBeInTheDocument();

    respostas[`POST ${CONTAGENS}/c1/cancelamento`] = feito;
    await clicar("Cancelar contagem");
    await clicar("Cancelar contagem");
    expect(await screen.findByText("Começar contagem")).toBeInTheDocument();
  });
});

it("no celular o menu abre, e se recolhe ao escolher", async () => {
  await abrir();
  const menu = screen.getByRole("button", { name: "Menu" });
  expect(menu).toHaveAttribute("aria-expanded", "false");
  await usuario.click(menu);
  expect(menu).toHaveAttribute("aria-expanded", "true");
  await clicar("Contagem");
  expect(menu).toHaveAttribute("aria-expanded", "false");
});

describe("a lista", () => {
  it("começa a de uma categoria, ou diz que já há uma aberta", async () => {
    respostas[`GET ${CONTAGENS}`] = () => json(200, { itens: [] });
    respostas[`POST ${CONTAGENS}`] = recusa("CONTAGEM_JA_ABERTA", "Continue nela.");
    await abrir();
    expect(await screen.findByText("Nenhuma contagem ainda.")).toBeInTheDocument();

    await clicar("Começar contagem");
    expect(await screen.findByText("Continue nela.")).toBeInTheDocument();
    expect(enviados("")[0]?.corpo).toEqual({});

    respostas[`POST ${CONTAGENS}`] = () => json(201, { id: "c1" });
    await usuario.selectOptions(screen.getByLabelText("O que contar"), "Bebidas");
    await clicar("Começar contagem");

    expect(await screen.findByText("Contando: Loja inteira")).toBeInTheDocument();
    expect(enviados("")[1]?.corpo).toEqual({ categoriaId: "k1" });
  });

  it("mostra as encerradas, e o resultado só a quem confere", async () => {
    respostas[`GET ${CONTAGENS}`] = () =>
      json(200, {
        itens: [
          { ...ABERTA, ...ENCERRADA, situacao: "CONFIRMADA" },
          {
            ...ABERTA,
            id: "c0",
            encerradaEm: ENCERRADA.encerradaEm,
            situacao: "CANCELADA",
          },
        ],
      });
    await abrir();

    expect(await screen.findByText(/Confirmada por Ana em/)).toBeInTheDocument();
    expect(screen.getByText(/Cancelada por — em/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /resultado/ })).not.toBeInTheDocument();
  });

  it("falhou ao carregar: tenta de novo", async () => {
    const certo = respostas[`GET ${CONTAGENS}`] as () => Response;
    respostas[`GET ${CONTAGENS}`] = recusa("X", "Fora do ar.", 500);
    await abrir();
    expect(await screen.findByText("Fora do ar.")).toBeInTheDocument();

    respostas[`GET ${CONTAGENS}`] = certo;
    await clicar("Tentar de novo");
    expect(await screen.findByText(/Aberta por Bruno em/)).toBeInTheDocument();
  });
});

describe("conferir", () => {
  it("🔑 mostra o que falta e quanto vale, confirma e abre o resultado", async () => {
    respostas[`POST ${CONTAGENS}/c1/confirmacao`] = () =>
      json(200, { conferidos: 2, corrigidos: 1 });
    respostas[`GET ${CONTAGENS}/c1/resultado`] = () =>
      json(200, { ...conferencia, ...ENCERRADA, situacao: "CONFIRMADA" });
    await conferir();

    const linha = screen.getByRole("row", { name: /Refrigerante/ });
    expect(linha).toHaveTextContent(/18 un.*20 un.*falta 2-R\$ 10,00/);
    expect(screen.getByText("Falta, a preço de custo").nextSibling).toHaveTextContent(
      "-R$ 10,00",
    );

    await clicar("Confirmar contagem");
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "1 produto vai ter a quantidade corrigida",
    );
    await clicar("Corrigir o estoque");

    expect(await screen.findByText("Resultado: Loja inteira")).toBeInTheDocument();
    expect(enviados("/c1/confirmacao")[0]?.corpo).toEqual({ versao: 3 });
    expect(
      screen.queryByRole("button", { name: /Contar de novo/ }),
    ).not.toBeInTheDocument();
    await clicar("Voltar");
    expect(await screen.findByText("Começar contagem")).toBeInTheDocument();
  });

  it("alguém contou mais enquanto isso: avisa e mostra o novo", async () => {
    respostas[`POST ${CONTAGENS}/c1/confirmacao`] = () => {
      conferencia = { ...conferencia, versao: 4, comDiferenca: 0, diferencas: [] };
      return recusa("CONTAGEM_MUDOU", "Alguém contou mais. Confira de novo.")();
    };
    await conferir();
    await clicar("Confirmar contagem");
    await usuario.click(screen.getByRole("button", { name: "Corrigir o estoque" }));
    expect(await screen.findByText(/Alguém contou mais/)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });

    await clicar("Confirmar contagem");
    const pergunta = screen.getByRole("alertdialog");
    expect(pergunta).toHaveTextContent("Nada vai mudar");
    await usuario.click(within(pergunta).getByRole("button", { name: "Voltar" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("com dúvida não confirma: diz por que, e manda contar de novo", async () => {
    conferencia = {
      ...conferencia,
      duvidas: [{ ...SABAO, produtoId: "p2", contado: "5000", motivo: "COMPRA_NO_DIA" }],
    };
    respostas[`POST ${CONTAGENS}/c1/recontagens`] = () => {
      conferencia = { ...conferencia, duvidas: [], aRecontar: ["Sabão"] };
      return feito();
    };
    await conferir();
    expect(screen.getByRole("button", { name: "Confirmar contagem" })).toBeDisabled();
    expect(screen.getByText(/a nota de compra do mesmo dia/)).toBeInTheDocument();

    await clicar("Contar de novo Sabão");

    expect(await screen.findByText("Esperando nova contagem:")).toBeInTheDocument();
    expect(enviados("/c1/recontagens")[0]?.corpo).toEqual({ produtoId: "p2" });
    expect(screen.getByRole("button", { name: "Confirmar contagem" })).toBeEnabled();
  });

  it("zera só o que foi marcado", async () => {
    conferencia = {
      ...conferencia,
      naoContados: {
        total: 250,
        itens: [
          { ...SABAO, produtoId: "p2", saldo: "6000" },
          { ...SABAO, produtoId: "p3", descricao: "Vela", saldo: "1000" },
        ],
      },
    };
    respostas[`POST ${CONTAGENS}/c1/ausentes`] = () => {
      conferencia = { ...conferencia, versao: 4, naoContados: { total: 1, itens: [] } };
      return feito();
    };
    await conferir();
    await usuario.click(screen.getByText("250 produtos com estoque não foram contados"));
    expect(screen.getByText(/Aqui estão os 2 maiores/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zerar marcados" })).toBeDisabled();

    await usuario.click(screen.getByLabelText(/Sabão/));
    await usuario.click(screen.getByLabelText(/Vela/));
    await usuario.click(screen.getByLabelText(/Vela/));
    await clicar("Zerar 1 produto");

    expect(
      await screen.findByText("1 produto com estoque não foi contado"),
    ).toBeInTheDocument();
    expect(enviados("/c1/ausentes")[0]?.corpo).toEqual({ produtoIds: ["p2"] });
  });

  it("avisa do caixa calado, do que está sem custo e da contagem vazia", async () => {
    conferencia = {
      ...conferencia,
      conferidos: 0,
      valores: { falta: "0", sobra: "0", semCusto: 2 },
      diferencas: [
        {
          ...SABAO,
          produtoId: "p2",
          contado: "7000",
          esperado: "6000",
          diferenca: "1000",
        },
      ],
      caixasSemSinal: [
        { nome: "Caixa 2", vistaEm: new Date(Date.now() - 20 * 60_000).toISOString() },
        { nome: "Caixa 3" },
      ],
    };
    await conferir();

    expect(screen.getByText(/Caixa 2 está sem falar/).parentElement).toHaveTextContent(
      "há 20 minutos",
    );
    expect(screen.getByText(/Caixa 3 está sem falar/)).toBeInTheDocument();
    expect(screen.getByText(/2 produtos com diferença e sem custo/)).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /Sabão/ })).toHaveTextContent("sobra 1");
    expect(screen.getByText("Ainda não há nada contado.")).toBeInTheDocument();

    await clicar("Atualizar");
    await clicar("Contar");
    expect(await screen.findByText("Contando: Loja inteira")).toBeInTheDocument();
    await clicar("Conferir");
    await clicar("Voltar");
    expect(await screen.findByText("Começar contagem")).toBeInTheDocument();
  });

  it("mistura com e sem custo, e abre o resultado pela lista", async () => {
    respostas[`GET ${CONTAGENS}`] = () =>
      json(200, { itens: [{ ...ABERTA, ...ENCERRADA, situacao: "CONFIRMADA" }] });
    const pronto = (): Response =>
      json(200, {
        ...conferencia,
        diferencas: [
          ...(conferencia["diferencas"] as object[]),
          { ...SABAO, produtoId: "p2", contado: "0", esperado: "0", diferenca: "-1000" },
        ],
      });
    respostas[`GET ${CONTAGENS}/c1/resultado`] = recusa("X", "Fora do ar.", 500);
    await abrir(GERENTE);
    await usuario.click(await screen.findByRole("button", { name: /Ver resultado/ }));
    await screen.findByText("Fora do ar.");
    respostas[`GET ${CONTAGENS}/c1/resultado`] = pronto;
    await clicar("Tentar de novo");

    expect(await screen.findByRole("row", { name: /Sabão/ })).toHaveTextContent(
      "sem custo",
    );
  });

  it("falhou ao carregar a contagem ou a conferência: tenta de novo", async () => {
    for (const parte of ["", "/conferencia"]) {
      respostas[`GET ${CONTAGENS}/c1${parte}`] = recusa("X", `Caiu${parte}.`, 500);
    }
    await abrir(GERENTE);
    await clicar("Continuar a contar: Loja inteira");
    await screen.findByText("Caiu.");
    respostas[`GET ${CONTAGENS}/c1`] = () => json(200, contagem);
    await clicar("Tentar de novo");
    await clicar("Conferir");
    await screen.findByText("Caiu/conferencia.");
    respostas[`GET ${CONTAGENS}/c1/conferencia`] = () => json(200, conferencia);
    await clicar("Tentar de novo");
    expect(await screen.findByText("Conferir: Loja inteira")).toBeInTheDocument();
  });
});
