import { describe, expect, it } from "vitest";

import { Identificador } from "../shared/Identificador.js";

import { EstacaoDeCaixa, TAMANHO_MAXIMO_NOME_ESTACAO } from "./EstacaoDeCaixa.js";

const AGORA = new Date("2026-12-25T12:00:00.000Z");
const daquiA = (minutos: number): Date => new Date(AGORA.getTime() + minutos * 60_000);
const ID = Identificador.criar("018f3a2b-7c1d-7e4f-8a9b-000000000002").unwrap();

const nova = (nome = "Caixa 2"): EstacaoDeCaixa =>
  EstacaoDeCaixa.criar({ id: ID, nome, criadaEm: AGORA }).unwrap();

function ligada(): EstacaoDeCaixa {
  const estacao = nova();
  estacao.oferecerCodigo("codigo", AGORA);
  estacao.ligar("chave", AGORA).unwrap();

  return estacao;
}

describe("o nome do caixa", () => {
  it("é arrumado, e recusado quando não diz nada ou não cabe na tela", () => {
    expect(nova("  Caixa   2 ").nome).toBe("Caixa 2");

    for (const nome of ["", "   ", "x".repeat(TAMANHO_MAXIMO_NOME_ESTACAO + 1)]) {
      const criada = EstacaoDeCaixa.criar({ id: ID, nome, criadaEm: AGORA });
      expect(criada.isErr() && criada.error.codigo).toBe("NOME_DE_CAIXA_INVALIDO");
    }
  });
});

it("volta do banco como foi, inclusive o último sinal", () => {
  const dados = {
    id: ID,
    nome: "Caixa 2",
    criadaEm: AGORA,
    codigo: { resumo: "codigo", expiraEm: daquiA(10) },
    credencial: "chave",
    ligadaEm: AGORA,
    desligadaEm: undefined,
    vistaEm: daquiA(3),
  };

  const estacao = EstacaoDeCaixa.reconstituir(dados);

  expect(estacao.vistaEm).toEqual(daquiA(3));
  expect(estacao.criadaEm).toEqual(AGORA);
  expect(estacao.codigo).toEqual(dados.codigo);
});

describe("ligar um caixa", () => {
  it("nasce aguardando, e o código a liga", () => {
    const estacao = nova();
    expect(estacao.situacao).toBe("AGUARDANDO");
    expect(estacao.oferecerCodigo("codigo", AGORA)).toEqual(daquiA(10));

    expect(estacao.ligar("chave", daquiA(9)).isOk()).toBe(true);

    expect(estacao.situacao).toBe("LIGADA");
    expect(estacao.credencial).toBe("chave");
    expect(estacao.ligadaEm).toEqual(daquiA(9));
  });

  it("🔑 o código serve uma vez só", () => {
    const estacao = ligada();

    const segunda = estacao.ligar("outra chave", AGORA);

    expect(segunda.isErr() && segunda.error.codigo).toBe("CODIGO_DE_LIGACAO_INVALIDO");
    expect(estacao.credencial).toBe("chave");
  });

  it("🔑 o código vence no minuto dez, em ponto", () => {
    const estacao = nova();
    estacao.oferecerCodigo("codigo", AGORA);

    expect(estacao.ligar("chave", daquiA(10)).isErr()).toBe(true);
    expect(estacao.situacao).toBe("AGUARDANDO");
  });

  it("sem código nenhum, não liga", () => {
    expect(nova().ligar("chave", AGORA).isErr()).toBe(true);
  });
});

describe("trocar e desligar", () => {
  it("🔑 pedir um código novo não derruba o caixa que está vendendo", () => {
    const estacao = ligada();

    estacao.oferecerCodigo("codigo novo", AGORA);

    expect(estacao.situacao).toBe("LIGADA");
    expect(estacao.credencial).toBe("chave");
  });

  it("🔑 o computador novo assume o mesmo caixa, e a chave do antigo deixa de valer", () => {
    const estacao = ligada();
    estacao.oferecerCodigo("codigo novo", AGORA);

    estacao.ligar("chave nova", AGORA).unwrap();

    expect(estacao.id.equals(ID)).toBe(true);
    expect(estacao.credencial).toBe("chave nova");
  });

  it("🔑 desligada, não sobra chave nem código que a religue sozinha", () => {
    const estacao = ligada();
    estacao.oferecerCodigo("codigo novo", AGORA);

    estacao.desligar(daquiA(1));

    expect(estacao.situacao).toBe("DESLIGADA");
    expect(estacao.desligadaEm).toEqual(daquiA(1));
    expect(estacao.credencial).toBeUndefined();
    expect(estacao.ligar("chave", daquiA(1)).isErr()).toBe(true);
  });

  it("volta a ser ligada com um código novo", () => {
    const estacao = ligada();
    estacao.desligar(AGORA);
    estacao.oferecerCodigo("codigo", AGORA);

    estacao.ligar("chave", AGORA).unwrap();

    expect(estacao.situacao).toBe("LIGADA");
    expect(estacao.desligadaEm).toBeUndefined();
  });
});

it("fica sem sinal depois de alguns minutos calada, e só enquanto ligada", () => {
  const vista = (vistaEm: Date | undefined, credencial: string | undefined = "chave") =>
    EstacaoDeCaixa.reconstituir({
      id: ID,
      nome: "Caixa 2",
      criadaEm: AGORA,
      codigo: undefined,
      credencial,
      ligadaEm: AGORA,
      desligadaEm: undefined,
      vistaEm,
    });

  expect(vista(AGORA).semSinal(daquiA(5))).toBe(false);
  expect(vista(AGORA).semSinal(daquiA(6))).toBe(true);
  expect(vista(undefined).semSinal(AGORA)).toBe(true);
  expect(nova().semSinal(daquiA(60))).toBe(false);
});
