import { ClienteApi, ProvedorSessao, Sessao } from "@erp/cliente-api";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NotaFiscal } from "../telas/NotaFiscal.js";
import { Produtos } from "../telas/Produtos.js";

/**
 * A nota fiscal na retaguarda (ADR-0039).
 *
 * O que se protege: a loja que não emite nota não vê uma palavra sobre imposto;
 * a que emite não apaga, sem querer, o que já estava preenchido; e ninguém sai
 * da tela achando que emitiu uma nota.
 */

const LIGADA = {
  ativo: true,
  classificacaoObrigatoriaDesde: "2027-03-01",
  origens: [
    { codigo: "0", descricao: "Nacional" },
    { codigo: "2", descricao: "Estrangeira, comprada no Brasil" },
  ],
  situacoesIcms: [
    {
      codigo: "102",
      descricao: "Tributado pelo Simples, sem crédito",
      naturezas: [
        { codigo: "5102", descricao: "Venda de mercadoria comprada para revender" },
        { codigo: "5101", descricao: "Venda de produto feito na loja" },
      ],
    },
    {
      codigo: "500",
      descricao: "ICMS já pago antes",
      naturezas: [{ codigo: "5405", descricao: "Revenda com o ICMS já pago" }],
    },
  ],
};

const DESLIGADA = { ...LIGADA, ativo: false };

const REVENDA = {
  id: "r1",
  nome: "Revenda comum",
  situacaoIcms: "102",
  natureza: "5102",
  classificacaoReforma: "000001",
  ativo: true,
  exigeCest: false,
  serve: true,
  produtos: 12,
};
const SUBSTITUICAO = {
  ...REVENDA,
  id: "r2",
  nome: "Imposto já pago",
  situacaoIcms: "500",
  natureza: "5405",
  exigeCest: true,
  produtos: 1,
};

const PENDENTES = {
  total: 80,
  itens: [
    {
      id: "p1",
      sku: "A1",
      descricao: "Água 500 ml",
      pendencias: ["SEM_NCM", "SEM_REGRA"],
    },
    { id: "p2", sku: "A2", descricao: "Biscoito", pendencias: ["SEM_CEST"] },
  ],
};

interface Chamada {
  readonly url: string;
  readonly metodo: string;
  readonly corpo: unknown;
}

type Resposta = readonly [status: number, corpo: unknown];

const FALHA: Resposta = [
  500,
  { erro: { codigo: "FALHA", mensagem: "Banco fora do ar." } },
];

