import {
  ConferirContagem,
  ContarEstoque,
  EncerrarContagem,
  type GeradorId,
} from "@erp/application";
import {
  Categoria,
  CodigoBarras,
  Dinheiro,
  Embalagem,
  Identificador,
  MovimentoEstoque,
  montarUuidV7,
  Produto,
  Quantidade,
  ReferenciaProduto,
  type TipoMovimento,
} from "@erp/domain";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  contagensDeEstoque,
  nomesDaContagem,
  produtosNaoContados,
  produtosParaContar,
  resultadoDaContagem,
} from "../consultas/contagem.js";
import type { PrismaClient } from "../gerado/index.js";
import { montarRepositorios, UnitOfWorkPrisma } from "../UnitOfWorkPrisma.js";
import {
  criarClienteDeTeste,
  garantirUsuario,
  limparBanco,
  prepararBanco,
} from "./banco.js";

/**
 * A contagem contra o PostgreSQL de verdade.
 *
 * O que só existe no banco: a venda que termina enquanto a contagem confirma, os
 * dois celulares gravando ao mesmo tempo, e a loja inteira corrigida de uma vez.
 */

let prisma: PrismaClient;

const ESTOQUISTA = "018f3a2b-7c1d-7e4f-8a9b-1c2d3e900001";
const GERENTE = "018f3a2b-7c1d-7e4f-8a9b-1c2d3e900002";
const deTexto = (valor: string): Identificador => Identificador.criar(valor).unwrap();

const HORA = 60 * 60_000;
let agora: Date;
const relogio = { agora: () => agora };

let sorteio = 0;
/** Como o de produção: o instante vai dentro do identificador. */
const geradorId: GeradorId = {
  proximo() {
    sorteio += 1;
    const aleatorios = new Uint8Array(10);
    new DataView(aleatorios.buffer).setUint32(6, sorteio);
    return montarUuidV7(agora.getTime(), aleatorios).unwrap();
  },
};

let refrigerante: Produto;
let pao: Produto;
let bebidas: Categoria;
let contar: ContarEstoque;
let conferir: ConferirContagem;
let encerrar: EncerrarContagem;

beforeAll(() => {
  prepararBanco();
  prisma = criarClienteDeTeste();
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await limparBanco(prisma);
  await garantirUsuario(prisma, ESTOQUISTA, "101");
  await garantirUsuario(prisma, GERENTE, "102");
  agora = new Date("2026-12-25T13:00:00.000Z");

  const unitOfWork = new UnitOfWorkPrisma(prisma);
  const repositorios = montarRepositorios(prisma);
  contar = new ContarEstoque(unitOfWork, relogio, geradorId);
  conferir = new ConferirContagem(unitOfWork, repositorios.contagens, relogio, geradorId);
  encerrar = new EncerrarContagem(unitOfWork, relogio, geradorId);

  bebidas = Categoria.criar({ id: geradorId.proximo(), nome: "Bebidas" }).unwrap();
  await repositorios.categorias.salvar(bebidas);

  refrigerante = Produto.criar({
    id: geradorId.proximo(),
    sku: "REF001",
    descricao: "Refrigerante Cola",
    tipo: "UNITARIO",
    unidadeBase: "UN",
    precoVenda: Dinheiro.deReais("9,90").unwrap(),
    custo: Dinheiro.deReais("5,00").unwrap(),
    categoriaId: bebidas.id,
    codigoBarras: CodigoBarras.criar("7891000315507").unwrap(),
    embalagens: [
      Embalagem.criar("FD", 12n, CodigoBarras.criar("7891000100103").unwrap()).unwrap(),
    ],
    referencias: [ReferenciaProduto.criar("FABRICANTE", "COLA-2L").unwrap()],
  }).unwrap();
  pao = Produto.criar({
    id: geradorId.proximo(),
    sku: "PAO001",
    descricao: "Pão Francês",
    tipo: "PESAVEL",
    unidadeBase: "KG",
    precoVenda: Dinheiro.deReais("18,90").unwrap(),
    codigoBalanca: "00123",
  }).unwrap();
  await repositorios.produtos.salvar(refrigerante);
  await repositorios.produtos.salvar(pao);
});

