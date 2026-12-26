import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Container } from "../composicao/container.js";
import {
  apagarBancoDeTreino,
  cadastrarUsuario,
  criarBancoDeTreino,
  limparBanco,
  logar,
  montarServidorDeTeste,
  prepararBanco,
  proximoId,
  urlBancoDeTreino,
} from "./apoio.js";

/**
 * A nota do começo ao fim pela API, no treinamento (ADR-0040): a venda acaba,
 * o emissor acorda sozinho, e a tela do caixa acompanha.
 */

const ESTACAO = proximoId();
const REFRI = "7890000000017";

let servidor: FastifyInstance;
let container: Container;
let treino: Container;
let caixa: Cabecalho;

type Cabecalho = { readonly authorization: string };
interface Nota {
  readonly id: string;
  readonly vendaNumero: number;
  readonly situacao: string;
  readonly mensagem?: string;
  readonly chave?: string;
  readonly numero?: number;
  readonly vendaCancelada: boolean;
}

async function chamar(
  cabecalho: Cabecalho,
  method: "GET" | "POST" | "PUT",
  url: string,
  payload?: Record<string, unknown>,
): Promise<{ status: number; corpo: Record<string, unknown> }> {
  const resposta = await servidor.inject({
    method,
    url: `/treino${url}`,
    headers: cabecalho,
    ...(payload === undefined ? {} : { payload }),
  });

  return {
    status: resposta.statusCode,
    corpo: resposta.body === "" ? {} : resposta.json<Record<string, unknown>>(),
  };
}

async function entrar(matricula: string, segredo: string): Promise<Cabecalho> {
  const resposta = await servidor.inject({
    method: "POST",
    url: "/treino/api/acesso/login",
    payload: { matricula, segredo, contexto: "PDV", dispositivoId: ESTACAO.valor },
  });

  return { authorization: `Bearer ${resposta.json<{ token: string }>().token}` };
}

async function vender(codigo: string): Promise<string> {
  const venda = await chamar(caixa, "POST", "/api/vendas", {
    estacaoId: ESTACAO.valor,
  });
  const { id } = venda.corpo as { id: string };
  await chamar(caixa, "POST", `/api/vendas/${id}/itens`, { codigo });
  await chamar(caixa, "POST", `/api/vendas/${id}/pagamentos`, {
    forma: "DINHEIRO",
    valor: "5000",
  });
  const finalizada = await chamar(caixa, "POST", `/api/vendas/${id}/finalizar`, {});
  expect(finalizada.status).toBe(200);

  return id;
}

/** O emissor trabalha depois da resposta: espera a nota chegar aonde se quer. */
async function notaEm(vendaId: string, situacao: string): Promise<Nota> {
  return vi.waitFor(
    async () => {
      const { corpo } = await chamar(
        caixa,
        "GET",
        `/api/fiscal/notas/da-venda/${vendaId}`,
      );
      const nota = corpo["nota"] as Nota | undefined;
      if (nota?.situacao !== situacao) {
        throw new Error(`esperava ${situacao}, está ${nota?.situacao ?? "sem nota"}`);
      }

      return nota;
    },
    { timeout: 5_000, interval: 50 },
  );
}

const internet = (ligada: boolean) =>
  chamar(caixa, "PUT", "/api/fiscal/internet", { ligada });

const listar = async () =>
  (await chamar(caixa, "GET", `/api/fiscal/notas?estacaoId=${ESTACAO.valor}`))
    .corpo as unknown as { internetLigada: boolean; itens: Nota[] };

beforeAll(async () => {
  prepararBanco();
  await criarBancoDeTreino();
  const montado = await montarServidorDeTeste({
    DATABASE_URL_TREINAMENTO: urlBancoDeTreino(),
  });
  servidor = montado.servidor;
  container = montado.container;
  if (montado.treino === undefined) throw new Error("treino não montado");
  treino = montado.treino;
  await limparBanco(container);
});

