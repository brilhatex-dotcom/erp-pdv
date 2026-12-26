import {
  CNPJ,
  Empresa,
  Endereco,
  Identificador,
  InscricaoEstadual,
  type PerfilTributario,
  type RegimeTributario,
} from "@erp/domain";
import { beforeEach, describe, expect, it } from "vitest";

import { montarAmbiente } from "../../testes/dubles.js";
import { AlterarProduto } from "../catalogo/AlterarProduto.js";
import { CadastrarProduto } from "../catalogo/CadastrarProduto.js";
import type { FiscalBruto } from "../catalogo/interpretarProduto.js";
import { ClassificarProdutos } from "./ClassificarProdutos.js";
import { DefinirModuloFiscal, ObterSituacaoFiscal } from "./ConfigurarModuloFiscal.js";
import { DefinirRegraDeImposto } from "./RegrasDeImposto.js";

const USUARIO = Identificador.criar("018f3a2b-7c1d-7e4f-8a9b-1c2d3e4f9998").unwrap();
const AUSENTE = Identificador.criar("018f3a2b-7c1d-7e4f-8a9b-1c2d3e4f9999").unwrap();
const DIA = "2026-12-26";
const AUTORIA = { usuarioId: USUARIO, dia: DIA };

const REVENDA = {
  nome: "Revenda comum",
  situacaoIcms: "102",
  natureza: "5102",
} as const;

function montar() {
  const ambiente = montarAmbiente();
  const { unitOfWork, geradorId, relogio } = ambiente;

  return {
    ...ambiente,
    situacao: new ObterSituacaoFiscal(ambiente),
    modulo: new DefinirModuloFiscal(unitOfWork, geradorId, relogio),
    regras: new DefinirRegraDeImposto(unitOfWork, geradorId, relogio),
    classificar: new ClassificarProdutos(unitOfWork, geradorId, relogio),
    cadastrar: new CadastrarProduto(unitOfWork, geradorId),
    alterar: new AlterarProduto(unitOfWork, relogio, geradorId),
  };
}

let loja: ReturnType<typeof montar>;

beforeEach(() => {
  loja = montar();
});

function comEmpresa(regimeTributario: RegimeTributario = "SIMPLES_NACIONAL"): void {
  const empresa = Empresa.criar({
    id: AUSENTE,
    razaoSocial: "Mercadinho Bom Preço Ltda",
    cnpj: CNPJ.criar("11222333000181").unwrap(),
    inscricaoEstadual: InscricaoEstadual.criar("110042490114").unwrap(),
    regimeTributario,
    endereco: Endereco.criar({
      logradouro: "Rua das Flores",
      numero: "120",
      bairro: "Centro",
      municipio: "Campinas",
      uf: "SP",
      cep: "13010-000",
    }).unwrap(),
  }).unwrap();

  loja.empresa.definir(empresa);
}

async function regra(dados: object = {}): Promise<PerfilTributario> {
  return (
    await loja.regras.executar({ ...AUTORIA, dados: { ...REVENDA, ...dados } })
  ).unwrap();
}

async function produto(sku: string, fiscal?: FiscalBruto) {
  return loja.cadastrar.executar({
    sku,
    descricao: `Produto ${sku}`,
    tipo: "UNITARIO",
    unidadeBase: "UN",
    precoVenda: 990n,
    fiscal,
  });
}

async function codigoDoErro(
  resultado: Promise<{ isErr(): boolean; error?: unknown }>,
): Promise<string | undefined> {
  const { error } = await resultado;
  return (error as { codigo: string } | undefined)?.codigo;
}

