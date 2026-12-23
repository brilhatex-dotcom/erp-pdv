import type { AvisoDeImpressao } from "@erp/agente-contrato";
import type { DadosCupom } from "@erp/printing";

import type { ApiDoBalcao } from "../api/servidor.js";
import type { Comprovante, VendaNoFio } from "../api/tipos.js";
import { agente } from "../balcao.js";
import { descreverPagamento } from "../formas.js";

/**
 * O comprovante sai pelo Agente Local quando ele existe, e pelo navegador
 * quando não.
 *
 * Os dois partem da **mesma resposta** do servidor (`/comprovante`), que já
 * vem marcada como não fiscal. Formatar duas vezes, uma para cada caminho, é
 * como um dos dois passaria a mostrar um total diferente.
 *
 * Imprimir **nunca** é erro de venda: a venda já está gravada quando isto
 * roda. Qualquer problema volta como aviso para a tela, nunca como exceção.
 *
 * ### A gaveta
 *
 * Abre quando entrou dinheiro — e só uma vez por venda. A loja que imprime sob
 * pedido abre a gaveta sem papel (`abrirGaveta`), e o comprovante pedido
 * depois não a abre de novo; a segunda via nunca abre, porque é papel, não
 * dinheiro.
 */

/** O aviso obrigatório do papel que a estação monta sozinha. */
const AVISO_NAO_FISCAL = "NÃO É DOCUMENTO FISCAL";

const COLUNAS = { 58: 32, 80: 48 } as const;

export type ResultadoImpressao =
  | { readonly via: "AGENTE"; readonly aviso?: string | undefined }
  | { readonly via: "NAVEGADOR"; readonly comprovante: Comprovante }
  | { readonly via: "FALHOU"; readonly aviso: string };

export async function imprimirComprovante(
  api: ApiDoBalcao,
  vendaId: string,
  opcoes: { readonly segundaVia: boolean; readonly abrirGaveta: boolean },
): Promise<ResultadoImpressao> {
  let comprovante: Comprovante;

  try {
    comprovante = await api.comprovante(vendaId);
  } catch {
    return {
      via: "FALHOU",
      aviso: "Comprovante não impresso. A venda foi registrada normalmente.",
    };
  }

  const ponte = await agente();

  if (ponte === undefined) return { via: "NAVEGADOR", comprovante };

  const impresso = await ponte.imprimirCupom({
    cupom: paraCupom(comprovante, opcoes.segundaVia),
    houveDinheiro:
      opcoes.abrirGaveta && !opcoes.segundaVia && teveDinheiro(comprovante.venda),
    colunas: COLUNAS[comprovante.larguraCupom],
  });

  return resultadoDe(impresso, comprovante);
}

/**
 * Estação com Agente e sem impressora nele imprime pelo navegador, na
 * impressora comum do Windows. Dar por impresso deixaria a loja sem papel e
 * sem saber por quê.
 */
function resultadoDe(
  impresso: AvisoDeImpressao,
  comprovante: Comprovante,
): ResultadoImpressao {
  switch (impresso.tipo) {
    case "SEM_IMPRESSORA":
      return { via: "NAVEGADOR", comprovante };
    case "NAO_IMPRESSO":
      return { via: "AGENTE", aviso: impresso.mensagem };
    case "IMPRESSO":
      return { via: "AGENTE" };
  }
}

/**
 * O comprovante da venda feita sem conexão — montado na própria estação.
 *
 * Sem servidor não há `/comprovante`, e é justamente quando a gaveta mais
 * precisa abrir: a venda em dinheiro acontece do mesmo jeito. O papel sai sem
 * número e marcado como venda sem conexão.
 */
export async function imprimirSemConexao(
  venda: VendaNoFio,
  dados: {
    readonly loja: string | undefined;
    readonly operador: string;
    readonly larguraCupom: 58 | 80;
    readonly abrirGaveta: boolean;
  },
): Promise<ResultadoImpressao> {
  // Sem a marca de treino: o treino não vende sem servidor (ADR-0026).
  const comprovante: Comprovante = {
    aviso: AVISO_NAO_FISCAL,
    treinamento: false,
    larguraCupom: dados.larguraCupom,
    loja: dados.loja === undefined ? undefined : { nome: dados.loja },
    operadorNome: dados.operador,
    emitidoEm: new Date().toISOString(),
    venda,
  };
  const ponte = await agente();

  if (ponte === undefined) return { via: "NAVEGADOR", comprovante };

  const impresso = await ponte.imprimirCupom({
    cupom: paraCupom(comprovante, false),
    houveDinheiro: dados.abrirGaveta && teveDinheiro(venda),
    colunas: COLUNAS[dados.larguraCupom],
  });

  return resultadoDe(impresso, comprovante);
}

/**
 * Abre a gaveta sem imprimir.
 *
 * Para a venda em dinheiro da loja que imprime sob pedido, e para a devolução
 * em dinheiro. Sem Agente não há gaveta para abrir, e isso não é aviso: é o
 * computador sem gaveta.
 */
export async function abrirGaveta(): Promise<string | undefined> {
  const ponte = await agente();

  return ponte?.abrirGaveta();
}

export function teveDinheiro(venda: VendaNoFio): boolean {
  return venda.pagamentos.some((pagamento) => pagamento.forma === "DINHEIRO");
}

const TREINAMENTO = "TREINAMENTO - SEM VALOR";

/** Quem numera é o servidor: a venda da estação ainda não tem número. */
export function semNumero(venda: VendaNoFio): boolean {
  return venda.numero === 0;
}

/** Os avisos que vão no alto do papel. */
export function avisosDoComprovante(
  comprovante: Comprovante,
  segundaVia: boolean,
): readonly string[] {
  return [
    ...(comprovante.treinamento ? [TREINAMENTO] : []),
    ...(semNumero(comprovante.venda) ? ["VENDA SEM CONEXAO"] : []),
    ...(comprovante.venda.status === "CANCELADA" ? ["VENDA CANCELADA"] : []),
    ...(segundaVia ? ["SEGUNDA VIA"] : []),
  ];
}

export function paraCupom(comprovante: Comprovante, segundaVia: boolean): DadosCupom {
  const { venda, loja } = comprovante;

  return {
    loja: {
      nome: loja?.nome ?? "COMPROVANTE DE VENDA",
      endereco: loja?.endereco,
      documento: loja?.cnpj,
    },
    numero: venda.numero,
    emitidoEm: new Date(venda.finalizadaEm ?? comprovante.emitidoEm),
    operador: comprovante.operadorNome,
    itens: itensDoCupom(venda),
    subtotal: venda.subtotal,
    descontoTotal: venda.descontoTotal,
    total: venda.total,
    pagamentos: pagamentosDoCupom(venda),
    troco: venda.troco,
    cliente: comprovante.clienteNome,
    avisos: avisosDoComprovante(comprovante, segundaVia),
    semValorFiscal: true,
  };
}

function itensDoCupom(venda: VendaNoFio): DadosCupom["itens"] {
  return venda.itens.map((item) => ({
    numero: item.numero,
    descricao: item.descricao,
    quantidade: item.quantidade.milesimos,
    unidade: item.quantidade.unidade.toLowerCase(),
    precoUnitario: item.precoUnitario,
    total: item.total,
  }));
}

function pagamentosDoCupom(venda: VendaNoFio): DadosCupom["pagamentos"] {
  return venda.pagamentos.map((pagamento) => ({
    descricao: descreverPagamento(pagamento.forma, pagamento.confirmacao),
    valor: pagamento.valor,
  }));
}