afterAll(async () => {
  await servidor.close();
  await container.encerrar();
  await treino.encerrar();
  await apagarBancoDeTreino();
});

beforeEach(async () => {
  await servidor.inject({ method: "GET", url: "/treino/api/treinamento" });
  const alguem = await entrar("901", "121212");
  await chamar(alguem, "POST", "/api/treinamento/recomecar");
  caixa = await entrar("901", "121212");
  await chamar(caixa, "POST", "/api/caixa/abrir", {
    estacaoId: ESTACAO.valor,
    fundoTroco: "10000",
  });
});

describe("Notas simuladas — emitir", () => {
  it("🔑 a venda concluída sai com nota autorizada, sem ninguém pedir", async () => {
    const contexto = await chamar(caixa, "GET", "/api/pdv/contexto");
    expect(contexto.corpo["notaFiscal"]).toEqual({ simulada: true });

    const vendaId = await vender(REFRI);
    const nota = await notaEm(vendaId, "AUTORIZADO");

    expect(nota.chave).toMatch(/^\d{44}$/);
    expect(nota.numero).toBe(1);
    expect(await listar()).toEqual({ internetLigada: true, itens: [nota] });
  });

  it("🔑 bolo sem NCM: recusada; a gerente corrige, e ela sai", async () => {
    const vendaId = await vender("T-BOLO");
    const recusada = await notaEm(vendaId, "REJEITADO");
    expect(recusada.mensagem).toBe("Bolo de fubá: falta o NCM.");
    expect(recusada.numero).toBeUndefined();

    const gerente = await entrar("903", "343434");
    const produtosDaNota = async () =>
      (await chamar(gerente, "GET", `/api/fiscal/notas/${recusada.id}/produtos`)).corpo[
        "itens"
      ] as { id: string; ncm?: string; incompleto: boolean }[];
    const [bolo] = await produtosDaNota();
    expect(bolo).toMatchObject({ descricao: "Bolo de fubá", incompleto: true });
    const corrigir = (ncm: string) =>
      chamar(gerente, "POST", `/api/fiscal/notas/${recusada.id}/corrigir`, {
        correcoes: [{ produtoId: bolo?.id, ncm }],
      });

    // Um número inventado passa pelo cadastro, e quem recusa é a "SEFAZ".
    expect((await corrigir("99999999")).status).toBe(204);
    await vi.waitFor(async () => {
      expect((await listar()).itens[0]?.mensagem).toContain("não existe");
    });

    expect((await corrigir("19059090")).status).toBe(204);
    expect((await notaEm(vendaId, "AUTORIZADO")).numero).toBe(1);
    expect(await produtosDaNota()).toMatchObject([
      { ncm: "1905.90.90", incompleto: false },
    ]);
  });
});

describe("Notas simuladas — sem internet", () => {
  it("🔑 a venda sai em contingência, e a volta da internet confirma na hora", async () => {
    expect((await internet(false)).status).toBe(204);
    const vendaId = await vender(REFRI);
    const { chave } = await notaEm(vendaId, "CONTINGENCIA");
    expect((await listar()).internetLigada).toBe(false);

    await internet(true);
    // Sem esperar: a resposta do botão já vem depois da tentativa.
    const { itens } = await listar();
    expect(itens[0]?.situacao).toBe("AUTORIZADO");
    expect(itens[0]?.chave).toBe(chave);
  });

  it("recomeçar o treino religa a internet e apaga as notas", async () => {
    await internet(false);
    await chamar(caixa, "POST", "/api/treinamento/recomecar");
    caixa = await entrar("901", "121212");

    expect(await listar()).toEqual({ internetLigada: true, itens: [] });
  });
});