function movimento(
  produto: Produto,
  tipo: TipoMovimento,
  quantas: string,
  ocorridoEm = agora,
): MovimentoEstoque {
  return MovimentoEstoque.criar({
    id: geradorId.proximo(),
    produtoId: produto.id,
    tipo,
    quantidade: Quantidade.de(quantas, produto.unidadeBase.codigo).unwrap(),
    origem: { tipo: tipo === "SAIDA" ? "VENDA" : "MANUAL" },
    usuarioId: deTexto(ESTOQUISTA),
    ocorridoEm,
    observacao: "teste",
  }).unwrap();
}

async function mover(...dados: Parameters<typeof movimento>): Promise<void> {
  await montarRepositorios(prisma).estoque.registrar(movimento(...dados));
}

async function saldo(produto: Produto): Promise<bigint> {
  const linha = await prisma.saldoEstoque.findUnique({
    where: { produtoId: produto.id.valor },
  });
  return linha?.milesimos ?? 0n;
}

async function abrir(categoriaId?: Identificador): Promise<Identificador> {
  const aberta = await contar.abrir({ categoriaId, usuarioId: deTexto(ESTOQUISTA) });
  return aberta.unwrap().id;
}

function contou(
  contagemId: Identificador,
  produto: Produto,
  quantidade: bigint,
  sobre: { readonly id?: Identificador; readonly unidade?: "FD" } = {},
) {
  return contar.contar({
    id: sobre.id ?? geradorId.proximo(),
    contagemId,
    produtoId: produto.id,
    quantidade,
    unidade: sobre.unidade ?? produto.unidadeBase.codigo,
    contadoEm: undefined,
    usuarioId: deTexto(ESTOQUISTA),
  });
}

async function confirmar(contagemId: Identificador) {
  const { versao } = await conferir.conferir(contagemId);
  return encerrar.confirmar({ contagemId, versao, usuarioId: deTexto(GERENTE) });
}