describe("ligar a nota fiscal", () => {
  it("🔑 loja nova: desligada, e a leitura não grava nada", async () => {
    const situacao = await loja.situacao.executar(DIA);

    expect(situacao).toMatchObject({ ativo: false, contexto: undefined });
    expect(situacao.impedimento?.codigo).toBe("FISCAL_SEM_EMPRESA");
    expect(loja.configuracaoFiscal.configuracao).toBeUndefined();
  });

  it("liga, desliga, e a auditoria sabe quem fez", async () => {
    comEmpresa();

    (await loja.modulo.executar({ ativo: true, usuarioId: USUARIO })).unwrap();
    expect(await loja.situacao.executar(DIA)).toMatchObject({
      ativo: true,
      impedimento: undefined,
      contexto: { regime: "SIMPLES_NACIONAL", dia: DIA },
      classificacaoObrigatoriaDesde: "2027-03-01",
    });

    (await loja.modulo.executar({ ativo: false, usuarioId: USUARIO })).unwrap();

    expect(
      loja.auditoria.da("CONFIGURACAO_ALTERADA").map(({ descricao }) => descricao),
    ).toEqual(["Nota fiscal ligada", "Nota fiscal desligada"]);
  });

  it("repetir o mesmo pedido não suja a auditoria", async () => {
    (await loja.modulo.executar({ ativo: false, usuarioId: USUARIO })).unwrap();

    expect(loja.auditoria.da("CONFIGURACAO_ALTERADA")).toHaveLength(0);
  });

  it("regime que o sistema não atende é recusado", async () => {
    comEmpresa("REGIME_NORMAL");

    expect(
      await codigoDoErro(loja.modulo.executar({ ativo: true, usuarioId: USUARIO })),
    ).toBe("FISCAL_REGIME_NAO_ATENDIDO");
    expect((await loja.situacao.executar(DIA)).contexto).toBeUndefined();
  });
});

describe("regras de imposto", () => {
  beforeEach(() => {
    comEmpresa();
  });

  it("🔑 criar e alterar ficam na auditoria com o antes e o depois", async () => {
    const criada = await regra();
    await loja.regras.executar({
      ...AUTORIA,
      id: criada.id,
      dados: {
        ...REVENDA,
        natureza: "5101",
        classificacaoReforma: "000001",
        ativo: false,
      },
    });

    const [criacao, alteracao] = loja.auditoria.da("REGRA_DE_IMPOSTO_ALTERADA");
    expect(criacao?.descricao).toContain("Revenda comum (CSOSN 102, CFOP 5102)");
    expect(alteracao?.dados).toEqual({
      antes: "Revenda comum (CSOSN 102, CFOP 5102)",
      depois: "Revenda comum (CSOSN 102, CFOP 5101, cClassTrib 000001, desativada)",
    });
  });

  it("salvar sem mudar nada não suja a auditoria", async () => {
    const criada = await regra();
    await loja.regras.executar({ ...AUTORIA, id: criada.id, dados: REVENDA });

    expect(loja.auditoria.da("REGRA_DE_IMPOSTO_ALTERADA")).toHaveLength(1);
  });

  it("recusa nome repetido, combinação errada e regra que não existe", async () => {
    const criada = await regra();
    const executar = (id: Identificador | undefined, dados: object) =>
      codigoDoErro(
        loja.regras.executar({ ...AUTORIA, id, dados: { ...REVENDA, ...dados } }),
      );

    expect(await executar(undefined, { nome: "REVENDA COMUM" })).toBe("PERFIL_JA_EXISTE");
    expect(await executar(undefined, { nome: "X", natureza: "5405" })).toBe(
      "PERFIL_COMBINACAO_RECUSADA",
    );
    expect(await executar(criada.id, { natureza: "5405" })).toBe(
      "PERFIL_COMBINACAO_RECUSADA",
    );
    expect(await executar(AUSENTE, {})).toBe("PERFIL_NAO_ENCONTRADO");
  });

  it("🔑 as mais usadas entram uma vez só, sem mexer no que a loja já tem", async () => {
    await regra({ nome: "Minha revenda" });
    // Mesmo nome de um modelo, com outros códigos: vence o da loja.
    await regra({ nome: "Feito na loja", situacaoIcms: "400", natureza: "5101" });

    const criadas = (await loja.regras.criarAsMaisUsadas(AUTORIA)).unwrap();
    expect(criadas.map(({ nome }) => nome)).toEqual(["Imposto já pago (substituição)"]);

    expect((await loja.regras.criarAsMaisUsadas(AUTORIA)).unwrap()).toEqual([]);
    expect(loja.perfisTributarios.itens.size).toBe(3);
  });

  it("sem o cadastro da empresa não há regime contra o qual conferir", async () => {
    loja = montar();

    expect(await codigoDoErro(loja.regras.criarAsMaisUsadas(AUTORIA))).toBe(
      "FISCAL_SEM_EMPRESA",
    );
    expect(await codigoDoErro(loja.regras.executar({ ...AUTORIA, dados: REVENDA }))).toBe(
      "FISCAL_SEM_EMPRESA",
    );
  });
});