describe("Notas simuladas — venda cancelada", () => {
  it("🔑 cancelar a venda cancela a nota junto", async () => {
    const vendaId = await vender(REFRI);
    await notaEm(vendaId, "AUTORIZADO");
    const cancelada = await chamar(caixa, "POST", `/api/vendas/${vendaId}/cancelar`, {
      motivo: "Cliente desistiu",
      supervisor: { matricula: "902", pin: "232323" },
    });
    expect(cancelada.status).toBe(200);

    expect((await notaEm(vendaId, "CANCELADO")).vendaCancelada).toBe(true);
  });
});

describe("Notas simuladas — entradas ruins", () => {
  const NENHUMA = proximoId().valor;

  it.each([
    ["GET", "/api/fiscal/notas", undefined, 400],
    ["GET", "/api/fiscal/notas/da-venda/xis", undefined, 400],
    ["GET", "/api/fiscal/notas/xis/produtos", undefined, 400],
    ["GET", `/api/fiscal/notas/${NENHUMA}/produtos`, undefined, 404],
    ["POST", "/api/fiscal/notas/xis/reenviar", {}, 400],
    ["POST", `/api/fiscal/notas/${NENHUMA}/reenviar`, {}, 404],
    ["PUT", "/api/fiscal/internet", {}, 400],
    // Corrigir produto é da gerência: o caixa não passa, nem com nota válida.
    ["POST", `/api/fiscal/notas/${NENHUMA}/corrigir`, {}, 403],
  ] as const)("%s %s responde %i", async (metodo, url, corpo, status) => {
    expect((await chamar(caixa, metodo, url, corpo)).status).toBe(status);
  });

  it("corrigir confere a nota, o corpo e se o produto é dela", async () => {
    const gerente = await entrar("903", "343434");
    const correcoes = [{ produtoId: NENHUMA, ncm: "19059090" }];
    const corrigir = (id: string, corpo: Record<string, unknown>) =>
      chamar(gerente, "POST", `/api/fiscal/notas/${id}/corrigir`, corpo);
    const nota = await notaEm(await vender(REFRI), "AUTORIZADO");
    const produtos = await chamar(
      gerente,
      "GET",
      `/api/fiscal/notas/${nota.id}/produtos`,
    );
    const doRefri = (produtos.corpo["itens"] as { id: string }[])[0]?.id ?? "";

    expect((await corrigir("xis", { correcoes })).status).toBe(400);
    expect((await corrigir(nota.id, {})).status).toBe(400);
    expect((await corrigir(NENHUMA, { correcoes })).status).toBe(404);
    expect((await corrigir(nota.id, { correcoes })).status).toBe(400);
    // NCM torto, e nota que não foi recusada.
    expect(
      (await corrigir(nota.id, { correcoes: [{ produtoId: doRefri, ncm: "12" }] }))
        .status,
    ).toBe(400);
    expect(
      (await corrigir(nota.id, { correcoes: [{ produtoId: doRefri, ncm: "22021000" }] }))
        .status,
    ).toBe(422);
  });
});

it("treino montado antes de haver nota: a tela não promete uma", async () => {
  await treino.prisma.configuracaoFiscal.updateMany({ data: { ativo: false } });

  const contexto = await chamar(caixa, "GET", "/api/pdv/contexto");
  expect(contexto.corpo).not.toHaveProperty("notaFiscal");
});

describe("Na loja de verdade", () => {
  it("🔑 não há nota simulada: nem rota, nem emissor, nem aviso na tela", async () => {
    expect(container.notasFiscais).toBeUndefined();
    await cadastrarUsuario(container, {
      matricula: "42",
      nome: "Maria",
      papel: "OPERADOR_CAIXA",
      pin: "482913",
    });
    const { token } = await logar(servidor, "42", "482913");
    const headers = { authorization: `Bearer ${token}` };

    const contexto = await servidor.inject({ url: "/api/pdv/contexto", headers });
    expect(contexto.json()).not.toHaveProperty("notaFiscal");
    const notas = await servidor.inject({
      url: `/api/fiscal/notas?estacaoId=${ESTACAO.valor}`,
      headers,
    });
    expect(notas.statusCode).toBe(404);
  });
});
