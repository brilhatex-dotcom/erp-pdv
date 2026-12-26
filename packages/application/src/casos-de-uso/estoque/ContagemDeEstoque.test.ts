import {
  Categoria,
  Dinheiro,
  Embalagem,
  Identificador,
  MovimentoEstoque,
  Produto,
  Quantidade,
  type TipoMovimento,
} from "@erp/domain";
import { beforeEach, describe, expect, it } from "vitest";

import { montarAmbiente } from "../../testes/dubles.js";

import { ConferirContagem } from "./ConferirContagem.js";
import { ContarEstoque, type EntradaContar } from "./ContarEstoque.js";
import { EncerrarContagem } from "./EncerrarContagem.js";

const id = (final: number): Identificador =>
  Identificador.criar(
    `018f3a2b-7c1d-7e4f-8a9b-${String(final).padStart(12, "0")}`,
  ).unwrap();

const REFRIGERANTE = id(1);
const PAO = id(2);
const SABAO = id(3);
const BEBIDAS = id(20);
const ESTOQUISTA = id(30);
const OUTRO = id(31);
const GERENTE = id(32);
const AUSENTE = id(9999);

const ABERTURA = new Date("2026-12-25T13:00:00.000Z");
const HORA = 60 * 60_000;

function montar() {
  const ambiente = montarAmbiente(ABERTURA);
  const { unitOfWork, relogio, geradorId, contagens } = ambiente;

  return {
    ...ambiente,
    contar: new ContarEstoque(unitOfWork, relogio, geradorId),
    conferir: new ConferirContagem(unitOfWork, contagens, relogio, geradorId),
    encerrar: new EncerrarContagem(unitOfWork, relogio, geradorId),
  };
}

let loja: ReturnType<typeof montar>;
let lancamento = 500;

beforeEach(async () => {
  loja = montar();

  const bebidas = Categoria.criar({ id: BEBIDAS, nome: "Bebidas" }).unwrap();
  await loja.categorias.salvar(bebidas);

  const unidade = { tipo: "UNITARIO", unidadeBase: "UN" } as const;
  loja.produtos.adicionar(
    Produto.criar({
      ...unidade,
      id: REFRIGERANTE,
      sku: "REF",
      descricao: "Refrigerante",
      precoVenda: Dinheiro.deReais("9,90").unwrap(),
      custo: Dinheiro.deReais("5,00").unwrap(),
      categoriaId: BEBIDAS,
      embalagens: [Embalagem.criar("FD", 12n).unwrap()],
    }).unwrap(),
  );
  loja.produtos.adicionar(
    Produto.criar({
      id: PAO,
      tipo: "PESAVEL",
      unidadeBase: "KG",
      sku: "PAO",
      descricao: "Pão",
      precoVenda: Dinheiro.deReais("18,90").unwrap(),
    }).unwrap(),
  );
  loja.produtos.adicionar(
    Produto.criar({
      ...unidade,
      id: SABAO,
      sku: "SAB",
      descricao: "Sabão",
      precoVenda: Dinheiro.deReais("3,00").unwrap(),
      ativo: false,
    }).unwrap(),
  );
});

async function mover(
  produtoId: Identificador,
  tipo: TipoMovimento,
  quantas: string,
): Promise<void> {
  await loja.estoque.registrar(
    MovimentoEstoque.criar({
      id: loja.geradorId.proximo(),
      produtoId,
      tipo,
      quantidade: Quantidade.de(quantas, produtoId.equals(PAO) ? "KG" : "UN").unwrap(),
      origem: { tipo: tipo === "SAIDA" ? "VENDA" : "MANUAL" },
      usuarioId: OUTRO,
      ocorridoEm: loja.relogio.agora(),
    }).unwrap(),
  );
}

const saldo = async (produtoId: Identificador): Promise<bigint> =>
  (await loja.estoque.saldo(produtoId, produtoId.equals(PAO) ? "KG" : "UN")).milesimos;

async function abrir(categoriaId?: Identificador): Promise<Identificador> {
  const aberta = await loja.contar.abrir({ categoriaId, usuarioId: ESTOQUISTA });
  return aberta.unwrap().id;
}

