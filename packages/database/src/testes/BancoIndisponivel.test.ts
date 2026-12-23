import { describe, expect, it } from "vitest";

import { bancoIndisponivel } from "../bancoIndisponivel.js";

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
