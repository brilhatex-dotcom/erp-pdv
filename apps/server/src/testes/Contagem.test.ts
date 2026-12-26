import { Categoria, Dinheiro, Embalagem, type Identificador, Produto } from "@erp/domain";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Container } from "../composicao/container.js";
import {
  cadastrarUsuario,
  cadastrarUsuarioComPermissoes,
  limparBanco,
  logar,
  montarServidorDeTeste,
  prepararBanco,
  proximoId,
} from "./apoio.js";

/**
 * A contagem pelo transporte real.
 *
 * O que só se vê aqui: quem conta nunca recebe o que o sistema espera, e só quem
 * pode confirmar mexe no estoque — inclusive contra um cliente adulterado.
 */

let servidor: FastifyInstance;
let container: Container;

const CONTAGENS = "/api/estoque/contagens";
const PIN_ESTOQUISTA = "550284";
const PIN_GERENTE = "573914";
const PIN_CAIXA = "884016";

type Cabecalho = { authorization: string };
let estoquista: Cabecalho;
let gerente: Cabecalho;
let refrigerante: string;
let sabao: string;
let bebidas: string;

beforeAll(async () => {
  prepararBanco();
  ({ servidor, container } = await montarServidorDeTeste());
});

afterAll(async () => {
  await servidor.close();
  await container.encerrar();
});

beforeEach(async () => {
  await limparBanco(container);

  const categoria = Categoria.criar({ id: proximoId(), nome: "Bebidas" }).unwrap();
  await container.leitura.categorias.salvar(categoria);
  bebidas = categoria.id.valor;

  refrigerante = await produto("REF001", "Refrigerante", "5,00", categoria.id);
  sabao = await produto("SAB001", "Sabão");

  await cadastrarUsuario(container, {
    matricula: "2",
    nome: "Bruno Estoquista",
    papel: "ESTOQUISTA",
    pin: PIN_ESTOQUISTA,
  });
  await cadastrarUsuario(container, {
    matricula: "1",
    nome: "Ana Gerente",
    papel: "GERENTE",
    pin: PIN_GERENTE,
  });
  estoquista = await entrar("2", PIN_ESTOQUISTA);
  gerente = await entrar("1", PIN_GERENTE);
});

async function produto(
  sku: string,
  descricao: string,
  custo?: string,
  categoriaId?: Identificador,
): Promise<string> {
  const novo = Produto.criar({
    id: proximoId(),
    sku,
    descricao,
    tipo: "UNITARIO",
    unidadeBase: "UN",
    precoVenda: Dinheiro.deReais("9,90").unwrap(),
    custo: custo === undefined ? undefined : Dinheiro.deReais(custo).unwrap(),
    categoriaId,
    embalagens: [Embalagem.criar("FD", 12n).unwrap()],
  }).unwrap();
  await container.leitura.produtos.salvar(novo);

  return novo.id.valor;
}

async function entrar(matricula: string, pin: string): Promise<Cabecalho> {
  return { authorization: `Bearer ${(await logar(servidor, matricula, pin)).token}` };
}

const ler = (url: string, headers = estoquista) =>
  servidor.inject({ method: "GET", url: `${CONTAGENS}${url}`, headers });

const enviar = (url: string, payload: object = {}, headers = estoquista) =>
  servidor.inject({ method: "POST", url: `${CONTAGENS}${url}`, headers, payload });

async function abrir(categoriaId?: string): Promise<string> {
  const resposta = await enviar("", { categoriaId });
  expect(resposta.statusCode).toBe(201);
  return resposta.json<{ id: string }>().id;
}

const contar = (contagem: string, produtoId: string, sobre: object = {}) =>
  enviar(`/${contagem}/lancamentos`, {
    id: proximoId().valor,
    produtoId,
    quantidade: "18000",
    unidade: "UN",
    ...sobre,
  });

/** Entrada uma hora antes, para a contagem vir depois dela. */
async function darEntrada(produtoId: string, milesimos: string): Promise<void> {
  const resposta = await servidor.inject({
    method: "POST",
    url: "/api/estoque/movimentos",
    headers: estoquista,
    payload: { produtoId, tipo: "ENTRADA", quantidade: milesimos, unidade: "UN" },
  });
  expect(resposta.statusCode).toBe(201);
}