function contou(
  contagemId: Identificador,
  produtoId: Identificador,
  quantidade: bigint,
  sobre: Partial<EntradaContar> = {},
) {
  lancamento += 1;
  return loja.contar.contar({
    id: id(lancamento),
    contagemId,
    produtoId,
    quantidade,
    unidade: produtoId.equals(PAO) ? "KG" : "UN",
    contadoEm: undefined,
    usuarioId: ESTOQUISTA,
    ...sobre,
  });
}

async function confirmar(contagemId: Identificador, versao?: number) {
  return loja.encerrar.confirmar({
    contagemId,
    versao: versao ?? (await loja.conferir.conferir(contagemId)).versao,
    usuarioId: GERENTE,
  });
}

const codigo = (resultado: {
  isErr(): boolean;
  error?: { codigo: string };
}): string | undefined => (resultado.isErr() ? resultado.error?.codigo : undefined);

describe("a contagem com a loja aberta", () => {
  it("🔑 20 no sistema, 18 às 10h, mais 3 vendidos: faltam 2, e o estoque fica em 15", async () => {
    await mover(REFRIGERANTE, "ENTRADA", "20");
    loja.relogio.avancar(HORA);
    const contagem = await abrir();
    (await contou(contagem, REFRIGERANTE, 18_000n)).unwrap();
    loja.relogio.avancar(HORA);
    await mover(REFRIGERANTE, "SAIDA", "3");

    const { itens } = await loja.conferir.conferir(contagem);

    expect(itens[0]?.resultado).toMatchObject({ esperado: 20_000n, diferenca: -2_000n });
    expect(itens[0]?.valor?.centavos).toBe(-1000n);
    // Conferir não mexe em nada.
    expect(await saldo(REFRIGERANTE)).toBe(17_000n);

    loja.relogio.avancar(HORA);
    expect((await confirmar(contagem)).unwrap()).toEqual({
      conferidos: 1,
      corrigidos: 1,
    });

    expect(await saldo(REFRIGERANTE)).toBe(15_000n);
    const ajuste = loja.estoque.movimentos.at(-1);
    expect(ajuste).toMatchObject({
      tipo: "AJUSTE_NEGATIVO",
      observacao: "Contagem de estoque: Loja inteira",
      origem: { tipo: "INVENTARIO", documentoId: contagem },
      usuarioId: GERENTE,
    });
  });

  it("guarda o que achou, inclusive onde bateu, e quem confirmou", async () => {
    await mover(REFRIGERANTE, "ENTRADA", "10");
    loja.relogio.avancar(HORA);
    const contagem = await abrir();
    await contou(contagem, REFRIGERANTE, 10_000n);
    await contou(contagem, PAO, 2_350n);

    expect((await confirmar(contagem)).unwrap()).toEqual({
      conferidos: 2,
      corrigidos: 1,
    });

    expect(await saldo(PAO)).toBe(2_350n);
    expect(loja.contagens.resultados.get(contagem.valor)).toMatchObject([
      { contado: 10_000n, esperado: 10_000n, custo: { centavos: 500n } },
      // Sem custo no cadastro: fica "não informado", e não R$ 0,00.
      { contado: 2_350n, esperado: 0n, custo: undefined },
    ]);
    expect((await loja.contagens.porId(contagem))?.encerramento?.porId).toBe(GERENTE);
    expect(loja.auditoria.registros.at(-1)).toMatchObject({
      acao: "CONTAGEM_CONFIRMADA",
      usuarioId: GERENTE,
      descricao: "Contagem confirmada (Loja inteira): 2 produtos conferidos, 1 corrigido",
    });
  });

  it("uma segunda contagem do mesmo produto não corrige de novo", async () => {
    await mover(REFRIGERANTE, "ENTRADA", "20");
    loja.relogio.avancar(HORA);
    const inteira = await abrir();
    const bebidas = await abrir(BEBIDAS);
    await contou(inteira, REFRIGERANTE, 18_000n);
    await contou(bebidas, REFRIGERANTE, 18_000n);
    loja.relogio.avancar(HORA);

    (await confirmar(inteira)).unwrap();
    expect((await confirmar(bebidas)).unwrap().corrigidos).toBe(0);

    expect(await saldo(REFRIGERANTE)).toBe(18_000n);
  });
});

