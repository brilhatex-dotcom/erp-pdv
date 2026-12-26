import type { Cliente } from "../cadastros/Cliente.js";
import type { Empresa } from "../cadastros/Empresa.js";
import type { Produto } from "../catalogo/Produto.js";
import type { Identificador } from "../shared/Identificador.js";
import { err, ok, type Result } from "../shared/Result.js";
import type { Dinheiro } from "../valores/Dinheiro.js";
import type { Quantidade } from "../valores/Quantidade.js";
import type { Venda } from "../vendas/Venda.js";

import type { CEST, NCM, OrigemMercadoria } from "./codigos.js";
import { type PendenciaFiscal, pendenciasFiscais } from "./DadosFiscaisDoProduto.js";
import { ErroFiscal } from "./ErroFiscal.js";
import type { ContextoFiscal, PerfilTributario } from "./PerfilTributario.js";
import {
  classificacaoObrigatoriaDesde,
  type NaturezaDeVenda,
  type SituacaoIcms,
} from "./tabelaNfce.js";

/** Acima disto a mensagem deixa de caber na tela do caixa. */
const PRODUTOS_NA_MENSAGEM = 3;

export interface ItemDaNotaFiscal {
  readonly numero: number;
  readonly codigo: string;
  readonly codigoBarras?: string | undefined;
  readonly descricao: string;
  readonly ncm: NCM;
  readonly cest?: CEST | undefined;
  readonly origem: OrigemMercadoria;
  readonly natureza: NaturezaDeVenda;
  readonly situacaoIcms: SituacaoIcms;
  readonly classificacaoReforma?: string | undefined;
  readonly quantidade: Quantidade;
  readonly valorUnitario: Dinheiro;
  readonly valorBruto: Dinheiro;
  /** O desconto do item mais a parte dele no desconto da venda. */
  readonly desconto: Dinheiro;
}

export interface PagamentoDaNotaFiscal {
  /** Código `tPag` do layout. */
  readonly forma: string;
  readonly valor: Dinheiro;
}

/** Tudo o que vai numa NFC-e, já conferido, na linguagem do ERP. */
export interface NotaDeConsumidor {
  readonly emitente: Empresa;
  /** Só quando a venda identificou um cliente com CPF ou CNPJ. */
  readonly destinatario?:
    { readonly nome: string; readonly documento: string } | undefined;
  readonly itens: readonly ItemDaNotaFiscal[];
  readonly pagamentos: readonly PagamentoDaNotaFiscal[];
  readonly troco: Dinheiro;
  readonly total: Dinheiro;
}

export interface DadosParaANota {
  readonly venda: Venda;
  readonly empresa: Empresa;
  readonly cliente?: Cliente | undefined;
  readonly produtos: readonly Produto[];
  readonly perfis: readonly PerfilTributario[];
  readonly contexto: ContextoFiscal;
}

/** O que falta num produto para a nota desta venda sair. */
export interface FaltaNoProduto {
  readonly produtoId: Identificador;
  readonly descricao: string;
  readonly pendencias: readonly (PendenciaFiscal | "SEM_CLASSIFICACAO")[];
}

const EM_PORTUGUES: Readonly<Record<FaltaNoProduto["pendencias"][number], string>> = {
  SEM_NCM: "falta o NCM",
  SEM_CEST: "falta o CEST",
  SEM_REGRA: "falta a regra de imposto",
  REGRA_NAO_SERVE: "a regra de imposto não serve mais",
  SEM_CLASSIFICACAO: "falta o código da reforma na regra de imposto",
};

/** Os produtos da venda que ainda não podem sair numa nota. */
export function faltasParaANota(
  dados: Pick<DadosParaANota, "produtos" | "perfis" | "contexto">,
): readonly FaltaNoProduto[] {
  const { contexto } = dados;
  const obrigatoria = classificacaoObrigatoriaDesde(contexto.regime, contexto.dia);
  const exigeClassificacao = obrigatoria !== undefined && obrigatoria <= contexto.dia;

  return dados.produtos.flatMap((produto) => {
    const perfil = perfilDe(produto, dados.perfis);
    const pendencias: FaltaNoProduto["pendencias"][number][] = [
      ...pendenciasFiscais(produto, perfil, contexto),
    ];

    if (exigeClassificacao && perfil !== undefined && !perfil.classificacaoReforma) {
      pendencias.push("SEM_CLASSIFICACAO");
    }

    return pendencias.length === 0
      ? []
      : [{ produtoId: produto.id, descricao: produto.descricao, pendencias }];
  });
}

/**
 * Monta a nota de uma venda, ou diz o que falta.
 *
 * A conferência vem antes de reservar o número: nota que nem saiu da loja não
 * gasta numeração, e não deixa lacuna para inutilizar depois.
 */
export function montarNota(dados: DadosParaANota): Result<NotaDeConsumidor, ErroFiscal> {
  const { venda, cliente } = dados;

  const faltas = faltasParaANota(dados);
  if (faltas.length > 0) {
    return err(new ErroFiscal("REJEICAO_VALIDACAO", descreverFaltas(faltas)));
  }

  const produtos = new Map(dados.produtos.map((produto) => [produto.id.valor, produto]));

  return ok({
    emitente: dados.empresa,
    destinatario:
      cliente?.documento === undefined
        ? undefined
        : { nome: cliente.nome, documento: cliente.documento.valor },
    itens: venda.itens.map((item) => {
      // Conferido acima: todo produto da venda tem NCM e regra que serve.
      const produto = produtos.get(item.produtoId.valor) as Produto;
      const perfil = perfilDe(produto, dados.perfis) as PerfilTributario;

      return {
        numero: item.numero,
        codigo: produto.sku,
        codigoBarras: produto.codigoBarras?.valor,
        descricao: item.descricao,
        ncm: produto.ncm as NCM,
        cest: produto.cest,
        origem: produto.origem,
        natureza: perfil.natureza,
        situacaoIcms: perfil.situacaoIcms,
        classificacaoReforma: perfil.classificacaoReforma,
        quantidade: item.quantidade,
        valorUnitario: item.precoUnitario,
        valorBruto: item.totalBruto,
        desconto: item.totalBruto.subtrair(item.total),
      };
    }),
    pagamentos: venda.pagamentos.map((pagamento) => ({
      forma: pagamento.forma.codigoFiscal,
      valor: pagamento.valor,
    })),
    troco: venda.troco,
    total: venda.total,
  });
}

function perfilDe(
  produto: Produto,
  perfis: readonly PerfilTributario[],
): PerfilTributario | undefined {
  const { perfilTributarioId } = produto;

  return perfilTributarioId === undefined
    ? undefined
    : perfis.find((perfil) => perfil.id.equals(perfilTributarioId));
}

function descreverFaltas(faltas: readonly FaltaNoProduto[]): string {
  const descritas = faltas
    .slice(0, PRODUTOS_NA_MENSAGEM)
    .map(
      ({ descricao, pendencias }) =>
        `${descricao}: ${pendencias.map((codigo) => EM_PORTUGUES[codigo]).join(" e ")}`,
    )
    .join("; ");
  const resto = faltas.length - PRODUTOS_NA_MENSAGEM;

  return resto > 0
    ? `${descritas}; e mais ${String(resto)} ${resto === 1 ? "produto" : "produtos"}.`
    : `${descritas}.`;
}
