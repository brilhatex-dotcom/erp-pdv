import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Container } from "../composicao/container.js";
import {
  cadastrarUsuario,
  limparBanco,
  logar,
  montarServidorDeTeste,
  prepararBanco,
} from "./apoio.js";

/**
 * O cadastro fiscal pela fronteira HTTP (ADR-0039).
 *
 * O caminho inteiro de uma loja: ligar, criar as regras, achar o que falta e
 * preencher — e quem não cuida de imposto barrado em cada passo que grava.
 */

type Cabecalho = { readonly authorization: string };

let servidor: FastifyInstance;
let container: Container;
let admin: Cabecalho;
let gerente: Cabecalho;

const PIN = "419273";

beforeAll(async () => {
  prepararBanco();
  const montado = await montarServidorDeTeste();
  servidor = montado.servidor;
  container = montado.container;
});

afterAll(async () => {
  await servidor.close();
  await container.encerrar();
});

beforeEach(async () => {
  await limparBanco(container);
  admin = await entrar("ADMIN", "1");
  gerente = await entrar("GERENTE", "2");
});

async function entrar(papel: "ADMIN" | "GERENTE", matricula: string): Promise<Cabecalho> {
  await cadastrarUsuario(container, {
    matricula,
    nome: `Pessoa ${papel}`,
    papel,
    pin: PIN,
  });
  const { token } = await logar(servidor, matricula, PIN);

  return { authorization: `Bearer ${token}` };
}

function pedir(
  metodo: "GET" | "POST" | "PUT",
  url: string,
  corpo?: object,
  headers: Cabecalho = admin,
) {
  return servidor.inject({
    method: metodo,
    url,
    headers,
    ...(corpo === undefined ? {} : { payload: corpo }),
  });
}

async function comEmpresa(regimeTributario = "SIMPLES_NACIONAL"): Promise<void> {
  const resposta = await pedir("PUT", "/api/empresa", {
    razaoSocial: "Mercadinho Bom Preço Ltda",
    cnpj: "11.222.333/0001-81",
    inscricaoEstadual: "110042490114",
    regimeTributario,
    endereco: {
      logradouro: "Rua das Flores",
      numero: "120",
      bairro: "Centro",
      municipio: "Campinas",
      uf: "SP",
      cep: "13010000",
    },
  });
  expect(resposta.statusCode).toBe(200);
}

async function produto(sku: string, fiscal?: object): Promise<string> {
  const resposta = await pedir("POST", "/api/produtos", {
    sku,
    descricao: `Produto ${sku}`,
    tipo: "UNITARIO",
    unidadeBase: "UN",
    precoVenda: "990",
    ...(fiscal === undefined ? {} : { fiscal }),
  });
  expect(resposta.statusCode).toBe(201);

  return resposta.json<{ id: string }>().id;
}

interface Regra {
  readonly id: string;
  readonly nome: string;
  readonly serve: boolean;
  readonly produtos: number;
}

async function regras(): Promise<readonly Regra[]> {
  return (await pedir("GET", "/api/fiscal/regras")).json<{ itens: Regra[] }>().itens;
}

const REVENDA = { nome: "Revenda", situacaoIcms: "102", natureza: "5102" };

describe("o módulo", () => {
  it("🔑 nasce desligado e diz o que falta para ligar", async () => {
    const situacao = await pedir("GET", "/api/fiscal/situacao", undefined, gerente);
    expect(situacao.json()).toMatchObject({
      ativo: false,
      impedimento: "Cadastre os dados da empresa antes de ligar a nota fiscal.",
      situacoesIcms: [],
    });

    const ligar = await pedir("PUT", "/api/fiscal/situacao", { ativo: true });
    expect(ligar.statusCode).toBe(422);

    // Sem regime não há contra o que conferir os produtos.
    expect((await pedir("GET", "/api/fiscal/pendencias")).statusCode).toBe(422);
  });

  it("🔑 ligado, as opções já vêm só com o que combina no regime da loja", async () => {
    await comEmpresa("MEI");

    const ligada = await pedir("PUT", "/api/fiscal/situacao", { ativo: true });
    expect(ligada.statusCode).toBe(200);

    const corpo = ligada.json<{
      situacoesIcms: { codigo: string; naturezas: object[] }[];
    }>();
    expect(corpo).toMatchObject({ ativo: true });
    expect(corpo).not.toHaveProperty("impedimento");
    expect(corpo).not.toHaveProperty("classificacaoObrigatoriaDesde");
    expect(corpo.situacoesIcms.map(({ codigo }) => codigo).sort()).toEqual([
      "102",
      "300",
    ]);
    expect(corpo.situacoesIcms[0]?.naturezas).toHaveLength(1);
  });
});

describe("quem pode", () => {
  it.each([
    ["PUT", "/api/fiscal/situacao", { ativo: false }],
    ["POST", "/api/fiscal/regras", REVENDA],
    ["PUT", "/api/fiscal/regras/018f3a2b-7c1d-7e4f-8a9b-1c2d3e4f9999", REVENDA],
    ["POST", "/api/fiscal/regras/mais-usadas", {}],
    ["GET", "/api/fiscal/pendencias", undefined],
    ["POST", "/api/fiscal/classificar", {}],
  ] as const)("🔑 %s %s: o gerente não", async (metodo, url, corpo) => {
    expect((await pedir(metodo, url, corpo, gerente)).statusCode).toBe(403);
  });

  it("ler as regras é de todo mundo que entrou, e de mais ninguém", async () => {
    expect(
      (await pedir("GET", "/api/fiscal/regras", undefined, gerente)).statusCode,
    ).toBe(200);
    expect(
      (await servidor.inject({ method: "GET", url: "/api/fiscal/regras" })).statusCode,
    ).toBe(401);
  });
});

