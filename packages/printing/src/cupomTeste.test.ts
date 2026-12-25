import { describe, expect, it } from "vitest";

import { montarCupomDeTeste } from "./cupomTeste.js";
import { comoTexto, previsualizar } from "./previsualizacao.js";

const QUANDO = new Date("2026-12-25T14:05:00");

describe("Cupom de teste", () => {
  it.each([48, 32])("🔑 a linha cheia mede o papel de %i colunas", (colunas) => {
    const { linhas, cortouPapel, abriuGaveta, comandosDesconhecidos } = previsualizar(
      montarCupomDeTeste({ colunas, quando: QUANDO }),
    );
    const textos = linhas.map(({ texto }) => texto);

    expect(textos).toContain("=".repeat(colunas));
    expect(Math.max(...textos.map((texto) => texto.length))).toBe(colunas);
    expect(cortouPapel).toBe(true);
    // A gaveta tem botão próprio: abrir junto confundiria o que se testou.
    expect(abriuGaveta).toBe(false);
    expect(comandosDesconhecidos).toEqual([]);
  });

  it("leva acentos, a data e o aviso de que não é documento fiscal", () => {
    const texto = comoTexto(montarCupomDeTeste({ colunas: 48, quando: QUANDO }));

    expect(texto).toContain("ação, pão, café");
    expect(texto).toContain("25/12/2026 14:05");
    expect(texto).toContain("NÃO É DOCUMENTO FISCAL");
  });

  it("sem acentos, quando a impressora não os entende", () => {
    const texto = comoTexto(
      montarCupomDeTeste({ colunas: 48, quando: QUANDO, semAcentos: true }),
    );

    expect(texto).toContain("acao, pao, cafe");
  });
});
