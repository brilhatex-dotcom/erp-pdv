import { describe, expect, it } from "vitest";

import {
  classificacaoObrigatoriaDesde,
  combinacoesAceitas,
  modelosDePerfil,
  type RegimeAtendido,
  regimeAtendido,
} from "./tabelaNfce.js";

const HOJE = "2026-12-26";

describe("combinações aceitas na NFC-e", () => {
  it("🔑 substituição tributária só combina com os CFOP dela (rejeição 386)", () => {
    const simples = combinacoesAceitas("SIMPLES_NACIONAL", HOJE);

    expect(simples["500"]).toEqual(["5405", "5656", "5667"]);
    expect(simples["102"]).not.toContain("5405");
  });

  it("🔑 MEI só usa CSOSN 102 e 300, e só o CFOP 5102 (rejeições 782 e 337)", () => {
    expect(combinacoesAceitas("MEI", HOJE)).toEqual({ "102": ["5102"], "300": ["5102"] });
  });

  it("com o relógio atrasado, responde com a regra mais antiga em vez de quebrar", () => {
    expect(combinacoesAceitas("MEI", "2001-01-01")["102"]).toEqual(["5102"]);
  });
});

describe("classificação da reforma", () => {
  it("o Simples tem data para começar; o MEI não informa", () => {
    expect(classificacaoObrigatoriaDesde("SIMPLES_NACIONAL", HOJE)).toBe("2027-03-01");
    expect(classificacaoObrigatoriaDesde("MEI", HOJE)).toBeUndefined();
  });
});

describe("modelos de regra", () => {
  it.each<RegimeAtendido>(["SIMPLES_NACIONAL", "MEI"])(
    "🔑 todo modelo do %s passa na própria tabela",
    (regime) => {
      const aceitas = combinacoesAceitas(regime, HOJE);

      for (const modelo of modelosDePerfil(regime)) {
        expect(aceitas[modelo.situacaoIcms]).toContain(modelo.natureza);
      }
    },
  );
});

it("regime normal e excesso de sublimite ainda não são atendidos", () => {
  expect(regimeAtendido("MEI")).toBe(true);
  expect(regimeAtendido("SIMPLES_NACIONAL")).toBe(true);
  expect(regimeAtendido("REGIME_NORMAL")).toBe(false);
  expect(regimeAtendido("SIMPLES_EXCESSO_SUBLIMITE")).toBe(false);
});