describe("do primeiro dia até nada faltar", () => {
  it("🔑 cria as regras, acha os produtos sem dados e preenche de uma vez", async () => {
    await comEmpresa();
    const um = await produto("A1");
    const dois = await produto("A2", { ncm: "2202.10.00" });

    const criadas = await pedir("POST", "/api/fiscal/regras/mais-usadas");
    expect(criadas.json()).toEqual({ criadas: 3 });

    const pendentes = (await pedir("GET", "/api/fiscal/pendencias")).json<{
      total: number;
      itens: { sku: string; pendencias: string[] }[];
    }>();
    expect(pendentes.total).toBe(2);
    expect(pendentes.itens.map(({ sku, pendencias }) => [sku, pendencias])).toEqual([
      ["A1", ["SEM_NCM", "SEM_REGRA"]],
      ["A2", ["SEM_REGRA"]],
    ]);

    const revenda = (await regras()).find(({ nome }) => nome === "Revenda comum");
    const preenchidos = await pedir("POST", "/api/fiscal/classificar", {
      produtoIds: [um, dois],
      perfilTributarioId: revenda?.id,
      ncm: "22021000",
    });
    expect(preenchidos.json()).toEqual({ quantidade: 2 });

    expect((await pedir("GET", "/api/fiscal/pendencias")).json()).toEqual({
      total: 0,
      itens: [],
    });
    expect((await regras()).find(({ id }) => id === revenda?.id)?.produtos).toBe(2);
  });

  it("substituição tributária sem CEST continua na lista", async () => {
    await comEmpresa();
    const { id } = (
      await pedir("POST", "/api/fiscal/regras", {
        nome: "ST",
        situacaoIcms: "500",
        natureza: "5405",
      })
    ).json<Regra>();
    await produto("A1", { ncm: "22021000", perfilTributarioId: id });
    await produto("A2", { ncm: "22021000", cest: "0301100", perfilTributarioId: id });
    await produto("A3", { cest: "0301100", perfilTributarioId: id });

    expect((await pedir("GET", "/api/fiscal/pendencias")).json()).toMatchObject({
      total: 2,
      itens: [
        { sku: "A1", pendencias: ["SEM_CEST"] },
        { sku: "A3", pendencias: ["SEM_NCM"] },
      ],
    });
  });
});

describe("regras", () => {
  beforeEach(async () => {
    await comEmpresa();
  });

  it("cria, altera e recusa o que a nota recusaria", async () => {
    const criada = await pedir("POST", "/api/fiscal/regras", REVENDA);
    expect(criada.statusCode).toBe(201);
    expect(criada.json()).toMatchObject({ ...REVENDA, ativo: true, serve: true });

    const url = `/api/fiscal/regras/${criada.json<Regra>().id}`;
    const alterada = await pedir("PUT", url, { ...REVENDA, ativo: false });
    expect(alterada.statusCode).toBe(200);
    expect(alterada.json()).toMatchObject({ ativo: false, serve: false });

    const recusada = await pedir("PUT", url, { ...REVENDA, natureza: "5405" });
    expect(recusada.statusCode).toBe(400);
    expect(recusada.body).toContain("CSOSN 102 não combina com o CFOP 5405");
  });

  it("🔑 mudar o regime da empresa mostra as regras que deixaram de servir", async () => {
    await pedir("POST", "/api/fiscal/regras/mais-usadas");
    await comEmpresa("MEI");
    expect((await regras()).filter(({ serve }) => serve).map(({ nome }) => nome)).toEqual(
      ["Revenda comum"],
    );

    await comEmpresa("REGIME_NORMAL");
    expect((await regras()).some(({ serve }) => serve)).toBe(false);
  });

  it("sem empresa, as mais usadas são recusadas com o motivo", async () => {
    await limparBanco(container);
    admin = await entrar("ADMIN", "1");

    expect((await pedir("POST", "/api/fiscal/regras/mais-usadas")).statusCode).toBe(422);
  });
});

it.each([
  ["PUT", "/api/fiscal/situacao", {}],
  ["POST", "/api/fiscal/regras", { ...REVENDA, natureza: "9999" }],
  ["PUT", "/api/fiscal/regras/torto", REVENDA],
  ["GET", "/api/fiscal/pendencias?limite=0", undefined],
  ["POST", "/api/fiscal/classificar", { produtoIds: [] }],
  [
    "POST",
    "/api/fiscal/classificar",
    { produtoIds: ["018f3a2b-7c1d-7e4f-8a9b-1c2d3e4f9999"] },
  ],
] as const)("pedido torto é recusado: %s %s", async (metodo, url, corpo) => {
  expect((await pedir(metodo, url, corpo)).statusCode).toBe(400);
});

it("🔑 alterar o produto sem os campos fiscais não os apaga", async () => {
  const id = await produto("A1", { ncm: "22021000", origem: "2" });
  const alteracao = { sku: "A1", descricao: "Novo", precoVenda: "990", ativo: true };

  const semCampos = await pedir("PUT", `/api/produtos/${id}`, alteracao);
  expect(semCampos.json()).toMatchObject({ fiscal: { ncm: "22021000", origem: "2" } });

  const limpos = await pedir("PUT", `/api/produtos/${id}`, { ...alteracao, fiscal: {} });
  expect(limpos.json<{ fiscal: object }>().fiscal).toEqual({ origem: "0" });
});