const saldo = async (produtoId: string): Promise<bigint | undefined> =>
  (await container.prisma.saldoEstoque.findUnique({ where: { produtoId } }))?.milesimos;

const codigo = (resposta: { json: () => unknown }): string | undefined =>
  (resposta.json() as { erro?: { codigo?: string } }).erro?.codigo;

describe("a contagem inteira", () => {
  it("🔑 o estoquista conta, o gerente confere e confirma, e o estoque muda", async () => {
    await darEntrada(refrigerante, "20000");
    const id = await abrir();
    expect((await contar(id, refrigerante)).statusCode).toBe(201);
    expect(
      (await contar(id, sabao, { quantidade: "1000", unidade: "FD" })).statusCode,
    ).toBe(201);

    const conferencia = await ler(`/${id}/conferencia`, gerente);
    expect(conferencia.json()).toMatchObject({
      nome: "Loja inteira",
      situacao: "ABERTA",
      versao: 2,
      conferidos: 2,
      comDiferenca: 2,
      valores: { falta: "-1000", sobra: "0", semCusto: 1 },
      diferencas: [
        {
          descricao: "Refrigerante",
          contado: "18000",
          esperado: "20000",
          diferenca: "-2000",
          valor: "-1000",
        },
        { descricao: "Sabão", diferenca: "12000" },
      ],
      naoContados: { total: 0, itens: [] },
      caixasSemSinal: [],
    });
    // Conferir não corrige.
    expect(await saldo(refrigerante)).toBe(20_000n);

    const confirmada = await enviar(`/${id}/confirmacao`, { versao: 2 }, gerente);
    expect(confirmada.json()).toEqual({ conferidos: 2, corrigidos: 2 });
    expect(await saldo(refrigerante)).toBe(18_000n);

    const resultado = await ler(`/${id}/resultado`, gerente);
    expect(resultado.json()).toMatchObject({
      situacao: "CONFIRMADA",
      conferidos: 2,
      valores: { falta: "-1000", sobra: "0", semCusto: 1 },
      diferencas: [{ descricao: "Refrigerante" }, { descricao: "Sabão" }],
    });
    expect((await ler("")).json()).toMatchObject({
      itens: [
        {
          nome: "Loja inteira",
          situacao: "CONFIRMADA",
          abertaPor: "Bruno Estoquista",
          encerradaPor: "Ana Gerente",
        },
      ],
    });
  });

  it("mostra o que falta contar, manda recontar e zera o que sumiu", async () => {
    await darEntrada(refrigerante, "20000");
    await darEntrada(sabao, "6000");
    const id = await abrir();
    await contar(id, refrigerante);

    expect((await ler(`/${id}/conferencia`, gerente)).json()).toMatchObject({
      naoContados: { total: 1, itens: [{ sku: "SAB001", saldo: "6000" }] },
    });
    const recontar = await enviar(
      `/${id}/recontagens`,
      { produtoId: refrigerante },
      gerente,
    );
    expect(recontar.statusCode).toBe(204);
    expect((await ler(`/${id}`)).json()).toMatchObject({
      produtosContados: 0,
      aRecontar: ["Refrigerante"],
      ultimos: [],
    });
    expect((await ler(`/${id}/conferencia`, gerente)).json()).toMatchObject({
      aRecontar: ["Refrigerante"],
      naoContados: { total: 1 },
    });

    const ausentes = await enviar(`/${id}/ausentes`, { produtoIds: [sabao] }, gerente);
    expect(ausentes.statusCode).toBe(204);
    await enviar(`/${id}/confirmacao`, { versao: 3 }, gerente);

    expect(await saldo(sabao)).toBe(0n);
    expect(await saldo(refrigerante)).toBe(20_000n);
  });

  it("diz quais produtos mudaram enquanto eram contados", async () => {
    await darEntrada(refrigerante, "20000");
    const id = await abrir();
    const cedo = new Date(Date.now() - 60 * 60_000).toISOString();
    await contar(id, refrigerante, { contadoEm: cedo });
    await contar(id, refrigerante, { quantidade: "2000" });

    const conferencia = (await ler(`/${id}/conferencia`, gerente)).json<{
      duvidas: unknown[];
      conferidos: number;
    }>();

    expect(conferencia.conferidos).toBe(0);
    expect(conferencia.duvidas).toEqual([
      {
        produtoId: refrigerante,
        sku: "REF001",
        descricao: "Refrigerante",
        unidade: "UN",
        contado: "20000",
        motivo: "MEXEU_ENTRE_CONTAGENS",
      },
    ]);
    expect(codigo(await enviar(`/${id}/confirmacao`, { versao: 2 }, gerente))).toBe(
      "CONTAGEM_COM_DUVIDA",
    );
  });

  it("avisa do caixa calado, que pode ter vendas guardadas", async () => {
    const id = await abrir();
    const dados = {
      criadaEm: new Date(),
      credencial: "a".repeat(64),
      ligadaEm: new Date(),
    };
    const vistaEm = new Date(Date.now() - 20 * 60_000);
    await container.prisma.estacaoDeCaixa.createMany({
      data: [
        {
          id: proximoId().valor,
          nome: "Caixa 2",
          ...dados,
          credencial: "a".repeat(64),
          vistaEm,
        },
        {
          id: proximoId().valor,
          nome: "Caixa 3",
          ...dados,
          credencial: "b".repeat(64),
          vistaEm: new Date(),
        },
      ],
    });

    expect((await ler(`/${id}/conferencia`, gerente)).json()).toMatchObject({
      caixasSemSinal: [{ nome: "Caixa 2", vistaEm: vistaEm.toISOString() }],
    });
  });
});

