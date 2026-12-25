import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { carregarConfiguracao } from "./configuracao.js";
import {
  CODIGOS_DE_SAIDA,
  conferirTela,
  enderecoDoServidor,
  ligarCaixa,
  type PedidoDeLigacao,
} from "./ligacao.js";

const LIGACAO = {
  estacaoId: "018f3a2b-7c1d-7e4f-8a9b-000000000002",
  nome: "Caixa 2",
  credencial: "credencial-so-deste-caixa",
  segredo: "segredo-da-tela-com-o-agente",
};

let pasta: string;
let arquivo: string;

beforeEach(() => {
  pasta = mkdtempSync(join(tmpdir(), "erp-ligacao-"));
  arquivo = join(pasta, "config.json");
});

afterEach(() => {
  rmSync(pasta, { recursive: true, force: true });
});

const responder = (corpo: unknown, status = 200) =>
  vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(corpo), { status })),
  );

const ligar = async (extras: Partial<PedidoDeLigacao> = {}) =>
  ligarCaixa({
    servidor: "BALCAO-PC",
    codigo: "ABCD-2345",
    pasta,
    porta: 3000,
    buscar: responder(LIGACAO),
    ...extras,
  });

describe("ligar um computador novo", () => {
  it("🔑 troca o código pela chave e grava uma configuração que o Agente aceita", async () => {
    const buscar = responder(LIGACAO);

    expect(await ligar({ buscar })).toEqual({ ligado: "Caixa 2" });

    expect(buscar.mock.calls[0]?.[0]).toBe("http://balcao-pc:3000/api/estacoes/ligacao");
    expect(buscar.mock.calls[0]?.[1]?.body).toBe('{"codigo":"ABCD-2345"}');
    expect(carregarConfiguracao(arquivo)).toMatchObject({
      api: "http://balcao-pc:3000",
      segredo: LIGACAO.segredo,
      credencial: LIGACAO.credencial,
      origensPermitidas: ["http://localhost:3000", "http://127.0.0.1:3000"],
      tela: { porta: 3000, estacaoId: LIGACAO.estacaoId, nome: "Caixa 2" },
    });
    expect(readdirSync(pasta)).toEqual(["config.json"]);
  });

  it.each([
    ["CODIGO_RECUSADO", { erro: { codigo: "CODIGO_DE_LIGACAO_INVALIDO" } }, 422],
    ["TENTATIVAS_DEMAIS", { erro: { codigo: "X" } }, 429],
    ["SERVIDOR_ANTIGO", { erro: { codigo: "ROTA_NAO_ENCONTRADA" } }, 404],
    ["SERVIDOR_ANTIGO", { outro: "programa" }, 200],
  ] as const)("🔑 %s: diz o que houve e não grava nada", async (falha, corpo, status) => {
    expect(await ligar({ buscar: responder(corpo, status) })).toEqual({ falha });
    expect(readdirSync(pasta)).toEqual([]);
  });

  it("servidor que não responde, resposta que não é do sistema e endereço sem sentido", async () => {
    const fora = vi.fn(() => Promise.reject(new TypeError("fetch failed")));
    const pagina = vi.fn(() => Promise.resolve(new Response("<html>")));

    expect(await ligar({ buscar: fora })).toEqual({ falha: "SEM_SERVIDOR" });
    expect(await ligar({ buscar: pagina })).toEqual({ falha: "SERVIDOR_ANTIGO" });
    expect(await ligar({ servidor: "http://" })).toEqual({ falha: "ENDERECO_INVALIDO" });
    expect(await ligar({ servidor: "", codigo: "" })).toEqual({ falha: "SEM_LIGACAO" });
    expect(await ligar({ codigo: " " })).toEqual({ falha: "SEM_LIGACAO" });
  });

  it("cada falha tem o seu código de saída", () => {
    const codigos = Object.values(CODIGOS_DE_SAIDA);
    expect(new Set(codigos).size).toBe(codigos.length);
  });
});

