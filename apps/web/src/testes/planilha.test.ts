import { describe, expect, it } from "vitest";

import { montarCsv } from "../planilha.js";

describe("planilha para o Excel brasileiro", () => {
  it("separa por ponto e vírgula e marca UTF-8, senão 'Pão' vira 'PÃ£o'", () => {
    expect(
      montarCsv([
        ["Produto", "Total"],
        ["Pão", "12,50"],
      ]),
    ).toBe("\uFEFFProduto;Total\r\nPão;12,50");
  });

  it("protege separador, aspas e quebra de linha dentro do texto", () => {
    expect(montarCsv([["a;b", 'cano 3/4"', "x\ny"]])).toBe(
      '\uFEFF"a;b";"cano 3/4""";"x\ny"',
    );
  });

  it("🔑 descrição digitada no cadastro não vira fórmula na máquina do contador", () => {
    expect(montarCsv([["=HYPERLINK(1)", "@SOMA", "+55", "-abc"]])).toBe(
      "\uFEFF'=HYPERLINK(1);'@SOMA;'+55;'-abc",
    );
  });

  it("prejuízo continua sendo número", () => {
    expect(montarCsv([["-5,00", -3]])).toBe("\uFEFF-5,00;-3");
  });
});