describe("contar", () => {
  it("em fardos, e em mais de um lugar", async () => {
    const contagem = await abrir();
    const fardos = await contou(contagem, REFRIGERANTE, 2_000n, { unidade: "FD" });
    await contou(contagem, REFRIGERANTE, 5_000n);

    expect(fardos.unwrap().informada?.unidade.codigo).toBe("FD");
    const { itens } = await loja.conferir.conferir(contagem);
    expect(itens[0]?.resultado.contado).toBe(29_000n);
  });

  it("o toque repetido do celular sem sinal não conta duas vezes", async () => {
    const contagem = await abrir();
    const mesmo = { id: id(777) };
    await contou(contagem, REFRIGERANTE, 10_000n, mesmo);

    expect((await contou(contagem, REFRIGERANTE, 10_000n, mesmo)).isOk()).toBe(true);

    expect(loja.contagens.fatos).toHaveLength(1);
  });

  it("corrigir o número antes de reenviar não passa por repetição", async () => {
    const contagem = await abrir();
    const mesmo = { id: id(778) };
    await contou(contagem, REFRIGERANTE, 100_000n, mesmo);

    for (const reenvio of [
      await contou(contagem, REFRIGERANTE, 10_000n, mesmo),
      await contou(contagem, REFRIGERANTE, 100_000n, { ...mesmo, unidade: "FD" }),
      await contou(contagem, SABAO, 100_000n, mesmo),
    ]) {
      expect(codigo(reenvio)).toBe("LANCAMENTO_JA_REGISTRADO");
    }
    expect(loja.contagens.fatos).toHaveLength(1);
  });

  it("vale a hora escrita no papel", async () => {
    await mover(REFRIGERANTE, "ENTRADA", "20");
    loja.relogio.avancar(HORA);
    const contadoEm = loja.relogio.agora();
    loja.relogio.avancar(HORA);
    await mover(REFRIGERANTE, "SAIDA", "3");
    loja.relogio.avancar(HORA);
    const contagem = await abrir();
    await contou(contagem, REFRIGERANTE, 20_000n, { contadoEm });

    const { itens } = await loja.conferir.conferir(contagem);

    expect(itens[0]?.contadoEm).toEqual(contadoEm);
    expect(itens[0]?.resultado).toMatchObject({ diferenca: 0n });
  });

  it("recusa o que não dá para contar, com um motivo que se entende", async () => {
    const contagem = await abrir(BEBIDAS);

    expect(codigo(await contou(AUSENTE, REFRIGERANTE, 1_000n))).toBe(
      "CONTAGEM_NAO_ENCONTRADA",
    );
    expect(codigo(await contou(contagem, AUSENTE, 1_000n))).toBe(
      "PRODUTO_NAO_ENCONTRADO",
    );
    expect(codigo(await contou(contagem, PAO, 1_000n))).toBe("PRODUTO_FORA_DA_CONTAGEM");
    // Meio refrigerante, e um saco que o cadastro não conhece.
    expect((await contou(contagem, REFRIGERANTE, 500n)).isErr()).toBe(true);
    expect(
      (await contou(contagem, REFRIGERANTE, 1_000n, { unidade: "SC" })).isErr(),
    ).toBe(true);
    expect(codigo(await contou(contagem, REFRIGERANTE, 12_345_670_000n))).toBe(
      "CONTAGEM_ALTA_DEMAIS",
    );
    expect(loja.contagens.fatos).toEqual([]);
  });

  it("desfaz o próprio engano; o dos outros, só quem confere", async () => {
    const contagem = await abrir();
    const engano = (await contou(contagem, REFRIGERANTE, 240_000n)).unwrap();
    const pedido = { contagemId: contagem, lancamentoId: engano.id };

    expect(
      codigo(
        await loja.contar.desfazer({ ...pedido, usuarioId: OUTRO, deQualquerUm: false }),
      ),
    ).toBe("LANCAMENTO_DE_OUTRO");
    expect(
      (
        await loja.contar.desfazer({ ...pedido, usuarioId: GERENTE, deQualquerUm: true })
      ).isOk(),
    ).toBe(true);

    expect((await loja.conferir.conferir(contagem)).itens).toEqual([]);

    const proprio = (await contou(contagem, REFRIGERANTE, 1_000n)).unwrap();
    expect(
      (
        await loja.contar.desfazer({
          contagemId: contagem,
          lancamentoId: proprio.id,
          usuarioId: ESTOQUISTA,
          deQualquerUm: false,
        })
      ).isOk(),
    ).toBe(true);
  });

  it("não desfaz o que não existe nem o de outra contagem", async () => {
    const contagem = await abrir();
    const outra = await abrir(BEBIDAS);
    const { id: lancamentoId } = (await contou(contagem, REFRIGERANTE, 1_000n)).unwrap();
    const quem = { usuarioId: ESTOQUISTA, deQualquerUm: true };

    for (const pedido of [
      { contagemId: AUSENTE, lancamentoId },
      { contagemId: contagem, lancamentoId: AUSENTE },
      { contagemId: outra, lancamentoId },
    ]) {
      expect(codigo(await loja.contar.desfazer({ ...pedido, ...quem }))).toBe(
        "LANCAMENTO_NAO_ENCONTRADO",
      );
    }
  });
});