describe("quem conta não sabe o que o sistema espera", () => {
  it("🔑 nenhuma resposta de quem conta traz saldo, esperado ou diferença", async () => {
    // Um número que não aparece em mais lugar nenhum.
    await darEntrada(refrigerante, "73519000");
    const id = await abrir(bebidas);
    await contar(id, refrigerante);

    for (const url of ["", `/${id}`, `/${id}/produtos?termo=refrig`]) {
      const resposta = await ler(url);
      expect(resposta.statusCode).toBe(200);
      expect(resposta.body).not.toMatch(/73519|saldo|esperado|diferenca/);
    }
  });

  it("acha o produto e diz só o que já contaram dele", async () => {
    const id = await abrir();
    await contar(id, refrigerante, { quantidade: "2000", unidade: "FD" });

    expect((await ler(`/${id}/produtos?termo=REF001`)).json()).toMatchObject({
      exato: true,
      itens: [{ id: refrigerante, jaContado: "24000" }],
    });
    const [achado] = (await ler(`/${id}/produtos?termo=SAB001`)).json<{
      itens: object[];
    }>().itens;
    expect(achado).not.toHaveProperty("jaContado");
  });

  it("não confere, não confirma, não reconta e não zera", async () => {
    const id = await abrir();
    await contar(id, refrigerante);

    const negadas = await Promise.all([
      ler(`/${id}/conferencia`),
      ler(`/${id}/resultado`),
      enviar(`/${id}/confirmacao`, { versao: 1 }),
      enviar(`/${id}/recontagens`, { produtoId: refrigerante }),
      enviar(`/${id}/ausentes`, { produtoIds: [sabao] }),
    ]);

    expect(negadas.map((atual) => atual.statusCode)).toEqual([403, 403, 403, 403, 403]);
    expect(await saldo(refrigerante)).toBeUndefined();
  });

  it("o operador de caixa não entra, e sem sessão ninguém entra", async () => {
    await cadastrarUsuario(container, {
      matricula: "4",
      nome: "Davi Caixa",
      papel: "OPERADOR_CAIXA",
      pin: PIN_CAIXA,
    });

    expect((await ler("", await entrar("4", PIN_CAIXA))).statusCode).toBe(403);
    expect((await servidor.inject({ url: CONTAGENS })).statusCode).toBe(401);
  });

  it("quem confirma sem poder ver custo não recebe valor nenhum", async () => {
    await cadastrarUsuarioComPermissoes(container, {
      matricula: "8",
      nome: "Íris",
      pin: PIN_CAIXA,
      permissoes: ["estoque:inventario", "estoque:confirmar_inventario"],
    });
    const iris = await entrar("8", PIN_CAIXA);
    const id = await abrir();
    await contar(id, refrigerante);

    const { body, statusCode } = await ler(`/${id}/conferencia`, iris);

    expect(statusCode).toBe(200);
    expect(body).not.toMatch(/"valor/);
  });
});

describe("desfazer e cancelar", () => {
  it("cada um desfaz o seu; o gerente, o de qualquer um", async () => {
    const id = await abrir();
    await contar(id, refrigerante, undefined);
    await enviar(
      `/${id}/lancamentos`,
      { id: proximoId().valor, produtoId: sabao, quantidade: "0", unidade: "UN" },
      gerente,
    );
    const { ultimos } = (await ler(`/${id}`)).json<{
      ultimos: { id: string; meu: boolean; quem: string; quantidade: string }[];
    }>();
    expect(ultimos).toMatchObject([
      { quem: "Ana Gerente", meu: false, quantidade: "0", descricao: "Sabão" },
      { quem: "Bruno Estoquista", meu: true, quantidade: "18000", unidade: "UN" },
    ]);
    const anular = (posicao: number, quem: Cabecalho) =>
      enviar(`/${id}/lancamentos/${String(ultimos[posicao]?.id)}/anulacao`, {}, quem);

    expect(codigo(await anular(0, estoquista))).toBe("LANCAMENTO_DE_OUTRO");
    expect((await anular(1, gerente)).statusCode).toBe(204);
    expect((await ler(`/${id}`)).json()).toMatchObject({ produtosContados: 1 });
  });

  it("a contagem começada só o gerente cancela", async () => {
    const id = await abrir();
    await contar(id, refrigerante);

    expect(codigo(await enviar(`/${id}/cancelamento`))).toBe("CONTAGEM_EM_ANDAMENTO");
    expect((await enviar(`/${id}/cancelamento`, {}, gerente)).statusCode).toBe(204);
    expect((await ler(`/${id}`)).json()).toMatchObject({ situacao: "CANCELADA" });
  });
});

describe("pedidos que não fazem sentido", () => {
  it("são recusados antes de chegar ao estoque", async () => {
    const id = await abrir();

    const recusados = await Promise.all([
      enviar("", { categoriaId: "tudo" }),
      contar(id, refrigerante, { quantidade: "-1000" }),
      contar(id, refrigerante, { unidade: "XYZ" }),
      contar("x", refrigerante),
      enviar(`/${id}/lancamentos/x/anulacao`),
      ler(`/${id}/produtos`),
      enviar(`/${id}/recontagens`, {}, gerente),
      enviar(`/${id}/ausentes`, { produtoIds: [] }, gerente),
      enviar(`/${id}/confirmacao`, {}, gerente),
    ]);

    expect(recusados.map((atual) => atual.statusCode)).toEqual(recusados.map(() => 400));
  });

  it("dizem que a contagem não existe", async () => {
    const outra = proximoId().valor;

    const perdidos = await Promise.all([
      ler("/x"),
      ler(`/${outra}`),
      ler(`/${outra}/produtos?termo=a`),
      ler(`/${outra}/conferencia`, gerente),
      ler(`/${outra}/resultado`, gerente),
      enviar("/x/cancelamento"),
      contar(outra, refrigerante),
    ]);

    expect(perdidos.map((atual) => atual.statusCode)).toEqual(perdidos.map(() => 404));
  });

  it("repassam a recusa do domínio com a frase dela", async () => {
    await abrir();
    const repetida = await enviar("", {});
    expect(repetida.statusCode).toBe(409);
    expect(codigo(repetida)).toBe("CONTAGEM_JA_ABERTA");
  });
});