describe("a contagem inteira, no banco", () => {
  it("🔑 corrige pela diferença da hora em que se contou", async () => {
    await mover(refrigerante, "ENTRADA", "20");
    agora = new Date(agora.getTime() + HORA);
    const contagem = await abrir();
    (await contou(contagem, refrigerante, 1_000n, { unidade: "FD" })).unwrap();
    (await contou(contagem, refrigerante, 6_000n)).unwrap();
    agora = new Date(agora.getTime() + HORA);
    await mover(refrigerante, "SAIDA", "3");

    expect((await confirmar(contagem)).unwrap()).toEqual({
      conferidos: 1,
      corrigidos: 1,
    });

    expect(await saldo(refrigerante)).toBe(15_000n);
    expect(await resultadoDaContagem(prisma, contagem.valor)).toEqual([
      {
        produtoId: refrigerante.id.valor,
        sku: "REF001",
        descricao: "Refrigerante Cola",
        unidade: "UN",
        contado: 18_000n,
        esperado: 20_000n,
        custo: 500n,
      },
    ]);
    // A projeção continua sendo a soma dos fatos.
    const [soma] = await prisma.$queryRaw<{ total: bigint }[]>`
      SELECT SUM(CASE WHEN "tipo" IN ('ENTRADA', 'AJUSTE_POSITIVO')
                 THEN "quantidade" ELSE -"quantidade" END)::bigint AS total
      FROM "movimentos_estoque"`;
    expect(soma?.total).toBe(15_000n);
  });

  it("a venda sem conexão, entregue depois, vale pela hora em que aconteceu", async () => {
    await mover(refrigerante, "ENTRADA", "20");
    const vendidoEm = new Date(agora.getTime() + HORA / 2);
    agora = new Date(agora.getTime() + HORA);
    const contagem = await abrir();
    (await contou(contagem, refrigerante, 18_000n)).unwrap();
    agora = new Date(agora.getTime() + 3 * HORA);
    await mover(refrigerante, "SAIDA", "2", vendidoEm);

    expect((await confirmar(contagem)).unwrap().corrigidos).toBe(0);
    expect(await saldo(refrigerante)).toBe(18_000n);
  });

  it("a nota do dia, lançada depois da contagem, pede para recontar", async () => {
    // Às 11h da loja. A nota só tem data: o banco guarda 9h.
    agora = new Date("2026-12-25T14:00:00.000Z");
    const contagem = await abrir();
    (await contou(contagem, refrigerante, 10_000n)).unwrap();
    agora = new Date(agora.getTime() + HORA);
    await montarRepositorios(prisma).estoque.registrar(
      MovimentoEstoque.criar({
        id: geradorId.proximo(),
        produtoId: refrigerante.id,
        tipo: "ENTRADA",
        quantidade: Quantidade.de("24", "UN").unwrap(),
        origem: { tipo: "COMPRA", documentoId: geradorId.proximo() },
        usuarioId: deTexto(ESTOQUISTA),
        ocorridoEm: new Date("2026-12-25T12:00:00.000Z"),
      }).unwrap(),
    );

    const { itens } = await conferir.conferir(contagem);

    expect(itens[0]?.resultado).toMatchObject({ motivo: "COMPRA_NO_DIA" });
    expect((await confirmar(contagem)).isErr()).toBe(true);
    expect(await saldo(refrigerante)).toBe(24_000n);
  });

  it("produto sem saldo nem movimento entra pela contagem", async () => {
    const contagem = await abrir();
    (await contou(contagem, pao, 2_350n)).unwrap();

    (await confirmar(contagem)).unwrap();

    expect(await saldo(pao)).toBe(2_350n);
    expect((await resultadoDaContagem(prisma, contagem.valor))[0]?.custo).toBeUndefined();
  });

  it("desfazer, mandar recontar e cancelar voltam iguais do banco", async () => {
    const contagem = await abrir(bebidas.id);
    const engano = (await contou(contagem, refrigerante, 1_000n)).unwrap();
    (
      await contar.desfazer({
        contagemId: contagem,
        lancamentoId: engano.id,
        usuarioId: deTexto(ESTOQUISTA),
        deQualquerUm: false,
      })
    ).unwrap();
    expect((await conferir.conferir(contagem)).versao).toBe(2);
    expect((await conferir.conferir(contagem)).itens).toEqual([]);

    (await contou(contagem, refrigerante, 3_000n)).unwrap();
    (
      await conferir.recontar({
        contagemId: contagem,
        produtoId: refrigerante.id,
        usuarioId: deTexto(GERENTE),
      })
    ).unwrap();
    expect((await conferir.conferir(contagem)).aRecontar).toHaveLength(1);

    (
      await encerrar.cancelar({
        contagemId: contagem,
        usuarioId: deTexto(GERENTE),
        podeConfirmar: true,
      })
    ).unwrap();
    const lida = await montarRepositorios(prisma).contagens.porId(contagem);
    expect(lida?.situacao).toBe("CANCELADA");
    expect(lida?.nome).toBe("Bebidas");
    expect(lida?.encerramento?.porId.valor).toBe(GERENTE);
  });
});

describe("ao mesmo tempo", () => {
  it("🔑 a venda que termina durante a confirmação não é apagada por ela", async () => {
    await mover(refrigerante, "ENTRADA", "100");
    agora = new Date(agora.getTime() + HORA);
    const contagem = await abrir();
    (await contou(contagem, refrigerante, 90_000n)).unwrap();
    agora = new Date(agora.getTime() + HORA);
    const unidade = new UnitOfWorkPrisma(prisma);
    const vender = () =>
      unidade.transacao(async (repositorios) => {
        await repositorios.estoque.registrar(movimento(refrigerante, "SAIDA", "1"));
        return { isErr: () => false, isOk: () => true } as never;
      });

    const { versao } = await conferir.conferir(contagem);
    const [confirmada] = await Promise.all([
      encerrar.confirmar({ contagemId: contagem, versao, usuarioId: deTexto(GERENTE) }),
      ...Array.from({ length: 8 }, vender),
    ]);

    expect(confirmada.isOk()).toBe(true);
    // 90 contados menos as 8 vendidas depois, em qualquer ordem.
    expect(await saldo(refrigerante)).toBe(82_000n);
    expect((await resultadoDaContagem(prisma, contagem.valor))[0]?.esperado).toBe(
      100_000n,
    );
  });

  it("confirmar duas vezes ao mesmo tempo corrige uma vez só", async () => {
    await mover(refrigerante, "ENTRADA", "20");
    agora = new Date(agora.getTime() + HORA);
    const contagem = await abrir();
    (await contou(contagem, refrigerante, 18_000n)).unwrap();

    const resultados = await Promise.all([confirmar(contagem), confirmar(contagem)]);

    expect(resultados.filter((atual) => atual.isOk())).toHaveLength(1);
    expect(await saldo(refrigerante)).toBe(18_000n);
  });

  it("vários celulares contam juntos, e nenhum lançamento se perde", async () => {
    const contagem = await abrir();

    const feitos = await Promise.all(
      Array.from({ length: 8 }, () => contou(contagem, refrigerante, 1_000n)),
    );

    expect(feitos.every((atual) => atual.isOk())).toBe(true);
    expect((await conferir.conferir(contagem)).itens[0]?.resultado.contado).toBe(8_000n);
  });

  it("duas pessoas abrem a mesma contagem: só uma existe", async () => {
    const abertas = await Promise.all(
      Array.from({ length: 4 }, () =>
        contar.abrir({ categoriaId: undefined, usuarioId: deTexto(ESTOQUISTA) }),
      ),
    );

    expect(abertas.filter((atual) => atual.isOk())).toHaveLength(1);
    expect(await prisma.contagemDeEstoque.count()).toBe(1);
  });
});

