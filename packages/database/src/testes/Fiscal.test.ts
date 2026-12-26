import {
  CEST,
  ConfiguracaoFiscal,
  Dinheiro,
  type Identificador,
  montarUuidV7,
  NCM,
  PerfilTributario,
  Produto,
} from "@erp/domain";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { produtosPorPerfil, produtosSemDadosFiscais } from "../consultas/fiscal.js";
import {
  ConfiguracaoFiscalRepositorioPrisma,
  PerfilTributarioRepositorioPrisma,
} from "../repositorios/FiscalRepositorioPrisma.js";
import { ProdutoRepositorioPrisma } from "../repositorios/ProdutoRepositorioPrisma.js";
import { criarClienteDeTeste, limparBanco, prepararBanco } from "./banco.js";

/** O cadastro fiscal, no banco de verdade (ADR-0039). */

const prisma = criarClienteDeTeste();
const produtos = new ProdutoRepositorioPrisma(prisma);
const perfis = new PerfilTributarioRepositorioPrisma(prisma);
const configuracoes = new ConfiguracaoFiscalRepositorioPrisma(prisma);
const CONTEXTO = { regime: "SIMPLES_NACIONAL", dia: "2026-12-26" } as const;
const NCM_REFRI = NCM.criar("22021000").unwrap();
const CEST_REFRI = CEST.criar("0301100").unwrap();

const novoId = (): Identificador =>
  montarUuidV7(Date.now(), new Uint8Array(randomBytes(10))).unwrap();

beforeAll(() => {
  prepararBanco();
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await limparBanco(prisma);
});

async function gravado(sku: string, dados: Partial<Parameters<typeof Produto.criar>[0]>) {
  const produto = Produto.criar({
    id: novoId(),
    sku,
    descricao: `Produto ${sku}`,
    tipo: "UNITARIO",
    unidadeBase: "UN",
    precoVenda: Dinheiro.deReais("9,90").unwrap(),
    ...dados,
  }).unwrap();
  await produtos.salvar(produto);

  return produto;
}

async function regra(
  nome: string,
  situacaoIcms: "102" | "500" = "102",
): Promise<PerfilTributario> {
  const perfil = PerfilTributario.criar(
    novoId(),
    { nome, situacaoIcms, natureza: situacaoIcms === "500" ? "5405" : "5102" },
    CONTEXTO,
  ).unwrap();
  await perfis.salvar(perfil);

  return perfil;
}

describe("regras e configuração", () => {
  it("vão e voltam inteiras", async () => {
    const perfil = await regra("Revenda Comum");
    perfil
      .alterar(
        {
          nome: "Água",
          situacaoIcms: "500",
          natureza: "5405",
          classificacaoReforma: "000001",
          ativo: false,
        },
        CONTEXTO,
      )
      .unwrap();
    await perfis.salvar(perfil);

    const lido = await perfis.porNome("agua");
    expect(lido).toMatchObject({
      nome: "Água",
      situacaoIcms: "500",
      natureza: "5405",
      classificacaoReforma: "000001",
      ativo: false,
    });
    expect((await perfis.porId(perfil.id))?.nome).toBe("Água");
    expect(await perfis.listar()).toHaveLength(1);
    expect(await perfis.porNome("nada")).toBeUndefined();
    expect(await perfis.porId(novoId())).toBeUndefined();
  });

  it("🔑 o banco só aceita uma configuração fiscal", async () => {
    expect(await configuracoes.atual()).toBeUndefined();

    const configuracao = ConfiguracaoFiscal.reconstituir(novoId(), true);
    await configuracoes.salvar(configuracao);
    expect((await configuracoes.atual())?.ativo).toBe(true);

    configuracao.desligar();
    await configuracoes.salvar(configuracao);
    expect((await configuracoes.atual())?.ativo).toBe(false);

    await expect(
      configuracoes.salvar(ConfiguracaoFiscal.desligada(novoId())),
    ).rejects.toThrow();
  });

  it("🔑 regra em uso não pode ser apagada, nem por fora do sistema", async () => {
    const { id } = await regra("Revenda");
    await gravado("A1", { perfilTributarioId: id });

    await expect(
      prisma.perfilTributario.delete({ where: { id: id.valor } }),
    ).rejects.toThrow();
  });
});

