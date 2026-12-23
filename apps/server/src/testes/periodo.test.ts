import { describe, expect, it } from "vitest";

import {
  diaCivil,
  inicioDoDia,
  interpretarPeriodo,
  meioDiaCivil,
  periodosDoPainel,
} from "../http/periodo.js";

const BRASILIA = "America/Sao_Paulo";

/** 22h30 do dia 10 em Brasília — já é dia 11 em UTC. */
const NOITE = new Date("2026-08-11T01:30:00.000Z");

describe("dia da loja", () => {
  it("🔑 depois das 21h ainda é hoje", () => {
    expect(diaCivil(NOITE, BRASILIA)).toBe("2026-08-10");
  });

  it("cada fuso do Brasil tem a sua meia-noite", () => {
    expect(inicioDoDia("2026-08-10", BRASILIA).toISOString()).toBe(
      "2026-08-10T03:00:00.000Z",
    );
    expect(inicioDoDia("2026-08-10", "America/Manaus").toISOString()).toBe(
      "2026-08-10T04:00:00.000Z",
    );
    expect(inicioDoDia("2026-08-10", "America/Rio_Branco").toISOString()).toBe(
      "2026-08-10T05:00:00.000Z",
    );
  });

  it("acerta o dia da virada do horário de verão", () => {
    // Nova York adianta às 2h de 08/03/2026: a meia-noite ainda é do fuso antigo.
    expect(inicioDoDia("2026-03-08", "America/New_York").toISOString()).toBe(
      "2026-03-08T05:00:00.000Z",
    );
    expect(inicioDoDia("2026-03-09", "America/New_York").toISOString()).toBe(
      "2026-03-09T04:00:00.000Z",
    );
  });

  it("🔑 conta que vence hoje não vence às 21h", () => {
    expect(meioDiaCivil(NOITE, BRASILIA).toISOString()).toBe("2026-08-10T12:00:00.000Z");
  });
});

describe("interpretarPeriodo", () => {
  it("sem datas, é o dia de hoje na loja", () => {
    expect(interpretarPeriodo({}, NOITE, BRASILIA)).toEqual({
      primeiroDia: "2026-08-10",
      ultimoDia: "2026-08-10",
      de: new Date("2026-08-10T03:00:00.000Z"),
      ate: new Date("2026-08-11T03:00:00.000Z"),
    });
  });

  it("uma data só vale para o dia dela, venha de que lado vier", () => {
    for (const pedido of [{ de: "2026-08-01" }, { ate: "2026-08-01" }]) {
      expect(interpretarPeriodo(pedido, NOITE, BRASILIA)).toMatchObject({
        primeiroDia: "2026-08-01",
        ultimoDia: "2026-08-01",
      });
    }
  });

  it("🔑 período invertido é recusado, e não vira 'não vendeu nada'", () => {
    expect(
      interpretarPeriodo({ de: "2026-08-02", ate: "2026-08-01" }, NOITE, BRASILIA),
    ).toBeUndefined();
  });

  it("um ano passa; mais que isso, não", () => {
    expect(
      interpretarPeriodo({ de: "2028-01-01", ate: "2028-12-31" }, NOITE, BRASILIA),
    ).toBeDefined();
    expect(
      interpretarPeriodo({ de: "2026-01-01", ate: "2027-01-02" }, NOITE, BRASILIA),
    ).toBeUndefined();
  });
});

describe("periodosDoPainel", () => {
  it("🔑 às 22h30 ainda é o dia 10, e compara com a segunda passada até 22h30", () => {
    const periodos = periodosDoPainel(NOITE, BRASILIA);

    expect(periodos.hoje).toEqual({
      de: new Date("2026-08-10T03:00:00.000Z"),
      ate: new Date("2026-08-11T03:00:00.000Z"),
    });
    expect(periodos.semanaPassada).toEqual({
      de: new Date("2026-08-03T03:00:00.000Z"),
      ate: new Date("2026-08-04T01:30:00.000Z"),
    });
    expect(periodos.mesPassado).toEqual({
      de: new Date("2026-07-01T03:00:00.000Z"),
      ate: new Date("2026-07-11T01:30:00.000Z"),
    });
    expect(periodos.dias).toHaveLength(14);
    expect(periodos.dias[0]).toBe("2026-07-28");
    expect(periodos.dias.at(-1)).toBe("2026-08-10");
    expect(periodos.inicioDoGrafico).toEqual(new Date("2026-07-28T03:00:00.000Z"));
  });

  it("🔑 dia 31 de março compara com fevereiro inteiro, sem invadir março", () => {
    const { mes, mesPassado } = periodosDoPainel(
      new Date("2026-03-31T15:00:00.000Z"),
      BRASILIA,
    );

    expect(mesPassado.de).toEqual(new Date("2026-02-01T03:00:00.000Z"));
    expect(mesPassado.ate).toEqual(mes.de);
  });

  it("janeiro compara com dezembro do ano anterior", () => {
    const { mesPassado } = periodosDoPainel(
      new Date("2027-01-05T15:00:00.000Z"),
      BRASILIA,
    );

    expect(mesPassado).toEqual({
      de: new Date("2026-12-01T03:00:00.000Z"),
      ate: new Date("2026-12-05T15:00:00.000Z"),
    });
  });
});