describe("abrir", () => {
  it("recusa a segunda contagem da mesma coisa, e aceita a de outra", async () => {
    await abrir();
    await abrir(BEBIDAS);

    for (const categoriaId of [undefined, BEBIDAS]) {
      const repetida = await loja.contar.abrir({ categoriaId, usuarioId: OUTRO });
      expect(codigo(repetida)).toBe("CONTAGEM_JA_ABERTA");
    }
  });

  it("recusa uma categoria que não existe", async () => {
    const aberta = await loja.contar.abrir({
      categoriaId: AUSENTE,
      usuarioId: ESTOQUISTA,
    });

    expect(codigo(aberta)).toBe("CATEGORIA_NAO_ENCONTRADA");
  });
});

describe("o que ficou em dúvida", () => {
  it("venda entre um lugar e o outro trava a confirmação até recontarem", async () => {
    await mover(REFRIGERANTE, "ENTRADA", "15");
    loja.relogio.avancar(HORA);
    const contagem = await abrir();
    await contou(contagem, REFRIGERANTE, 10_000n);
    loja.relogio.avancar(HORA);
    await mover(REFRIGERANTE, "SAIDA", "1");
    loja.relogio.avancar(HORA);
    await contou(contagem, REFRIGERANTE, 5_000n);

    const recusada = await confirmar(contagem);
    expect(codigo(recusada)).toBe("CONTAGEM_COM_DUVIDA");
    expect(recusada.isErr() && recusada.error.mensagem).toContain("Refrigerante");
    expect((await loja.conferir.conferir(contagem)).itens[0]?.valor).toBeUndefined();

    const pedido = { contagemId: contagem, usuarioId: GERENTE };
    await loja.conferir.recontar({ ...pedido, produtoId: REFRIGERANTE });

    const pendente = await loja.conferir.conferir(contagem);
    expect(pendente.itens).toEqual([]);
    expect(pendente.aRecontar.map((produto) => produto.sku)).toEqual(["REF"]);

    await contou(contagem, REFRIGERANTE, 14_000n);
    expect((await confirmar(contagem)).unwrap()).toEqual({
      conferidos: 1,
      corrigidos: 0,
    });
  });

  it("o que ficou para recontar e ninguém contou não muda", async () => {
    await mover(REFRIGERANTE, "ENTRADA", "15");
    loja.relogio.avancar(HORA);
    const contagem = await abrir();
    await contou(contagem, REFRIGERANTE, 1_000n);
    await contou(contagem, PAO, 1_000n);
    await loja.conferir.recontar({
      contagemId: contagem,
      produtoId: REFRIGERANTE,
      usuarioId: GERENTE,
    });

    (await confirmar(contagem)).unwrap();

    expect(await saldo(REFRIGERANTE)).toBe(15_000n);
  });

  it("só zera o que o gerente apontou, e nunca o que alguém contou", async () => {
    await mover(REFRIGERANTE, "ENTRADA", "15");
    await mover(PAO, "ENTRADA", "4");
    await mover(SABAO, "ENTRADA", "6");
    loja.relogio.avancar(HORA);
    const contagem = await abrir();
    await contou(contagem, REFRIGERANTE, 15_000n);

    const ausentes = await loja.conferir.darPorAusentes({
      contagemId: contagem,
      produtoIds: [REFRIGERANTE, SABAO],
      usuarioId: GERENTE,
    });
    expect(ausentes.isOk()).toBe(true);
    (await confirmar(contagem)).unwrap();

    expect(await saldo(REFRIGERANTE)).toBe(15_000n);
    expect(await saldo(SABAO)).toBe(0n);
    expect(await saldo(PAO)).toBe(4_000n);
  });

  it("não reconta nem zera o que não é daqui", async () => {
    const contagem = await abrir(BEBIDAS);
    const quem = { contagemId: contagem, usuarioId: GERENTE };

    expect(codigo(await loja.conferir.recontar({ ...quem, produtoId: AUSENTE }))).toBe(
      "PRODUTO_NAO_ENCONTRADO",
    );
    expect(
      codigo(await loja.conferir.darPorAusentes({ ...quem, produtoIds: [AUSENTE] })),
    ).toBe("PRODUTO_NAO_ENCONTRADO");
    expect(
      codigo(await loja.conferir.darPorAusentes({ ...quem, produtoIds: [PAO] })),
    ).toBe("PRODUTO_FORA_DA_CONTAGEM");
    expect(
      codigo(
        await loja.conferir.recontar({
          contagemId: AUSENTE,
          produtoId: PAO,
          usuarioId: GERENTE,
        }),
      ),
    ).toBe("CONTAGEM_NAO_ENCONTRADA");
  });
});