describe("produto", () => {
  it("guarda NCM, CEST, origem e regra", async () => {
    const { id } = await regra("Revenda");
    const gravadoAgora = await gravado("A1", {
      ncm: NCM_REFRI,
      cest: CEST_REFRI,
      origem: "2",
      perfilTributarioId: id,
    });

    const lido = await produtos.porId(gravadoAgora.id);
    expect(lido?.ncm?.valor).toBe("22021000");
    expect(lido?.cest?.valor).toBe("0301100");
    expect(lido?.origem).toBe("2");
    expect(lido?.perfilTributarioId?.equals(id)).toBe(true);
  });

  it("🔑 em lote, muda só o que foi mandado e só nos escolhidos", async () => {
    const { id } = await regra("Revenda");
    const um = await gravado("A1", { ncm: NCM.criar("19053100").unwrap() });
    const dois = await gravado("A2", {});
    const fora = await gravado("A3", {});

    expect(
      await produtos.classificar({
        produtoIds: [um.id, dois.id],
        perfilTributarioId: id,
      }),
    ).toBe(2);
    expect((await produtos.porId(um.id))?.ncm?.valor).toBe("19053100");

    await produtos.classificar({
      produtoIds: [dois.id],
      ncm: NCM_REFRI,
      cest: CEST_REFRI,
    });
    const lido = await produtos.porId(dois.id);
    expect(lido?.ncm?.valor).toBe("22021000");
    expect(lido?.cest?.valor).toBe("0301100");
    expect(lido?.perfilTributarioId?.equals(id)).toBe(true);
    expect((await produtos.porId(fora.id))?.perfilTributarioId).toBeUndefined();
  });
});

describe("o que falta preencher", () => {
  it("🔑 acha cada motivo, e o produto completo fica fora", async () => {
    const revenda = await regra("Revenda");
    const substituicao = await regra("Substituição", "500");
    const antiga = await regra("Antiga");
    const com = (perfil: PerfilTributario) => ({
      ncm: NCM_REFRI,
      perfilTributarioId: perfil.id,
    });

    await gravado("COMPLETO", com(revenda));
    await gravado("COMPLETO-ST", { ...com(substituicao), cest: CEST_REFRI });
    await gravado("INATIVO", { ativo: false });
    await gravado("SEM-NCM", { perfilTributarioId: revenda.id });
    await gravado("SEM-REGRA", { ncm: NCM_REFRI });
    await gravado("REGRA-VELHA", com(antiga));
    await gravado("SEM-CEST", com(substituicao));

    const filtro = {
      perfisQueServem: [revenda.id.valor, substituicao.id.valor],
      perfisQueExigemCest: [substituicao.id.valor],
    };
    const skus = async (extra: object) => {
      const { total, itens } = await produtosSemDadosFiscais(prisma, {
        ...filtro,
        limite: 50,
        ...extra,
      });
      return { total, skus: itens.map(({ sku }) => sku).sort() };
    };

    expect(await skus({})).toEqual({
      total: 4,
      skus: ["REGRA-VELHA", "SEM-CEST", "SEM-NCM", "SEM-REGRA"],
    });
    expect(await skus({ termo: "sem-cest" })).toMatchObject({ skus: ["SEM-CEST"] });
    expect(await skus({ limite: 1 })).toMatchObject({ total: 4 });
    expect(await skus({ categoriaId: novoId().valor })).toMatchObject({ total: 0 });

    expect((await produtosPorPerfil(prisma)).get(revenda.id.valor)).toBe(2);
  });

  it("sem regra nenhuma cadastrada, todo produto ativo está pendente", async () => {
    await gravado("A1", { ncm: NCM_REFRI });

    const { total } = await produtosSemDadosFiscais(prisma, {
      perfisQueServem: [],
      perfisQueExigemCest: [],
      limite: 10,
    });
    expect(total).toBe(1);
  });
});