describe("rodar o instalador de novo", () => {
  const naoPodeChamar = vi.fn(() => Promise.reject(new Error("não era para perguntar")));

  it("🔑 sem código, mantém a ligação e a impressora — até com o servidor desligado", async () => {
    await ligar();
    const impressora = { tipo: "REDE", host: "192.168.0.50" };
    const gravada = JSON.parse(readFileSync(arquivo, "utf8")) as object;
    writeFileSync(arquivo, JSON.stringify({ ...gravada, impressora, colunas: 32 }));

    const resultado = await ligar({ servidor: "", codigo: "", buscar: naoPodeChamar });

    expect(resultado).toEqual({ ligado: "Caixa 2" });
    expect(carregarConfiguracao(arquivo)).toMatchObject({
      api: "http://balcao-pc:3000",
      credencial: LIGACAO.credencial,
      impressora,
      colunas: 32,
    });
  });

  it("🔑 o servidor que mudou de nome não exige código novo", async () => {
    await ligar();

    await ligar({ servidor: "SERVIDOR-NOVO", codigo: "", buscar: naoPodeChamar });

    expect(carregarConfiguracao(arquivo)).toMatchObject({
      api: "http://servidor-novo:3000",
      tela: { estacaoId: LIGACAO.estacaoId },
    });
  });

  it("🔑 código recusado deixa o caixa como estava", async () => {
    await ligar();
    const antes = readFileSync(arquivo, "utf8");

    await ligar({
      buscar: responder({ erro: { codigo: "CODIGO_DE_LIGACAO_INVALIDO" } }, 422),
    });

    expect(readFileSync(arquivo, "utf8")).toBe(antes);
  });

  it("🔑 arquivo ilegível pede código, e fica guardado para a impressora não se perder", async () => {
    writeFileSync(arquivo, "{ quebrado");

    expect(await ligar({ codigo: "" })).toEqual({ falha: "SEM_LIGACAO" });
    expect(await ligar()).toEqual({ ligado: "Caixa 2" });
    expect(readFileSync(join(pasta, "config-anterior.json"), "utf8")).toBe("{ quebrado");
  });

  it("o Agente do computador do servidor não é um caixa ligado", async () => {
    writeFileSync(arquivo, JSON.stringify({ ...LIGACAO, api: "http://127.0.0.1:3000" }));

    expect(await ligar({ codigo: "" })).toEqual({ falha: "SEM_LIGACAO" });
  });
});

describe("conferir que a tela abre", () => {
  async function comPrograma(responder: RequestListener): Promise<boolean> {
    const programa = createServer(responder);
    await new Promise<void>((pronto) => programa.listen(0, "localhost", pronto));
    await ligar({ porta: (programa.address() as AddressInfo).port });

    try {
      return await conferirTela({ pasta, tentativas: 3, intervaloMs: 5 });
    } finally {
      programa.closeAllConnections();
      programa.close();
    }
  }

  it("🔑 espera o serviço subir, e reconhece o próprio caixa", async () => {
    let pedidos = 0;

    const abriu = await comPrograma((_pedido, resposta) => {
      pedidos += 1;
      resposta.end(pedidos < 3 ? "subindo" : JSON.stringify({ id: LIGACAO.estacaoId }));
    });

    expect(abriu).toBe(true);
  });

  it("🔑 outro programa na mesma porta não passa pela tela do caixa", async () => {
    expect(await comPrograma((_pedido, resposta) => resposta.end("{}"))).toBe(false);
  });

  it("no computador do servidor não há tela a conferir", async () => {
    writeFileSync(arquivo, "{}");
    expect(await conferirTela({ pasta, tentativas: 1, intervaloMs: 1 })).toBe(false);
  });
});

it.each([
  ["BALCAO-PC", "http://balcao-pc:3000"],
  [" 192.168.0.10:3001 ", "http://192.168.0.10:3001"],
  ["http://balcao-pc:3000/caixa", "http://balcao-pc:3000"],
  ["balcao-pc/caixa", "http://balcao-pc:3000"],
  ["HTTPS://loja", "http://loja:3000"],
  ["balcao pc:x", "http://balcao:3000"],
  ["\\\\BALCAO-PC\\", "http://balcao-pc:3000"],
  ["a:b", undefined],
  ["", undefined],
])("enderecoDoServidor(%j) é %j", (texto, esperado) => {
  expect(enderecoDoServidor(texto)).toBe(esperado);
});