it("corrige três mil produtos de uma vez sem segurar o caixa", async () => {
  const total = 3000;
  const ids = Array.from({ length: total }, () => geradorId.proximo().valor);
  await prisma.produto.createMany({
    data: ids.map((id, posicao) => ({
      id,
      sku: `P${String(posicao)}`,
      descricao: `Produto ${String(posicao)}`,
      descricaoPdv: `Produto ${String(posicao)}`,
      descricaoBusca: `produto ${String(posicao)}`,
      tipo: "UNITARIO" as const,
      unidadeBase: "UN",
      precoVenda: 100n,
    })),
  });
  const contagem = await abrir();
  await prisma.lancamentoDeContagem.createMany({
    data: ids.map((produtoId) => ({
      id: geradorId.proximo().valor,
      contagemId: contagem.valor,
      produtoId,
      tipo: "CONTAGEM",
      quantidade: 5_000n,
      unidade: "UN",
      quantidadeInformada: 5_000n,
      unidadeInformada: "UN",
      contadoEm: agora,
      registradoEm: agora,
      usuarioId: ESTOQUISTA,
    })),
  });

  const inicio = performance.now();
  expect((await confirmar(contagem)).unwrap().corrigidos).toBe(total);
  const demorou = performance.now() - inicio;

  expect(await prisma.saldoEstoque.count({ where: { milesimos: 5_000n } })).toBe(total);
  // Folgado de propósito — é para pegar uma volta ao "um a um", que passa dos
  // dez segundos em que a transação é derrubada.
  expect(demorou).toBeLessThan(5_000);
}, 60_000);

describe("o banco não confia no programa", () => {
  it("recusa alterar ou apagar o que já foi contado e o que foi confirmado", async () => {
    const contagem = await abrir();
    (await contou(contagem, refrigerante, 1_000n)).unwrap();
    (await confirmar(contagem)).unwrap();

    for (const tabela of ["contagem_lancamentos", "contagem_itens"]) {
      await expect(prisma.$executeRawUnsafe(`DELETE FROM "${tabela}"`)).rejects.toThrow(
        /append-only/,
      );
    }
    await expect(
      prisma.$executeRaw`UPDATE "contagem_lancamentos" SET "quantidade" = 1`,
    ).rejects.toThrow(/append-only/);
  });

  it("o repositório recusa em lote o que mexe no custo médio", async () => {
    const { estoque } = montarRepositorios(prisma);

    await expect(
      estoque.registrarAjustes([movimento(refrigerante, "ENTRADA", "1")]),
    ).rejects.toThrow(/não é ajuste/);
    await estoque.registrarAjustes([]);
    expect(await prisma.movimentoEstoque.count()).toBe(0);
  });
});

