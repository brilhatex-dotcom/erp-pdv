import { describe, expect, it } from "vitest";

import { Cliente } from "../cadastros/Cliente.js";
import { Empresa } from "../cadastros/Empresa.js";
import { CodigoBarras } from "../catalogo/CodigoBarras.js";
import { Produto } from "../catalogo/Produto.js";
import { Identificador } from "../shared/Identificador.js";
import { CNPJ } from "../valores/CNPJ.js";
import { Dinheiro } from "../valores/Dinheiro.js";
import { Documento } from "../valores/Documento.js";
import { Endereco } from "../valores/Endereco.js";
import { Quantidade } from "../valores/Quantidade.js";
import { Venda } from "../vendas/Venda.js";
import { NCM } from "./codigos.js";
import { type DadosParaANota, faltasParaANota, montarNota } from "./NotaDeConsumidor.js";
import { type ContextoFiscal, PerfilTributario } from "./PerfilTributario.js";

const id = (sufixo: number) =>
  Identificador.criar(
    `018f3a2b-7c1d-7e4f-8a9b-${sufixo.toString(16).padStart(12, "0")}`,
  ).unwrap();
const reais = (valor: string) => Dinheiro.deReais(valor).unwrap();
const AGORA = new Date("2026-12-26T15:00:00Z");
const CONTEXTO: ContextoFiscal = { regime: "SIMPLES_NACIONAL", dia: "2026-12-26" };
const DEPOIS_DA_REFORMA: ContextoFiscal = { ...CONTEXTO, dia: "2027-03-01" };

const EMPRESA = Empresa.criar({
  id: id(1),
  razaoSocial: "Mercadinho Bom Preço Ltda",
  cnpj: CNPJ.criar("11222333000181").unwrap(),
  regimeTributario: "SIMPLES_NACIONAL",
  endereco: Endereco.criar({
    logradouro: "Rua das Flores",
    numero: "10",
    bairro: "Centro",
    municipio: "São Paulo",
    uf: "SP",
    cep: "01001000",
  }).unwrap(),
}).unwrap();

const REVENDA = PerfilTributario.criar(
  id(2),
  { nome: "Revenda", situacaoIcms: "102", natureza: "5102" },
  CONTEXTO,
).unwrap();
const SUBSTITUICAO = PerfilTributario.criar(
  id(3),
  { nome: "Já pago", situacaoIcms: "500", natureza: "5405" },
  CONTEXTO,
).unwrap();

function produto(
  numero: number,
  fiscal: { readonly ncm?: string; readonly perfil?: Identificador } = {
    ncm: "22021000",
    perfil: REVENDA.id,
  },
): Produto {
  const criado = Produto.criar({
    id: id(numero),
    sku: `P${String(numero)}`,
    descricao: `Produto ${String(numero)}`,
    tipo: "UNITARIO",
    unidadeBase: "UN",
    precoVenda: reais("10,00"),
    // Só um deles: pão e hortifrúti não têm código de barras.
    codigoBarras:
      numero === 10 ? CodigoBarras.criar("7891000315507").unwrap() : undefined,
  }).unwrap();
  criado.definirDadosFiscais({
    origem: "0",
    ncm: fiscal.ncm === undefined ? undefined : NCM.criar(fiscal.ncm).unwrap(),
    perfilTributarioId: fiscal.perfil,
  });

  return criado;
}

function vendaDe(produtos: readonly Produto[]): Venda {
  const venda = Venda.iniciar({
    id: id(90),
    numero: 5,
    sessaoCaixaId: id(91),
    operadorId: id(92),
    estacaoId: id(93),
    abertaEm: AGORA,
  }).unwrap();
  for (const atual of produtos) {
    venda
      .adicionarItem({
        produtoId: atual.id,
        descricao: atual.descricao,
        quantidade: Quantidade.de("2", "UN").unwrap(),
        precoUnitario: atual.precoVenda,
      })
      .unwrap();
  }

  return venda;
}

function dados(
  produtos: readonly Produto[],
  sobrescritas: Partial<DadosParaANota> = {},
): DadosParaANota {
  return {
    venda: vendaDe(produtos),
    empresa: EMPRESA,
    produtos,
    perfis: [REVENDA, SUBSTITUICAO],
    contexto: CONTEXTO,
    ...sobrescritas,
  };
}

