import { describe, expect, it } from "vitest";

import { conteudoDaConfiguracao, lerObjeto } from "./configuracao.js";

const DADOS = {
  api: "http://balcao-pc:3000",
  segredo: "segredo",
  credencial: "credencial",
  pasta: "C:\\ProgramData\\ERP PDV\\agente",
  origens: ["http://localhost:3000"],
};

const gravado = (extras: Partial<Parameters<typeof conteudoDaConfiguracao>[0]> = {}) => {
  const { conteudo, anteriorIlegivel } = conteudoDaConfiguracao({ ...DADOS, ...extras });

  return { anteriorIlegivel, lido: JSON.parse(conteudo) as Record<string, unknown> };
};

describe("conteudoDaConfiguracao", () => {
  it("no servidor da loja não há tela a entregar, e a impressora começa desligada", () => {
    const { lido, anteriorIlegivel } = gravado();

    expect(anteriorIlegivel).toBe(false);
    expect(lido).toEqual({
      api: "http://balcao-pc:3000",
      segredo: "segredo",
      credencial: "credencial",
      pastaDados: "C:/ProgramData/ERP PDV/agente",
      origensPermitidas: ["http://localhost:3000"],
      impressora: { tipo: "NENHUMA" },
      colunas: 48,
    });
  });

  it("no segundo caixa, diz qual ele é", () => {
    const tela = { porta: 3000, estacaoId: "id", nome: "Caixa 2" };

    expect(gravado({ tela }).lido["tela"]).toEqual(tela);
  });

  it("🔑 a impressora que o técnico apontou sobrevive à reinstalação", () => {
    const impressora = { tipo: "REDE", endereco: "192.168.0.50" };
    const anterior = `\uFEFF${JSON.stringify({ impressora, colunas: 32, api: "velho" })}`;

    const { lido, anteriorIlegivel } = gravado({ anterior });

    expect(lido).toMatchObject({ impressora, colunas: 32, api: DADOS.api });
    expect(anteriorIlegivel).toBe(false);
  });

  it("🔑 arquivo estragado é avisado, para ninguém escrever por cima sem guardar", () => {
    for (const anterior of ["{ quebrado", "7", "null"]) {
      expect(gravado({ anterior }).anteriorIlegivel).toBe(true);
    }
  });
});

it("lerObjeto não inventa um objeto do que não existe", () => {
  expect(lerObjeto(undefined)).toBeUndefined();
});
