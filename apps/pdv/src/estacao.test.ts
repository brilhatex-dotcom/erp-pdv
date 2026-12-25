import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { identificadorDaEstacao, nomeDaEstacao, reconhecerEstacao } from "./estacao.js";

/**
 * A estação é o eixo de três regras de negócio: um caixa aberto por estação,
 * uma série fiscal por estação e o fechamento do dia por estação. Errar aqui não
 * dá erro na tela — dá conferência que não fecha e série fiscal duplicada.
 */

beforeEach(() => {
  globalThis.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("identificadorDaEstacao", () => {
  it("gera e guarda na primeira abertura", () => {
    const primeiro = identificadorDaEstacao();

    expect(primeiro).toMatch(/^[0-9a-f-]{36}$/);
    expect(globalThis.localStorage.getItem("erp.estacao")).toBe(primeiro);
  });

  it("🔑 repete o mesmo valor nas próximas", () => {
    // Identificador novo a cada carregamento faria o servidor ver uma estação
    // nova por venda: nenhum caixa aberto encontrado, e conferência do dia
    // espalhada por dezenas de estações fantasmas.
    const primeiro = identificadorDaEstacao();

    expect(identificadorDaEstacao()).toBe(primeiro);
    expect(identificadorDaEstacao()).toBe(primeiro);
  });

  it("substitui valor vazio guardado por engano", () => {
    globalThis.localStorage.setItem("erp.estacao", "");

    const gerado = identificadorDaEstacao();

    expect(gerado).not.toBe("");
    expect(globalThis.localStorage.getItem("erp.estacao")).toBe(gerado);
  });

  it("🔑 funciona sem `crypto.randomUUID` — o segundo computador abre o sistema por HTTP", () => {
    // `crypto.randomUUID` só existe em HTTPS ou localhost. Sem esta estação, o
    // caixa nem monta: a tela quebrava logo depois do login.
    const verdadeiro = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: (bytes: Uint8Array) => verdadeiro.getRandomValues(bytes),
    });

    const gerada = identificadorDaEstacao();

    expect(gerada).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(globalThis.localStorage.getItem("erp.estacao")).toBe(gerada);
  });
});

describe("reconhecerEstacao", () => {
  const CAIXA_2 = { id: "018f3a2b-7c1d-7e4f-8a9b-000000000002", nome: "Caixa 2" };
  const responder = (corpo: unknown, status = 200): typeof fetch =>
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(corpo), { status })));

  it("🔑 no segundo caixa vale o que a retaguarda deu a ele, e não o sorteado", async () => {
    identificadorDaEstacao();

    await reconhecerEstacao(responder(CAIXA_2));

    expect(identificadorDaEstacao()).toBe(CAIXA_2.id);
    expect(nomeDaEstacao()).toBe("Caixa 2");
  });

  it("🔑 no computador do servidor não existe a quem perguntar, e nada muda", async () => {
    const antes = identificadorDaEstacao();

    await reconhecerEstacao(responder({ erro: {} }, 404));

    expect(identificadorDaEstacao()).toBe(antes);
    expect(nomeDaEstacao()).toBeUndefined();
  });

  it("sem resposta, ou com uma sem pé nem cabeça, vale o que já se sabia", async () => {
    await reconhecerEstacao(responder(CAIXA_2));

    await reconhecerEstacao(vi.fn(() => Promise.reject(new TypeError("Failed"))));
    await reconhecerEstacao(responder({ id: 7 }));

    expect(identificadorDaEstacao()).toBe(CAIXA_2.id);
  });
});