describe("montarNota", () => {
  it("🔑 leva os códigos do produto e da regra, e os valores fecham com a venda", () => {
    const produtos = [produto(10), produto(11)];
    const venda = vendaDe(produtos);
    venda.aplicarDescontoItem(1, reais("1,00")).unwrap();
    venda.aplicarDescontoVenda(reais("3,33")).unwrap();
    venda.registrarPagamento("PIX", reais("5,00")).unwrap();
    venda.registrarPagamento("DINHEIRO", reais("50,00")).unwrap();
    venda.finalizar(AGORA).unwrap();

    const nota = montarNota(dados(produtos, { venda })).unwrap();

    expect(nota.itens[0]).toMatchObject({
      numero: 1,
      codigo: "P10",
      codigoBarras: "7891000315507",
      descricao: "Produto 10",
      origem: "0",
      natureza: "5102",
      situacaoIcms: "102",
    });
    expect(nota.itens[1]?.codigoBarras).toBeUndefined();
    expect(nota.itens[0]?.ncm.valor).toBe("22021000");
    expect(nota.destinatario).toBeUndefined();
    expect(nota.pagamentos.map((pagamento) => pagamento.forma)).toEqual(["17", "01"]);

    const soma = (valores: readonly Dinheiro[]) =>
      valores.reduce((total, valor) => total + valor.centavos, 0n);
    const dosItens =
      soma(nota.itens.map((item) => item.valorBruto)) -
      soma(nota.itens.map((item) => item.desconto));
    const dosPagamentos =
      soma(nota.pagamentos.map((pagamento) => pagamento.valor)) - nota.troco.centavos;

    expect(nota.total.centavos).toBe(3567n);
    expect(dosItens).toBe(nota.total.centavos);
    expect(dosPagamentos).toBe(nota.total.centavos);
  });

  it("leva o CPF de quem se identificou, e só o de quem tem", () => {
    const cliente = (documento?: string) =>
      Cliente.criar({
        id: id(50),
        nome: "José da Silva",
        tipoPessoa: "FISICA",
        limiteCredito: Dinheiro.zero(),
        documento:
          documento === undefined ? undefined : Documento.criar(documento).unwrap(),
      }).unwrap();
    const com = (atual: Cliente) =>
      montarNota(dados([produto(10)], { cliente: atual })).unwrap().destinatario;

    expect(com(cliente("52998224725"))).toEqual({
      nome: "José da Silva",
      documento: "52998224725",
    });
    expect(com(cliente())).toBeUndefined();
  });

  it("🔑 produto sem os dados: diz qual é e o que falta, em português", () => {
    const erro = montarNota(
      dados([produto(10), produto(11, {}), produto(12, { perfil: SUBSTITUICAO.id })]),
    );

    expect(erro.isErr() && erro.error.categoria).toBe("REJEICAO_VALIDACAO");
    expect(erro.isErr() && erro.error.mensagem).toBe(
      "Produto 11: falta o NCM e falta a regra de imposto; Produto 12: falta o NCM e falta o CEST.",
    );
  });

  it("muitos produtos incompletos: os três primeiros e quantos mais", () => {
    const incompletos = [10, 11, 12, 13].map((numero) => produto(numero, {}));
    const mensagem = (produtos: readonly Produto[]) => {
      const nota = montarNota(dados(produtos));
      return nota.isErr() ? nota.error.mensagem : "";
    };

    expect(mensagem(incompletos)).toMatch(/Produto 12: .*; e mais 1 produto\.$/);
    expect(mensagem([...incompletos, produto(14, {})])).toMatch(/; e mais 2 produtos\.$/);
  });
});

describe("faltasParaANota", () => {
  it("regra que não existe mais na loja conta como falta de regra", () => {
    expect(
      faltasParaANota({ produtos: [produto(10)], perfis: [], contexto: CONTEXTO }),
    ).toEqual([
      { produtoId: id(10), descricao: "Produto 10", pendencias: ["SEM_REGRA"] },
    ]);
  });

  it("🔑 a partir da data da reforma, a regra precisa do código dela", () => {
    const comCodigo = PerfilTributario.criar(
      id(4),
      {
        nome: "Com código",
        situacaoIcms: "102",
        natureza: "5102",
        classificacaoReforma: "000001",
      },
      CONTEXTO,
    ).unwrap();
    const produtos = [
      produto(10),
      produto(11, { ncm: "22021000", perfil: comCodigo.id }),
    ];
    const perfis = [REVENDA, comCodigo];

    expect(faltasParaANota({ produtos, perfis, contexto: CONTEXTO })).toEqual([]);
    expect(
      faltasParaANota({ produtos, perfis, contexto: DEPOIS_DA_REFORMA }).map(
        (falta) => falta.pendencias,
      ),
    ).toEqual([["SEM_CLASSIFICACAO"]]);
  });
});
