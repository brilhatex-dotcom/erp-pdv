import { describe, expect, it } from "vitest";

import { ATALHOS, diaLocal, formatarDia } from "../periodo.js";

function atalho(rotulo: string, hoje: Date) {
  return ATALHOS.find((atual) => atual.rotulo === rotulo)?.periodo(hoje);
}

describe("períodos prontos", () => {
  it("🔑 às 23h ainda é hoje", () => {
    expect(diaLocal(new Date(2026, 7, 10, 23, 30))).toBe("2026-08-10");
  });

  it("ontem de primeiro de janeiro é no ano passado", () => {
    expect(atalho("Ontem", new Date(2027, 0, 1))).toEqual({
      de: "2026-12-31",
      ate: "2026-12-31",
    });
  });

  it("os últimos sete dias incluem hoje", () => {
    expect(atalho("Últimos 7 dias", new Date(2026, 2, 3))).toEqual({
      de: "2026-02-25",
      ate: "2026-03-03",
    });
  });

  it("este mês vai do dia primeiro até hoje", () => {
    expect(atalho("Este mês", new Date(2026, 7, 10))).toEqual({
      de: "2026-08-01",
      ate: "2026-08-10",
    });
  });

  it("🔑 mês passado termina no dia certo, inclusive em fevereiro bissexto", () => {
    expect(atalho("Mês passado", new Date(2028, 2, 31))).toEqual({
      de: "2028-02-01",
      ate: "2028-02-29",
    });
    expect(atalho("Mês passado", new Date(2027, 0, 15))).toEqual({
      de: "2026-12-01",
      ate: "2026-12-31",
    });
  });

  it("escreve o dia como se lê no Brasil", () => {
    expect(formatarDia("2026-08-01")).toBe("01/08/2026");
  });
});