describe("as consultas das telas", () => {
  it("acham o produto pelo que está escrito na mão de quem conta", async () => {
    for (const codigo of ["7891000315507", "ref001", "COLA 2L"]) {
      const achado = await produtosParaContar(prisma, ` ${codigo} `);
      expect(achado.exato).toBe(true);
      expect(achado.itens[0]?.descricao).toBe("Refrigerante Cola");
      expect(achado.unidade).toBeUndefined();
    }
    expect((await produtosParaContar(prisma, "00123")).itens[0]?.sku).toBe("PAO001");
  });

  it("a referência que serve a dois produtos deixa a pessoa escolher", async () => {
    await montarRepositorios(prisma).produtos.salvar(
      Produto.criar({
        id: geradorId.proximo(),
        sku: "REF002",
        descricao: "Refrigerante Cola Zero",
        tipo: "UNITARIO",
        unidadeBase: "UN",
        precoVenda: Dinheiro.deReais("9,90").unwrap(),
        referencias: [ReferenciaProduto.criar("FABRICANTE", "COLA-2L").unwrap()],
      }).unwrap(),
    );

    const achado = await produtosParaContar(prisma, "COLA-2L");

    expect(achado.exato).toBe(false);
    expect(achado.itens.map((atual) => atual.sku)).toEqual(["REF001", "REF002"]);
  });

  it("bipar o fardo já sugere contar em fardos", async () => {
    const achado = await produtosParaContar(prisma, "7891000100103");

    expect(achado.unidade).toBe("FD");
    expect(achado.itens[0]?.embalagens).toEqual([{ unidade: "FD", fator: "12" }]);
  });

  it("procuram pelo nome sem acento, e nada com nada", async () => {
    const achado = await produtosParaContar(prisma, "pao");
    expect(achado.exato).toBe(false);
    expect(achado.itens.map((atual) => atual.sku)).toEqual(["PAO001"]);

    expect(await produtosParaContar(prisma, "  ")).toEqual({ itens: [], exato: false });
    expect((await produtosParaContar(prisma, "--")).itens).toEqual([]);
  });

  it("não trazem o saldo para quem conta", async () => {
    await mover(refrigerante, "ENTRADA", "20");

    const achado = JSON.stringify(await produtosParaContar(prisma, "REF001"));

    expect(achado).not.toMatch(/saldo|milesimos|20000/);
  });

  it("listam o que deveria estar lá e ninguém contou", async () => {
    await mover(refrigerante, "ENTRADA", "20");
    await mover(pao, "ENTRADA", "3,5");
    const filtro = { categoriaId: undefined, contados: [], limite: 50 };

    expect(await produtosNaoContados(prisma, filtro)).toMatchObject({
      total: 2,
      itens: [
        { sku: "REF001", saldo: "20000" },
        { sku: "PAO001", unidade: "KG" },
      ],
    });
    expect(
      await produtosNaoContados(prisma, { ...filtro, categoriaId: bebidas.id.valor }),
    ).toMatchObject({ total: 1, itens: [{ sku: "REF001" }] });
    expect(
      await produtosNaoContados(prisma, {
        ...filtro,
        contados: [refrigerante.id.valor, pao.id.valor],
      }),
    ).toEqual({ total: 0, itens: [] });
    expect((await produtosNaoContados(prisma, { ...filtro, limite: 1 })).total).toBe(2);
  });

  it("listam as contagens, a aberta primeiro, e dão nome a quem participou", async () => {
    const antiga = await abrir();
    await contou(antiga, refrigerante, 1_000n);
    (await confirmar(antiga)).unwrap();
    agora = new Date(agora.getTime() - HORA);
    await abrir(bebidas.id);

    const [primeira, segunda] = await contagensDeEstoque(prisma, 20);

    expect(primeira).toMatchObject({ nome: "Bebidas", situacao: "ABERTA" });
    expect(primeira?.encerradaPor).toBeUndefined();
    expect(segunda).toMatchObject({
      nome: "Loja inteira",
      situacao: "CONFIRMADA",
      abertaPor: "Operador de teste",
      encerradaPor: "Operador de teste",
    });

    const nomes = await nomesDaContagem(prisma, {
      produtos: [pao.id.valor, pao.id.valor],
      usuarios: [GERENTE],
    });
    expect(nomes.produtos.get(pao.id.valor)?.descricao).toBe("Pão Francês");
    expect(nomes.usuarios.get(GERENTE)).toBe("Operador de teste");
  });
});