describe("dados fiscais no produto", () => {
  beforeEach(() => {
    comEmpresa();
  });

  it("cadastra com NCM, CEST, origem e regra", async () => {
    const { id } = await regra();
    const criado = (
      await produto("A1", {
        ncm: "2202.10.00",
        cest: "03.011.00",
        origem: "2",
        perfilTributarioId: id,
      })
    ).unwrap();

    expect(criado.ncm?.valor).toBe("22021000");
    expect(criado.cest?.valor).toBe("0301100");
    expect(criado.origem).toBe("2");
    expect(criado.perfilTributarioId?.equals(id)).toBe(true);
  });

  it("recusa código torto e regra que não existe", async () => {
    expect(await codigoDoErro(produto("A1", { ncm: "123" }))).toBe("NCM_INVALIDO");
    expect(await codigoDoErro(produto("A1", { perfilTributarioId: AUSENTE }))).toBe(
      "PERFIL_NAO_ENCONTRADO",
    );
  });

  it("🔑 salvar o produto sem os campos fiscais não os apaga", async () => {
    const { id } = (await produto("A1", { ncm: "22021000" })).unwrap();
    const salvar = async (fiscal?: FiscalBruto) =>
      (
        await loja.alterar.executar({
          id,
          sku: "A1",
          descricao: "Outro nome",
          precoVenda: 990n,
          ativo: true,
          usuarioId: USUARIO,
          podeAlterarPreco: false,
          fiscal,
        })
      ).unwrap();

    expect((await salvar()).ncm?.valor).toBe("22021000");
    // Vindo vazio, quem salvou viu o campo e o limpou.
    expect((await salvar({ ncm: " " })).ncm).toBeUndefined();
  });
});

describe("preencher vários produtos", () => {
  beforeEach(() => {
    comEmpresa();
  });

  it("🔑 só muda o que foi escolhido, e diz quantos mudaram", async () => {
    const { id } = await regra();
    const um = (await produto("A1", { ncm: "22021000" })).unwrap();
    const dois = (await produto("A2", { ncm: "19053100" })).unwrap();

    const quantos = await loja.classificar.executar({
      produtoIds: [um.id, dois.id],
      perfilTributarioId: id,
      cest: "0301100",
      usuarioId: USUARIO,
    });

    expect(quantos.unwrap()).toBe(2);
    expect(dois.ncm?.valor).toBe("19053100");
    expect(dois.perfilTributarioId?.equals(id)).toBe(true);
    expect(loja.auditoria.da("PRODUTOS_CLASSIFICADOS")[0]?.descricao).toBe(
      "2 produto(s) com dados fiscais preenchidos: regra Revenda comum, CEST 03.011.00",
    );
  });

  it("só o NCM também vale", async () => {
    const { id } = (await produto("A1")).unwrap();

    await loja.classificar.executar({
      produtoIds: [id],
      ncm: "22021000",
      usuarioId: USUARIO,
    });

    expect(loja.auditoria.da("PRODUTOS_CLASSIFICADOS")[0]?.descricao).toContain(
      "NCM 2202.10.00",
    );
  });

  it("nada escolhido, código torto e regra desativada são recusados", async () => {
    const desativada = await regra({ ativo: false });
    const pedir = (campos: object) =>
      codigoDoErro(
        loja.classificar.executar({
          produtoIds: [AUSENTE],
          usuarioId: USUARIO,
          ...campos,
        }),
      );

    expect(await pedir({})).toBe("CLASSIFICACAO_VAZIA");
    expect(await pedir({ cest: "1" })).toBe("CEST_INVALIDO");
    expect(await pedir({ perfilTributarioId: desativada.id })).toBe(
      "PERFIL_NAO_ENCONTRADO",
    );
  });

  it("nenhum produto encontrado não vira registro", async () => {
    const quantos = await loja.classificar.executar({
      produtoIds: [AUSENTE],
      ncm: "22021000",
      usuarioId: USUARIO,
    });

    expect(quantos.unwrap()).toBe(0);
    expect(loja.auditoria.da("PRODUTOS_CLASSIFICADOS")).toHaveLength(0);
  });
});