describe("encerrar", () => {
  it("não confirma o que o gerente não viu", async () => {
    const contagem = await abrir();
    await contou(contagem, REFRIGERANTE, 1_000n);
    const { versao } = await loja.conferir.conferir(contagem);
    await contou(contagem, PAO, 1_000n);

    expect(codigo(await confirmar(contagem, versao))).toBe("CONTAGEM_MUDOU");
    expect(loja.estoque.movimentos).toEqual([]);
  });

  it("não confirma uma contagem vazia, nem uma que não existe", async () => {
    expect(codigo(await confirmar(await abrir()))).toBe("CONTAGEM_VAZIA");
    expect(codigo(await confirmar(AUSENTE, 0))).toBe("CONTAGEM_NAO_ENCONTRADA");
  });

  it("depois de encerrada, nada mais entra nem sai", async () => {
    const contagem = await abrir();
    const feito = (await contou(contagem, REFRIGERANTE, 1_000n)).unwrap();
    (await confirmar(contagem)).unwrap();
    const quem = { contagemId: contagem, usuarioId: GERENTE };

    for (const resultado of [
      await confirmar(contagem),
      await contou(contagem, PAO, 1_000n),
      await loja.contar.desfazer({
        ...quem,
        lancamentoId: feito.id,
        deQualquerUm: true,
      }),
      await loja.conferir.recontar({ ...quem, produtoId: PAO }),
      await loja.encerrar.cancelar({ ...quem, podeConfirmar: true }),
    ]) {
      expect(codigo(resultado)).toBe("CONTAGEM_ENCERRADA");
    }
    expect(await saldo(REFRIGERANTE)).toBe(1_000n);
  });

  it("quem conta cancela a que abriu por engano; a começada, só o gerente", async () => {
    const vazia = await abrir();
    const estoquista = { usuarioId: ESTOQUISTA, podeConfirmar: false };
    expect(
      (await loja.encerrar.cancelar({ contagemId: vazia, ...estoquista })).isOk(),
    ).toBe(true);

    const comecada = await abrir();
    await contou(comecada, REFRIGERANTE, 1_000n);
    expect(
      codigo(await loja.encerrar.cancelar({ contagemId: comecada, ...estoquista })),
    ).toBe("CONTAGEM_EM_ANDAMENTO");
    expect(
      (
        await loja.encerrar.cancelar({
          contagemId: comecada,
          usuarioId: GERENTE,
          podeConfirmar: true,
        })
      ).isOk(),
    ).toBe(true);

    expect(loja.estoque.movimentos).toEqual([]);
    expect(loja.auditoria.registros.at(-1)).toMatchObject({
      acao: "CONTAGEM_CANCELADA",
      usuarioId: GERENTE,
    });
    expect(
      codigo(await loja.encerrar.cancelar({ contagemId: AUSENTE, ...estoquista })),
    ).toBe("CONTAGEM_NAO_ENCONTRADA");
  });
});
