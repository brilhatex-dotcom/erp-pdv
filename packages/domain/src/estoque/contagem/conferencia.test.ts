import { describe, expect, it } from "vitest";

import { Identificador } from "../../shared/Identificador.js";
import { Dinheiro } from "../../valores/Dinheiro.js";
import { Quantidade } from "../../valores/Quantidade.js";
import { efeitoDoTipo, type TipoMovimento } from "../TipoMovimento.js";

import {
  conferirProduto,
  custoParaValorar,
  inicioDaConferencia,
  maioresPerdasPrimeiro,
  type MovimentoConferido,
  resumirDiferencas,
  valorDaDiferenca,
} from "./conferencia.js";
import { LancamentoDeContagem } from "./LancamentoDeContagem.js";

const id = (final: number): Identificador =>
  Identificador.criar(
    `018f3a2b-7c1d-7e4f-8a9b-${String(final).padStart(12, "0")}`,
  ).unwrap();

/** Hora da loja, em Brasília, no dia da contagem. */
const as = (hora: number, minuto = 0): Date =>
  new Date(Date.UTC(2026, 11, 25, hora + 3, minuto));

const contou = (quantas: number, contadoEm: Date): LancamentoDeContagem => {
  const quantidade = Quantidade.de(String(quantas), "UN").unwrap();
  return LancamentoDeContagem.contar({
    id: id(1),
    contagemId: id(2),
    produtoId: id(3),
    quantidade,
    informada: quantidade,
    contadoEm,
    registradoEm: contadoEm,
    usuarioId: id(4),
  }).unwrap();
};

const mexeu = (
  tipo: TipoMovimento,
  quantas: number,
  ocorridoEm: Date,
  sobre: Partial<MovimentoConferido> = {},
): MovimentoConferido => ({
  tipo,
  delta: BigInt(quantas) * 1000n * efeitoDoTipo(tipo),
  origem: { tipo: "VENDA" },
  ocorridoEm,
  registradoEm: ocorridoEm,
  ...sobre,
});

/** A nota de hoje: data sem hora, que vira meio-dia de Greenwich. */
const nota = (lancadaEm: Date, dia = as(9)): MovimentoConferido =>
  mexeu("ENTRADA", 24, dia, {
    origem: { tipo: "COMPRA", documentoId: id(70) },
    registradoEm: lancadaEm,
  });

const conferir = (
  lancamentos: readonly LancamentoDeContagem[],
  saldo: number,
  movimentos: readonly MovimentoConferido[] = [],
): unknown => {
  const resultado = conferirProduto({
    lancamentos,
    saldo: BigInt(saldo) * 1000n,
    movimentos,
  });

  return resultado.situacao === "CONFERIDO"
    ? {
        esperado: Number(resultado.esperado) / 1000,
        diferenca: Number(resultado.diferenca) / 1000,
      }
    : resultado.motivo;
};

describe("a diferença é a da hora em que se contou", () => {
  it("20 no sistema, 18 às 10h, mais 3 vendidos depois: faltam 2", () => {
    const vendas = [mexeu("SAIDA", 1, as(11)), mexeu("SAIDA", 2, as(16))];

    expect(conferir([contou(18, as(10))], 17, vendas)).toEqual({
      esperado: 20,
      diferenca: -2,
    });
  });

  it("o que saiu até a hora da contagem já estava fora da prateleira", () => {
    expect(conferir([contou(18, as(10))], 18, [mexeu("SAIDA", 2, as(10))])).toEqual({
      esperado: 18,
      diferenca: 0,
    });
  });

  it("a venda sem conexão entra pela hora em que aconteceu, e não pela da entrega", () => {
    const antes = mexeu("SAIDA", 2, as(9, 30), { registradoEm: as(15) });
    const depois = mexeu("SAIDA", 1, as(10, 30), { registradoEm: as(15) });

    expect(conferir([contou(18, as(10))], 17, [antes, depois])).toEqual({
      esperado: 18,
      diferenca: 0,
    });
  });

  it("devolução, perda e estorno depois da contagem também são desfeitos", () => {
    const movimentos = [
      mexeu("DEVOLUCAO_CLIENTE", 1, as(11)),
      mexeu("ESTORNO_VENDA", 2, as(12)),
      mexeu("PERDA", 4, as(13)),
    ];

    expect(conferir([contou(10, as(10))], 9, movimentos)).toEqual({
      esperado: 10,
      diferenca: 0,
    });
  });

  it("acha a sobra, e conta a partir de um saldo negativo", () => {
    expect(conferir([contou(5, as(10))], -3)).toEqual({ esperado: -3, diferenca: 8 });
  });
});

describe("correção do saldo não é mercadoria andando", () => {
  it("um ajuste à mão depois da contagem não é aplicado de novo", () => {
    const ajuste = mexeu("AJUSTE_NEGATIVO", 2, as(11), { origem: { tipo: "MANUAL" } });

    expect(conferir([contou(18, as(10))], 18, [ajuste])).toEqual({
      esperado: 18,
      diferenca: 0,
    });
  });

  it("nem a nota lançada por engano antes da contagem e cancelada depois", () => {
    const estorno = mexeu("AJUSTE_NEGATIVO", 24, as(11), {
      origem: { tipo: "COMPRA", documentoId: id(70) },
    });

    expect(conferir([contou(10, as(10))], 10, [nota(as(8)), estorno])).toEqual({
      esperado: 10,
      diferenca: 0,
    });
  });

  it("nem a que foi lançada e cancelada depois da contagem", () => {
    const estorno = mexeu("AJUSTE_NEGATIVO", 24, as(12), {
      origem: { tipo: "COMPRA", documentoId: id(70) },
    });

    expect(conferir([contou(10, as(10))], 10, [nota(as(11)), estorno])).toEqual({
      esperado: 10,
      diferenca: 0,
    });
  });
});

