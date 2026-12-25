import type { FastifyInstance } from "fastify";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Container } from "../composicao/container.js";
import {
  CABECALHO_DO_AGENTE,
  cadastrarUsuario,
  limparBanco,
  logar,
  montarServidorDeTeste,
  prepararBanco,
} from "./apoio.js";

/**
 * Os outros computadores de caixa, pela porta de entrada (ADR-0036): quem pode
 * ligar, o que o computador recebe e o que a chave dele abre — e não abre.
 */

const pasta = mkdtempSync(join(tmpdir(), "erp-instalador-"));
const INSTALADOR = join(pasta, "instalador-do-caixa.exe");
const PIN = "419273";
let servidor: FastifyInstance;
let container: Container;
let admin: { authorization: string };

beforeAll(async () => {
  prepararBanco();
  writeFileSync(INSTALADOR, "programa");
  ({ servidor, container } = await montarServidorDeTeste({
    INSTALADOR_DO_CAIXA: INSTALADOR,
  }));
});

afterAll(async () => {
  await servidor.close();
  await container.encerrar();
  rmSync(pasta, { recursive: true, force: true });
});

async function entrarComo(papel: "ADMIN" | "GERENTE", matricula: string) {
  await cadastrarUsuario(container, { matricula, nome: "Ana", papel, pin: PIN });

  return { authorization: `Bearer ${(await logar(servidor, matricula, PIN)).token}` };
}

beforeEach(async () => {
  await limparBanco(container);
  admin = await entrarComo("ADMIN", "1");
});

const pedir = (
  method: "GET" | "POST",
  url: string,
  payload?: Record<string, unknown>,
  headers: Record<string, string> = admin,
) => servidor.inject({ method, url, headers, ...(payload ? { payload } : {}) });

interface Oferta {
  readonly codigo: string;
  readonly expiraEm: string;
  readonly estacao: { readonly id: string; readonly situacao: string };
}

const adicionar = async (nome = "Caixa 2"): Promise<Oferta> =>
  (await pedir("POST", "/api/estacoes", { nome })).json<Oferta>();

/** O que o instalador do outro computador faz, sem login nenhum. */
const ligar = (codigo: string) => pedir("POST", "/api/estacoes/ligacao", { codigo }, {});

const catalogo = (credencial: string) =>
  pedir("GET", "/api/catalogo/replica", undefined, {
    authorization: `Agente ${credencial}`,
  });

