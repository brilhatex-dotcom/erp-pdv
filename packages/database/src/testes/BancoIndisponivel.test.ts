import { ok } from "@erp/domain";
import { describe, expect, it } from "vitest";

import { bancoIndisponivel } from "../bancoIndisponivel.js";
import { criarPrismaClient } from "../cliente.js";
import { UnitOfWorkPrisma } from "../UnitOfWorkPrisma.js";

describe("bancoIndisponivel", () => {
  it("reconhece o banco que não respondeu", () => {
    expect(bancoIndisponivel({ name: "PrismaClientInitializationError" })).toBe(true);
    expect(bancoIndisponivel({ code: "P1001" })).toBe(true);
    expect(bancoIndisponivel({ code: "P2028" })).toBe(true);
  });

  it("🔑 erro de dado não é queda — mudar de caminho não resolveria", () => {
    for (const causa of [{ code: "P2002" }, { code: 1 }, new Error("x"), "x", null]) {
      expect(bancoIndisponivel(causa)).toBe(false);
    }
  });
});

describe("a transação com o banco fora do ar", () => {
  it("🔑 diz que o banco caiu, e não que a operação foi recusada", async () => {
    // É o que separa "a venda espera na fila" de "a venda foi recusada".
    const prisma = criarPrismaClient({
      urlBanco: "postgresql://erp:x@127.0.0.1:1/nenhum?connect_timeout=2",
    });

    const resultado = await new UnitOfWorkPrisma(prisma).transacao(() =>
      Promise.resolve(ok(undefined)),
    );

    expect(resultado.isErr() && resultado.error.codigo).toBe("BANCO_INDISPONIVEL");
  });
});