describe("a nota de compra, que tem data e não tem hora", () => {
  it("de hoje, lançada antes da contagem: a mercadoria já estava lá", () => {
    // Contou às 8h, e a nota tem a hora de mentira das 9h: não é "depois".
    expect(conferir([contou(34, as(8))], 34, [nota(as(7))])).toEqual({
      esperado: 34,
      diferenca: 0,
    });
  });

  it("de hoje, lançada depois: não dá para saber se foi contada", () => {
    expect(conferir([contou(10, as(10))], 34, [nota(as(15))])).toBe("COMPRA_NO_DIA");
    expect(conferir([contou(10, as(0, 5))], 34, [nota(as(15))])).toBe("COMPRA_NO_DIA");
    expect(conferir([contou(10, as(23, 55))], 34, [nota(as(23, 58))])).toBe(
      "COMPRA_NO_DIA",
    );
  });

  it("de ontem estava na prateleira; de amanhã, não", () => {
    const ontem = new Date(as(9).getTime() - 24 * 60 * 60_000);
    const amanha = new Date(as(9).getTime() + 24 * 60 * 60_000);

    expect(conferir([contou(34, as(10))], 34, [nota(as(15), ontem)])).toEqual({
      esperado: 34,
      diferenca: 0,
    });
    expect(conferir([contou(10, as(10))], 34, [nota(amanha, amanha)])).toEqual({
      esperado: 10,
      diferenca: 0,
    });
  });

  it("entrada lançada à mão tem hora, e segue a regra das outras", () => {
    const entrada = mexeu("ENTRADA", 5, as(11), { origem: { tipo: "MANUAL" } });

    expect(conferir([contou(10, as(10))], 15, [entrada])).toEqual({
      esperado: 10,
      diferenca: 0,
    });
  });
});

describe("o mesmo produto contado em dois lugares", () => {
  const prateleira = contou(10, as(10));
  const deposito = contou(5, as(11));

  it("soma os lugares", () => {
    expect(conferir([deposito, prateleira], 16, [mexeu("SAIDA", 1, as(12))])).toEqual({
      esperado: 17,
      diferenca: -2,
    });
  });

  it("pede para recontar se saiu algum entre uma contagem e a outra", () => {
    const resultado = conferirProduto({
      lancamentos: [prateleira, deposito],
      saldo: 14_000n,
      movimentos: [mexeu("SAIDA", 1, as(10, 30))],
    });

    expect(resultado).toEqual({
      situacao: "RECONTAR",
      contado: 15_000n,
      motivo: "MEXEU_ENTRE_CONTAGENS",
    });
  });

  it("procura os movimentos desde um dia antes do primeiro", () => {
    expect(inicioDaConferencia([deposito, prateleira])).toEqual(
      new Date(as(10).getTime() - 24 * 60 * 60_000),
    );
    expect(inicioDaConferencia([])).toBeUndefined();
  });
});

describe("quanto vale a diferença", () => {
  const reais = (valor: string): Dinheiro => Dinheiro.deReais(valor).unwrap();

  it("usa o custo médio e, sem ele, o do cadastro", () => {
    expect(custoParaValorar(reais("4,00"), reais("5,00"))?.centavos).toBe(400n);
    expect(custoParaValorar(Dinheiro.zero(), reais("5,00"))?.centavos).toBe(500n);
    expect(valorDaDiferenca(-2_500n, reais("4,00"))?.centavos).toBe(-1000n);
  });

  it("custo não informado não vira prejuízo de R$ 0,00", () => {
    expect(custoParaValorar(Dinheiro.zero(), Dinheiro.zero())).toBeUndefined();
    expect(valorDaDiferenca(-2_000n, undefined)).toBeUndefined();
  });

  it("separa falta de sobra, e conta à parte o que não tem custo", () => {
    const resumo = resumirDiferencas([
      { diferenca: -2_000n, valor: reais("5,00").negar() },
      { diferenca: 1_000n, valor: reais("5,00") },
      { diferenca: -1_000n, valor: undefined },
      { diferenca: 0n, valor: undefined },
    ]);

    expect(resumo.comDiferenca).toBe(3);
    expect(resumo.falta.centavos).toBe(-500n);
    expect(resumo.sobra.centavos).toBe(500n);
    expect(resumo.semCusto).toBe(1);
  });

  it("põe o maior prejuízo em cima, e o sem custo entre as faltas e as sobras", () => {
    const [grande, pequena, sobra] = ["9,00", "1,00", "7,00"].map(reais);
    const itens = [
      { diferenca: 1_000n, valor: sobra },
      { diferenca: 5_000n, valor: undefined },
      { diferenca: -9_000n, valor: undefined },
      { diferenca: -1_000n, valor: pequena?.negar() },
      { diferenca: -9_000n, valor: undefined },
      { diferenca: -1_000n, valor: grande?.negar() },
    ].sort(maioresPerdasPrimeiro);

    expect(itens.map((item) => item.valor?.centavos ?? item.diferenca)).toEqual([
      -900n,
      -100n,
      -9_000n,
      -9_000n,
      5_000n,
      700n,
    ]);
  });
});