describe("ligar outro computador", () => {
  it("🔑 do nome ao catálogo: o código vira uma chave que abre a porta do Agente", async () => {
    const oferta = await adicionar();
    expect(oferta.codigo).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    expect(oferta.estacao.situacao).toBe("AGUARDANDO");

    const ligada = (await ligar(oferta.codigo.toLowerCase())).json<{
      estacaoId: string;
      nome: string;
      credencial: string;
      segredo: string;
    }>();

    expect(ligada).toMatchObject({
      estacaoId: oferta.estacao.id,
      nome: "Caixa 2",
      segredo: "segredo-da-tela-com-o-agente",
    });
    expect((await catalogo(ligada.credencial)).statusCode).toBe(200);

    const lista = (await pedir("GET", "/api/estacoes")).json<{
      estacoes: Record<string, unknown>[];
    }>();
    expect(lista.estacoes).toMatchObject([{ nome: "Caixa 2", situacao: "LIGADA" }]);
    expect(lista.estacoes[0]?.["vistaEm"]).toBeDefined();
    // Nem o código, nem a chave, nem o resumo deles.
    expect(Object.keys(lista.estacoes[0] ?? {}).toSorted()).toEqual([
      "id",
      "ligadaEm",
      "nome",
      "situacao",
      "vistaEm",
    ]);
  });

  it("🔑 o código não serve de novo, e o errado diz o que fazer", async () => {
    const { codigo } = await adicionar();
    await ligar(codigo);

    for (const tentativa of [codigo, "ZZZZ-ZZZZ"]) {
      const resposta = await ligar(tentativa);
      expect(resposta.statusCode).toBe(422);
      expect(resposta.json()).toMatchObject({
        erro: { codigo: "CODIGO_DE_LIGACAO_INVALIDO" },
      });
    }
    expect((await pedir("POST", "/api/estacoes/ligacao", {}, {})).statusCode).toBe(400);
  });

  it("🔑 a chave do caixa não abre a retaguarda, nem a da retaguarda abre a do Agente", async () => {
    const { credencial } = (await ligar((await adicionar()).codigo)).json<{
      credencial: string;
    }>();

    for (const authorization of [`Agente ${credencial}`, `Bearer ${credencial}`]) {
      const resposta = await pedir("GET", "/api/estacoes", undefined, { authorization });
      expect(resposta.statusCode).toBe(401);
    }
    expect(
      (await pedir("GET", "/api/catalogo/replica", undefined, admin)).statusCode,
    ).toBe(401);
  });

  it("🔑 desligado, o computador não baixa mais nada; os outros seguem", async () => {
    const oferta = await adicionar();
    const { credencial } = (await ligar(oferta.codigo)).json<{ credencial: string }>();

    const desligada = await pedir(
      "POST",
      `/api/estacoes/${oferta.estacao.id}/desligamento`,
    );

    expect(desligada.json()).toMatchObject({ estacao: { situacao: "DESLIGADA" } });
    expect((await catalogo(credencial)).statusCode).toBe(401);
    expect(
      (await pedir("GET", "/api/catalogo/replica", undefined, CABECALHO_DO_AGENTE))
        .statusCode,
    ).toBe(200);
  });

  it("🔑 trocar o computador mantém o caixa e derruba a chave do antigo", async () => {
    const oferta = await adicionar();
    const antiga = (await ligar(oferta.codigo)).json<{ credencial: string }>();

    const nova = (
      await pedir("POST", `/api/estacoes/${oferta.estacao.id}/codigo`)
    ).json<Oferta>();
    // Só gerar o código não derruba ninguém.
    expect((await catalogo(antiga.credencial)).statusCode).toBe(200);
    const trocada = (await ligar(nova.codigo)).json<{
      estacaoId: string;
      credencial: string;
    }>();

    expect(trocada.estacaoId).toBe(oferta.estacao.id);
    expect((await catalogo(antiga.credencial)).statusCode).toBe(401);
    expect((await catalogo(trocada.credencial)).statusCode).toBe(200);
  });

  it("recusa nome vazio, nome repetido e caixa que não existe", async () => {
    await adicionar();
    const semId = "018f3a2b-7c1d-7e4f-8a9b-1c2d3e4f9999";
    const tentativas: readonly [string, Record<string, unknown> | undefined, number][] = [
      ["/api/estacoes", {}, 400],
      ["/api/estacoes", { nome: " " }, 400],
      ["/api/estacoes", { nome: "caixa 2" }, 409],
      [`/api/estacoes/${semId}/codigo`, undefined, 404],
      [`/api/estacoes/${semId}/desligamento`, undefined, 404],
      ["/api/estacoes/x/codigo", undefined, 400],
      ["/api/estacoes/x/desligamento", undefined, 400],
    ];

    for (const [url, corpo, status] of tentativas) {
      expect([url, (await pedir("POST", url, corpo)).statusCode]).toEqual([url, status]);
    }
  });

  it("🔑 gerente não liga computador: dar acesso é de quem administra", async () => {
    const gerente = await entrarComo("GERENTE", "2");

    for (const metodo of ["GET", "POST"] as const) {
      const resposta = await pedir(metodo, "/api/estacoes", undefined, gerente);
      expect(resposta.statusCode).toBe(403);
    }
  });
});

describe("o instalador do caixa", () => {
  it("🔑 é baixado do próprio servidor, sem login, e a retaguarda diz onde", async () => {
    const resposta = await pedir("GET", "/caixa", undefined, {});

    expect(resposta.body).toBe("programa");
    expect(resposta.headers["content-length"]).toBe("8");
    expect(resposta.headers["content-disposition"]).toContain("instalador-do-caixa.exe");
    const lista = (await pedir("GET", "/api/estacoes")).json<{
      instalador: string;
      servidor: { nome: string; porta: number; enderecos: string[] };
    }>();
    expect(lista.instalador).toBe("/caixa");
    expect(lista.servidor.nome).not.toBe("");
    expect(lista.servidor.enderecos).not.toContain("127.0.0.1");
  });

  it("🔑 servidor sem o instalador ou sem o segredo diz isso, e não gasta o código", async () => {
    const { codigo } = await adicionar();
    const antigo = await montarServidorDeTeste({
      INSTALADOR_DO_CAIXA: join(pasta, "não existe.exe"),
      SEGREDO_AGENTE: "",
    });

    try {
      const tentativa = await antigo.servidor.inject({
        method: "POST",
        url: "/api/estacoes/ligacao",
        payload: { codigo },
      });
      expect(tentativa.json()).toMatchObject({ erro: { codigo: "SERVIDOR_SEM_AGENTE" } });
      const download = await antigo.servidor.inject({ method: "GET", url: "/caixa" });
      expect(download.statusCode).toBe(404);
      const lista = await antigo.servidor.inject({
        method: "GET",
        url: "/api/estacoes",
        headers: admin,
      });
      expect(lista.json()).not.toHaveProperty("instalador");
    } finally {
      await antigo.servidor.close();
      await antigo.container.encerrar();
    }
    expect((await ligar(codigo)).statusCode).toBe(200);
  });
});
