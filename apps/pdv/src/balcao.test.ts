import { ClienteAgente } from "@erp/agente-contrato";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  agente,
  definirAgenteParaTeste,
  definirSegredoDoAgente,
  esquecerAgente,
} from "./balcao.js";

/**
 * A descoberta do Agente Local.
 *
 * A promessa deste arquivo é uma só: **ausência de Agente não é erro.** Em
 * desenvolvimento, em tablet, ou antes de o serviço subir, a tela continua
 * vendendo contra o servidor da loja — perde contingência e impressão, não a
 * venda (princípio 1).
 */

beforeEach(() => {
  esquecerAgente();
});

/** O cliente guarda o `fetch` ao nascer: o segredo vem depois do dublê. */
function comAgente(...respostas: readonly boolean[]) {
  const buscar = vi.spyOn(globalThis, "fetch");
  buscar.mockImplementation(() => {
    const noAr = respostas[Math.min(buscar.mock.calls.length, respostas.length) - 1];
    return noAr === true
      ? Promise.resolve(new Response(JSON.stringify({ estado: "ok" })))
      : Promise.reject(new TypeError("conexão recusada"));
  });
  definirSegredoDoAgente("segredo-1");

  return buscar;
}

afterEach(() => {
  definirAgenteParaTeste(undefined);
  vi.restoreAllMocks();
});

describe("descoberta", () => {
  it("🔑 sem Agente respondendo, a tela recebe undefined em vez de erro", async () => {
    comAgente(false);

    await expect(agente()).resolves.toBeUndefined();
  });

  it("com Agente no ar, devolve o cliente", async () => {
    comAgente(true);

    await expect(agente()).resolves.toBeInstanceOf(ClienteAgente);
  });

  it("🔑 pergunta uma vez só, não a cada bipada", async () => {
    // Uma ida à rede local por item registrado seria latência somada ao caminho
    // mais quente do produto, para uma resposta que não muda no atendimento.
    const buscar = comAgente(true);

    await agente();
    await agente();
    await agente();

    expect(buscar).toHaveBeenCalledTimes(1);
  });

  it("trocar o segredo faz procurar de novo; repetir o mesmo, não", async () => {
    const buscar = comAgente(true);

    await agente();
    definirSegredoDoAgente("segredo-2");
    await agente();
    definirSegredoDoAgente("segredo-2");
    await agente();

    expect(buscar).toHaveBeenCalledTimes(2);
  });

  it("🔑 a tela que abriu antes do serviço o encontra depois, sem recarregar", async () => {
    // É o computador ligando de manhã. Guardar o "não há Agente" deixaria o
    // caixa o dia inteiro sem contingência, em silêncio.
    vi.useFakeTimers();
    comAgente(false, true);

    await expect(agente()).resolves.toBeUndefined();
    vi.advanceTimersByTime(11_000);
    await expect(agente()).resolves.toBeInstanceOf(ClienteAgente);

    vi.useRealTimers();
  });

  it("🔑 sem segredo não há Agente, e ninguém bate na porta dele", async () => {
    const buscar = comAgente(true);
    definirSegredoDoAgente(undefined);

    await expect(agente()).resolves.toBeUndefined();
    expect(buscar).not.toHaveBeenCalled();
  });
});

describe("substituição no teste", () => {
  it("o dublê instalado é o que a tela recebe", async () => {
    const duble = { estado: vi.fn() } as unknown as ClienteAgente;
    definirAgenteParaTeste(duble);

    await expect(agente()).resolves.toBe(duble);
  });

  it("instalar undefined simula estação sem Agente", async () => {
    definirAgenteParaTeste(undefined);

    await expect(agente()).resolves.toBeUndefined();
  });
});
