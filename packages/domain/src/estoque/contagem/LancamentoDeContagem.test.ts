import { describe, expect, it } from "vitest";

import { Identificador } from "../../shared/Identificador.js";
import { Quantidade } from "../../valores/Quantidade.js";

import { contagemPorProduto, LancamentoDeContagem } from "./LancamentoDeContagem.js";

const id = (final: number): Identificador =>
  Identificador.criar(
    `018f3a2b-7c1d-7e4f-8a9b-${String(final).padStart(12, "0")}`,
  ).unwrap();

const AGORA = new Date("2026-12-25T13:00:00.000Z");
const minutos = (quantos: number): Date => new Date(AGORA.getTime() + quantos * 60_000);
const un = (quantas: string): Quantidade => Quantidade.de(quantas, "UN").unwrap();

let proximo = 100;
function contar(
  quantidade: Quantidade,
  opcoes: { readonly produto?: number; readonly contadoEm?: Date } = {},
): ReturnType<typeof LancamentoDeContagem.contar> {
  proximo += 1;
  return LancamentoDeContagem.contar({
    id: id(proximo),
    contagemId: id(1),
    produtoId: id(opcoes.produto ?? 2),
    quantidade,
    informada: quantidade,
    contadoEm: opcoes.contadoEm,
    registradoEm: AGORA,
    usuarioId: id(3),
  });
}

const por = (
  final: number,
): { id: Identificador; registradoEm: Date; usuarioId: Identificador } => ({
  id: id(final),
  registradoEm: minutos(1),
  usuarioId: id(4),
});

describe("lançar uma contagem", () => {
  it("vale para agora quando ninguém diz a hora", () => {
    const lancamento = contar(un("18")).unwrap();

    expect(lancamento.tipo).toBe("CONTAGEM");
    expect(lancamento.contagemId.equals(id(1))).toBe(true);
    expect(lancamento.quantidade?.milesimos).toBe(18_000n);
    expect(lancamento.informada?.milesimos).toBe(18_000n);
    expect(lancamento.contadoEm).toEqual(AGORA);
    expect(lancamento.registradoEm).toEqual(AGORA);
    expect(lancamento.usuarioId.equals(id(3))).toBe(true);
    expect(lancamento.anulaId).toBeUndefined();
  });

  it("aceita zero, que é a prateleira vazia, e recusa negativo", () => {
    expect(contar(un("0")).isOk()).toBe(true);

    const negativa = contar(un("1").negar());
    expect(negativa.isErr() && negativa.error.codigo).toBe("CONTAGEM_NEGATIVA");
  });

  it("recusa o código de barras lido no campo da quantidade", () => {
    expect(contar(un("9999999")).isOk()).toBe(true);

    // O de treze dígitos nem chega aqui: `Quantidade` o recusa antes.
    const alta = contar(un("12345670"));
    expect(alta.isErr() && alta.error.codigo).toBe("CONTAGEM_ALTA_DEMAIS");
  });

  it("aceita a hora do papel, mas não o futuro nem o mês errado", () => {
    expect(contar(un("1"), { contadoEm: minutos(-120) }).unwrap().contadoEm).toEqual(
      minutos(-120),
    );

    const futura = contar(un("1"), { contadoEm: minutos(6) });
    expect(futura.isErr() && futura.error.codigo).toBe("CONTAGEM_NO_FUTURO");

    const antiga = contar(un("1"), { contadoEm: minutos(-7 * 24 * 60 - 1) });
    expect(antiga.isErr() && antiga.error.codigo).toBe("CONTAGEM_ANTIGA");
  });

  it("não deixa o relógio adiantado do celular passar do servidor", () => {
    expect(contar(un("1"), { contadoEm: minutos(4) }).unwrap().contadoEm).toEqual(AGORA);
  });
});

describe("o que vale da contagem", () => {
  it("soma os lugares do mesmo produto, sem misturar produtos", () => {
    const prateleira = contar(un("10")).unwrap();
    const outro = contar(un("3"), { produto: 7 }).unwrap();
    const deposito = contar(un("5")).unwrap();

    const [primeiro, segundo] = contagemPorProduto([prateleira, outro, deposito]);

    expect(primeiro?.lancamentos).toEqual([prateleira, deposito]);
    expect(segundo?.lancamentos).toEqual([outro]);
  });

  it("tira só o lançamento desfeito; sem nenhum, o produto não foi contado", () => {
    const certo = contar(un("10")).unwrap();
    const engano = contar(un("240")).unwrap();
    const desfeito = engano.anular(por(900));

    expect(desfeito.tipo).toBe("ANULACAO");
    expect(desfeito.anulaId?.equals(engano.id)).toBe(true);
    expect(desfeito.quantidade).toBeUndefined();

    expect(contagemPorProduto([certo, engano, desfeito])[0]?.lancamentos).toEqual([
      certo,
    ]);
    expect(contagemPorProduto([engano, desfeito])).toEqual([]);
  });

  it("mandar recontar zera o que havia e mantém o produto na lista", () => {
    const antes = contar(un("10")).unwrap();
    const pedido = LancamentoDeContagem.recontar({
      ...por(901),
      contagemId: id(1),
      produtoId: id(2),
    });
    const depois = contar(un("9")).unwrap();

    expect(contagemPorProduto([antes, pedido])).toEqual([
      { produtoId: antes.produtoId, lancamentos: [] },
    ]);
    expect(contagemPorProduto([antes, pedido, depois])[0]?.lancamentos).toEqual([depois]);
  });

  it("volta do banco como foi", () => {
    const original = contar(un("2")).unwrap();
    const lido = LancamentoDeContagem.reconstituir({
      id: original.id,
      contagemId: original.contagemId,
      produtoId: original.produtoId,
      tipo: original.tipo,
      quantidade: original.quantidade,
      informada: original.informada,
      contadoEm: original.contadoEm,
      registradoEm: original.registradoEm,
      usuarioId: original.usuarioId,
      anulaId: undefined,
    });

    expect(lido.equals(original)).toBe(true);
    expect(lido.contadoEm).toEqual(AGORA);
  });
});
