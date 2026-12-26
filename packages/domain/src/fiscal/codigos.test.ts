import { describe, expect, it } from "vitest";

import type { Result } from "../shared/Result.js";
import { CEST, ehOrigemMercadoria, NCM } from "./codigos.js";

function erroDe<E>(resultado: Result<unknown, E>): E {
  if (resultado.isOk()) throw new Error("era para falhar");
  return resultado.error;
}

describe("NCM", () => {
  it("aceita com ou sem pontos, como vem na nota do fornecedor", () => {
    const comPontos = NCM.criar(" 2202.10.00 ").unwrap();

    expect(comPontos.valor).toBe("22021000");
    expect(comPontos.formatar()).toBe("2202.10.00");
    expect(comPontos.equals(NCM.criar("22021000").unwrap())).toBe(true);
    expect(comPontos.equals(NCM.criar("22029900").unwrap())).toBe(false);
  });

  it.each(["", "2202", "220210000", "abc", "00000000"])("recusa %j", (bruto) => {
    expect(erroDe(NCM.criar(bruto)).codigo).toBe("NCM_INVALIDO");
  });
});

describe("CEST", () => {
  it("aceita com ou sem pontos", () => {
    const cest = CEST.criar("03.011.00").unwrap();

    expect(cest.valor).toBe("0301100");
    expect(cest.formatar()).toBe("03.011.00");
    expect(cest.equals(CEST.criar("0301100").unwrap())).toBe(true);
    expect(cest.equals(CEST.criar("0301200").unwrap())).toBe(false);
  });

  it.each(["", "030110", "03011000", "0000000"])("recusa %j", (bruto) => {
    expect(erroDe(CEST.criar(bruto)).codigo).toBe("CEST_INVALIDO");
  });
});

describe("origem da mercadoria", () => {
  it("vai de 0 a 8", () => {
    expect(["0", "8"].every(ehOrigemMercadoria)).toBe(true);
    expect(["9", "", "toString"].some(ehOrigemMercadoria)).toBe(false);
  });
});
