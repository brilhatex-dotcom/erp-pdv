import { describe, expect, it } from "vitest";

import { Identificador } from "../../shared/Identificador.js";

import { ContagemDeEstoque } from "./ContagemDeEstoque.js";

const id = (final: number): Identificador =>
  Identificador.criar(
    `018f3a2b-7c1d-7e4f-8a9b-${String(final).padStart(12, "0")}`,
  ).unwrap();

const ABERTURA = new Date("2026-12-25T13:00:00.000Z");
const FIM = { em: new Date("2026-12-25T21:00:00.000Z"), porId: id(9) };
const BEBIDAS = { id: id(50), nome: "Bebidas" };

const abrir = (categoria?: typeof BEBIDAS): ContagemDeEstoque =>
  ContagemDeEstoque.abrir({
    id: id(1),
    categoria,
    abertaEm: ABERTURA,
    abertaPorId: id(8),
  });

describe("ContagemDeEstoque", () => {
  it("abre com quem abriu, e se chama pelo que conta", () => {
    const loja = abrir();

    expect(loja.situacao).toBe("ABERTA");
    expect(loja.nome).toBe("Loja inteira");
    expect(loja.categoria).toBeUndefined();
    expect(loja.abertaEm).toEqual(ABERTURA);
    expect(loja.abertaPorId.equals(id(8))).toBe(true);
    expect(loja.encerramento).toBeUndefined();
    expect(abrir(BEBIDAS).nome).toBe("Bebidas");
  });

  it("aceita qualquer produto na loja inteira, e só os da categoria na dela", () => {
    const arroz = { descricao: "Arroz", categoriaId: id(51) };
    const semCategoria = { descricao: "Fósforo", categoriaId: undefined };
    const refrigerante = { descricao: "Refrigerante", categoriaId: id(50) };

    for (const produto of [arroz, semCategoria, refrigerante]) {
      expect(abrir().exigirProduto(produto).isOk()).toBe(true);
    }

    expect(abrir(BEBIDAS).exigirProduto(refrigerante).isOk()).toBe(true);
    for (const produto of [arroz, semCategoria]) {
      const recusa = abrir(BEBIDAS).exigirProduto(produto);
      expect(recusa.isErr() && recusa.error.codigo).toBe("PRODUTO_FORA_DA_CONTAGEM");
      expect(recusa.isErr() && recusa.error.mensagem).toContain("Bebidas");
    }
  });

  it("guarda quem confirmou", () => {
    const contagem = abrir();

    expect(contagem.confirmar(FIM).isOk()).toBe(true);

    expect(contagem.situacao).toBe("CONFIRMADA");
    expect(contagem.encerramento).toEqual(FIM);
  });

  it("termina uma vez só, e diz como terminou", () => {
    const confirmada = abrir();
    confirmada.confirmar(FIM).unwrap();
    const cancelada = abrir();
    cancelada.cancelar(FIM).unwrap();

    const denovo = confirmada.cancelar(FIM);
    expect(denovo.isErr() && denovo.error.mensagem).toContain("já foi confirmada");
    expect(confirmada.situacao).toBe("CONFIRMADA");

    const depois = cancelada.confirmar(FIM);
    expect(depois.isErr() && depois.error.mensagem).toContain("foi cancelada");
    expect(cancelada.exigirAberta().isErr()).toBe(true);
  });

  it("volta do banco como foi", () => {
    const contagem = ContagemDeEstoque.reconstituir({
      id: id(1),
      categoria: BEBIDAS,
      abertaEm: ABERTURA,
      abertaPorId: id(8),
      situacao: "CONFIRMADA",
      encerramento: FIM,
    });

    expect(contagem.categoria).toEqual(BEBIDAS);
    expect(contagem.encerramento).toEqual(FIM);
    expect(contagem.exigirAberta().isErr()).toBe(true);
  });
});