/** `respostas`: por `MÉTODO /caminho`; uma lista responde na ordem e repete a última. */
function montar(
  tela: ReactNode,
  respostas: Record<string, Resposta | readonly Resposta[]> = {},
  permissoes: readonly string[] = ["fiscal:configurar", "config:fiscal"],
): Chamada[] {
  const chamadas: Chamada[] = [];
  const tabela: Record<string, Resposta | readonly Resposta[]> = {
    "GET /api/fiscal/situacao": [200, LIGADA],
    "GET /api/fiscal/regras": [200, { itens: [REVENDA, SUBSTITUICAO] }],
    "GET /api/fiscal/pendencias": [200, PENDENTES],
    "GET /api/categorias": [200, { itens: [{ id: "c1", nome: "Bebidas" }] }],
    ...respostas,
  };

  const buscar = vi.fn((url: string, init?: RequestInit) => {
    const metodo = init?.method ?? "GET";
    const caminho = new URL(url, "http://loja").pathname;
    const chave = `${metodo} ${caminho}`;
    const vezes = chamadas.filter(
      (chamada) =>
        chamada.metodo === metodo &&
        new URL(chamada.url, "http://loja").pathname === caminho,
    ).length;
    chamadas.push({
      url,
      metodo,
      corpo:
        typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
    });

    const achada = tabela[chave] ?? [
      200,
      { id: "u1", matricula: "1", nome: "Dona", papel: "Administrador", permissoes },
    ];
    const [status, corpo] = (
      Array.isArray(achada[0])
        ? (achada[Math.min(vezes, achada.length - 1)] ?? FALHA)
        : achada
    ) as Resposta;

    return Promise.resolve(
      new Response(JSON.stringify(corpo), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  });

  const cliente = new ClienteApi(new Sessao(), "", buscar as unknown as typeof fetch);
  render(
    <ProvedorSessao contexto="RETAGUARDA" cliente={cliente}>
      {tela}
    </ProvedorSessao>,
  );

  return chamadas;
}

function enviado(chamadas: readonly Chamada[], metodo: string, url: string): unknown {
  return chamadas.find(
    (chamada) => chamada.metodo === metodo && chamada.url.includes(url),
  )?.corpo;
}

beforeEach(() => {
  globalThis.localStorage.clear();
});

describe("ligar e desligar", () => {
  it("🔑 desligada: só a explicação e o botão, sem código de imposto na tela", async () => {
    montar(<NotaFiscal />, { "GET /api/fiscal/situacao": [200, DESLIGADA] });

    expect(
      await screen.findByRole("button", { name: "Ligar nota fiscal" }),
    ).toBeEnabled();
    expect(screen.queryByText("Regras de imposto")).toBeNull();
    expect(screen.queryByText(/CSOSN|CFOP/)).toBeNull();
  });

  it("🔑 diz com todas as letras que ainda não emite", async () => {
    montar(<NotaFiscal />);

    expect(await screen.findByText(/O sistema ainda/)).toHaveTextContent(
      "O sistema ainda não emite nota fiscal.",
    );
  });

  it("ligar mostra as regras e os produtos", async () => {
    const chamadas = montar(<NotaFiscal />, {
      "GET /api/fiscal/situacao": [
        [200, DESLIGADA],
        [200, LIGADA],
      ],
      "PUT /api/fiscal/situacao": [200, LIGADA],
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "Ligar nota fiscal" }),
    );

    expect(await screen.findByText("Regras de imposto")).toBeVisible();
    expect(screen.getByRole("button", { name: "Desligar nota fiscal" })).toBeVisible();
    expect(enviado(chamadas, "PUT", "/situacao")).toEqual({ ativo: true });
  });

  it("com impedimento, explica e não deixa ligar", async () => {
    montar(<NotaFiscal />, {
      "GET /api/fiscal/situacao": [
        200,
        { ...DESLIGADA, impedimento: "Informe a inscrição estadual.", situacoesIcms: [] },
      ],
    });

    expect(await screen.findByText("Informe a inscrição estadual.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Ligar nota fiscal" })).toBeDisabled();
  });

  it("ligada, mas a loja mudou para um regime não atendido: diz só o que fazer", async () => {
    montar(<NotaFiscal />, {
      "GET /api/fiscal/situacao": [
        200,
        { ...LIGADA, impedimento: "Só Simples e MEI.", situacoesIcms: [] },
      ],
    });

    expect(await screen.findByText("Só Simples e MEI.")).toBeVisible();
    expect(screen.queryByText("Regras de imposto")).toBeNull();
    expect(screen.getByRole("button", { name: "Desligar nota fiscal" })).toBeEnabled();
  });

  it("quem não pode ligar não vê o botão", async () => {
    montar(<NotaFiscal />, {}, ["fiscal:configurar"]);

    expect(await screen.findByText("Regras de imposto")).toBeVisible();
    expect(screen.queryByRole("button", { name: /nota fiscal$/ })).toBeNull();
  });

  it("falha ao mudar aparece, e falha ao abrir deixa tentar de novo", async () => {
    montar(<NotaFiscal />, {
      "GET /api/fiscal/situacao": [FALHA, [200, LIGADA]],
      "PUT /api/fiscal/situacao": FALHA,
    });

    await userEvent.click(await screen.findByRole("button", { name: /tentar/i }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Desligar nota fiscal" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Banco fora do ar.");
  });
});

describe("regras de imposto", () => {
  it("🔑 loja nova: cria as mais usadas num toque", async () => {
    const chamadas = montar(<NotaFiscal />, {
      "GET /api/fiscal/regras": [
        [200, { itens: [] }],
        [200, { itens: [REVENDA] }],
      ],
      "POST /api/fiscal/regras/mais-usadas": [201, { criadas: 3 }],
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "Criar as mais usadas" }),
    );

    expect(await screen.findByText("Revenda comum", { selector: "p" })).toBeVisible();
    expect(chamadas.some(({ url }) => url.includes("mais-usadas"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Criar as mais usadas" })).toBeNull();
  });

  it("falha ao criar as mais usadas aparece", async () => {
    montar(<NotaFiscal />, {
      "GET /api/fiscal/regras": [200, { itens: [] }],
      "POST /api/fiscal/regras/mais-usadas": FALHA,
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "Criar as mais usadas" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Banco fora do ar.");
  });

  it("🔑 o tipo de venda acompanha a situação: não dá para montar par recusado", async () => {
    const chamadas = montar(<NotaFiscal />, {
      "POST /api/fiscal/regras": [201, REVENDA],
    });

    await userEvent.click(await screen.findByRole("button", { name: "Nova regra" }));
    const venda = screen.getByLabelText("Tipo de venda (CFOP)");
    expect(within(venda).getAllByRole("option")).toHaveLength(2);

    await userEvent.type(screen.getByLabelText(/^Nome \*/), "Bebidas");
    await userEvent.selectOptions(venda, "5101");
    await userEvent.selectOptions(
      screen.getByLabelText("Situação do ICMS (CSOSN)"),
      "500",
    );
    expect(venda).toHaveValue("5405");

    await userEvent.type(screen.getByLabelText(/cClassTrib/), "000.0017");
    await userEvent.click(screen.getByRole("button", { name: "Salvar regra" }));

    await screen.findByRole("button", { name: "Nova regra" });
    expect(enviado(chamadas, "POST", "/regras")).toEqual({
      nome: "Bebidas",
      situacaoIcms: "500",
      natureza: "5405",
      classificacaoReforma: "000001",
      ativo: true,
    });
  });

  it("editar avisa quantos produtos mudam, e a recusa do servidor aparece", async () => {
    const chamadas = montar(<NotaFiscal />, {
      "PUT /api/fiscal/regras/r1": [
        409,
        { erro: { codigo: "PERFIL_JA_EXISTE", mensagem: "Já existe uma regra assim." } },
      ],
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "Editar Revenda comum" }),
    );
    expect(screen.getByText("A mudança vale para 12 produtos.")).toBeVisible();

    await userEvent.click(screen.getByRole("checkbox", { name: "Regra ativa" }));
    await userEvent.selectOptions(screen.getByLabelText("Tipo de venda (CFOP)"), "5101");
    await userEvent.click(screen.getByRole("button", { name: "Salvar regra" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Já existe uma regra assim.",
    );
    expect(enviado(chamadas, "PUT", "/regras/r1")).toMatchObject({
      natureza: "5101",
      ativo: false,
    });

    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.getByRole("button", { name: "Nova regra" })).toBeVisible();
  });

  it("sem nome, não salva", async () => {
    montar(<NotaFiscal />);

    await userEvent.click(await screen.findByRole("button", { name: "Nova regra" }));
    await userEvent.click(screen.getByRole("button", { name: "Salvar regra" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Dê um nome para a regra.");
  });

  it("🔑 aponta a regra que deixou de servir e a que falta classificar", async () => {
    montar(<NotaFiscal />, {
      "GET /api/fiscal/regras": [
        200,
        {
          itens: [
            { ...REVENDA, classificacaoReforma: undefined, produtos: 0 },
            { ...SUBSTITUICAO, serve: false },
            { ...REVENDA, id: "r3", nome: "Velha", ativo: false, serve: false },
          ],
        },
      ],
    });

    expect(await screen.findByText(/obrigatória\s+em 01\/03\/2027/)).toBeVisible();
    expect(screen.getAllByText(/Não serve mais para o regime/)).toHaveLength(1);
    expect(screen.getByText(/desativada/)).toBeVisible();
    expect(screen.getByText(/nenhum produto/)).toBeVisible();
  });

  it("MEI não informa a reforma: o campo nem aparece", async () => {
    montar(<NotaFiscal />, {
      "GET /api/fiscal/situacao": [
        200,
        { ...LIGADA, classificacaoObrigatoriaDesde: undefined },
      ],
    });

    await userEvent.click(await screen.findByRole("button", { name: "Nova regra" }));
    expect(screen.queryByLabelText(/cClassTrib/)).toBeNull();
  });
});

describe("produtos sem dados", () => {
  it("🔑 marca a tela, preenche de uma vez e manda só o que foi preenchido", async () => {
    const chamadas = montar(<NotaFiscal />, {
      "GET /api/fiscal/pendencias": [
        [200, PENDENTES],
        [200, { total: 0, itens: [] }],
      ],
      "POST /api/fiscal/classificar": [200, { quantidade: 2 }],
    });

    expect(await screen.findByText(/falta o NCM, falta a regra/)).toBeVisible();
    expect(screen.getByText(/80 com falta\. Mostrando 2/)).toBeVisible();

    await userEvent.click(screen.getByRole("checkbox", { name: "Marcar os 2 da tela" }));
    await userEvent.selectOptions(screen.getByLabelText("Regra de imposto"), "r1");
    await userEvent.type(screen.getByLabelText("NCM"), "2202.10.00");
    await userEvent.click(screen.getByRole("button", { name: "Preencher 2 marcados" }));

    expect(await screen.findByText("2 produtos preenchidos.")).toBeVisible();
    expect(screen.getByText(/O cadastro está pronto para a nota/)).toBeVisible();
    expect(enviado(chamadas, "POST", "/classificar")).toEqual({
      produtoIds: ["p1", "p2"],
      perfilTributarioId: "r1",
      ncm: "22021000",
    });
  });

  it("marca e desmarca um a um, e nada marcado não envia", async () => {
    const chamadas = montar(<NotaFiscal />, {
      "POST /api/fiscal/classificar": [200, { quantidade: 1 }],
    });

    const agua = await screen.findByRole("checkbox", { name: /Água/ });
    await userEvent.click(agua);
    await userEvent.click(agua);
    await userEvent.click(screen.getByRole("button", { name: "Preencher os marcados" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Marque os produtos");
    expect(enviado(chamadas, "POST", "/classificar")).toBeUndefined();

    const todos = screen.getByRole("checkbox", { name: "Marcar os 2 da tela" });
    await userEvent.click(todos);
    await userEvent.click(todos);
    expect(agua).not.toBeChecked();

    await userEvent.click(agua);
    await userEvent.type(screen.getByLabelText("CEST"), "0301100");
    await userEvent.click(screen.getByRole("button", { name: "Preencher 1 marcado" }));

    expect(await screen.findByText("1 produto preenchido.")).toBeVisible();
    expect(enviado(chamadas, "POST", "/classificar")).toEqual({
      produtoIds: ["p1"],
      cest: "0301100",
    });
  });

  it("a recusa do servidor aparece e mantém o que foi marcado", async () => {
    montar(<NotaFiscal />, {
      "POST /api/fiscal/classificar": [
        400,
        { erro: { codigo: "NCM_INVALIDO", mensagem: "O NCM tem 8 números." } },
      ],
    });

    await userEvent.click(await screen.findByRole("checkbox", { name: /Água/ }));
    await userEvent.type(screen.getByLabelText("NCM"), "22");
    await userEvent.click(screen.getByRole("button", { name: "Preencher 1 marcado" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("O NCM tem 8 números.");
    expect(screen.getByRole("checkbox", { name: /Água/ })).toBeChecked();
  });

  it("filtra por categoria e por nome", async () => {
    const chamadas = montar(<NotaFiscal />, {
      "GET /api/fiscal/pendencias": [
        [200, { ...PENDENTES, total: 2 }],
        [200, { total: 0, itens: [] }],
      ],
    });

    await screen.findByText("2 com falta.");
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "Bebidas" })).toBeInTheDocument();
    });
    await userEvent.selectOptions(screen.getByLabelText("Categoria"), "c1");
    expect(await screen.findByText(/Nenhum produto com falta nesta busca/)).toBeVisible();

    await userEvent.type(screen.getByLabelText("Nome ou código"), "agua{Enter}");
    await waitFor(() => {
      expect(chamadas.at(-1)?.url).toContain("termo=agua&categoriaId=c1");
    });
  });

  it("falha ao buscar deixa tentar de novo, e sem categorias a busca continua", async () => {
    montar(<NotaFiscal />, {
      "GET /api/fiscal/pendencias": [FALHA, [200, PENDENTES]],
      "GET /api/categorias": FALHA,
    });

    await userEvent.click(await screen.findByRole("button", { name: /tentar/i }));

    expect(await screen.findByRole("checkbox", { name: /Água/ })).toBeVisible();
  });
});

describe("no cadastro do produto", () => {
  const PRODUTO = {
    id: "p1",
    sku: "A1",
    descricao: "Água 500 ml",
    descricaoPdv: "AGUA",
    tipo: "UNITARIO",
    unidade: "UN",
    precoVenda: "250",
    referencias: [],
    embalagens: [],
    ativo: true,
    fiscal: { ncm: "22021000", origem: "0", perfilTributarioId: "r2" },
  };
  const EDITAR = ["produto:editar", "produto:criar"];

  function editar(respostas: Record<string, Resposta> = {}): Chamada[] {
    return montar(
      <Produtos />,
      {
        "GET /api/produtos": [200, { itens: [PRODUTO] }],
        "PUT /api/produtos/p1": [200, PRODUTO],
        ...respostas,
      },
      EDITAR,
    );
  }

  it("🔑 desligada: nenhum campo de imposto, e salvar não manda nada deles", async () => {
    const chamadas = editar({ "GET /api/fiscal/situacao": [200, DESLIGADA] });

    await userEvent.click(await screen.findByRole("button", { name: "Editar" }));
    await userEvent.click(await screen.findByRole("button", { name: "Salvar" }));

    await waitFor(() => {
      expect(enviado(chamadas, "PUT", "/produtos/p1")).toBeDefined();
    });
    expect(enviado(chamadas, "PUT", "/produtos/p1")).not.toHaveProperty("fiscal");
    expect(screen.queryByLabelText("NCM")).toBeNull();
  });

  it("🔑 ligada: mostra o que está gravado, e mexer num campo mantém os outros", async () => {
    const chamadas = editar();

    await userEvent.click(await screen.findByRole("button", { name: "Editar" }));
    const grupo = await screen.findByRole("group", { name: "Nota fiscal" });
    expect(within(grupo).getByLabelText("NCM")).toHaveValue("22021000");
    expect(within(grupo).getByText(/Esta regra precisa dele/)).toBeVisible();

    await userEvent.type(within(grupo).getByLabelText("CEST"), "0301100");
    await userEvent.selectOptions(within(grupo).getByLabelText("Origem"), "2");
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => {
      expect(enviado(chamadas, "PUT", "/produtos/p1")).toMatchObject({
        fiscal: {
          ncm: "22021000",
          cest: "0301100",
          origem: "2",
          perfilTributarioId: "r2",
        },
      });
    });
  });

  it("a regra que não serve mais continua escolhida até alguém trocar", async () => {
    const chamadas = editar({
      "GET /api/fiscal/regras": [
        200,
        { itens: [REVENDA, { ...SUBSTITUICAO, ativo: false, serve: false }] },
      ],
    });

    await userEvent.click(await screen.findByRole("button", { name: "Editar" }));
    const regra = await screen.findByLabelText("Regra de imposto");
    expect(regra).toHaveDisplayValue("Imposto já pago (não serve mais)");

    await userEvent.selectOptions(regra, "r1");
    await userEvent.selectOptions(regra, "");
    await userEvent.type(screen.getByLabelText("NCM"), "{Backspace}");
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => {
      expect(enviado(chamadas, "PUT", "/produtos/p1")).toMatchObject({
        fiscal: { ncm: "2202100", origem: "0" },
      });
    });
    expect(
      (enviado(chamadas, "PUT", "/produtos/p1") as { fiscal: object }).fiscal,
    ).not.toHaveProperty("perfilTributarioId");
  });

  it("servidor que não responde sobre o fiscal não trava o cadastro", async () => {
    editar({ "GET /api/fiscal/situacao": FALHA });

    await userEvent.click(await screen.findByRole("button", { name: "Editar" }));

    expect(await screen.findByRole("button", { name: "Salvar" })).toBeEnabled();
    expect(screen.queryByLabelText("NCM")).toBeNull();
  });
});
