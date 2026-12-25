/**
 * Os caminhos que o Agente Local expõe.
 *
 * Num lugar só, porque cliente e servidor precisam concordar: caminho escrito
 * diferente nos dois lados não dá erro de compilação — dá 404 no meio de uma
 * venda offline, que é quando não há para onde escalar.
 */
export const ROTAS = {
  saude: "/saude",
  estado: "/estado",
  iniciarVenda: "/venda/iniciar",
  assumirVenda: "/venda/assumir",
  item: "/venda/item",
  pagamento: "/venda/pagamento",
  finalizar: "/venda/finalizar",
  cancelar: "/venda/cancelar",
  sincronizar: "/sincronizar",
  imprimirCupom: "/impressao/cupom",
  abrirGaveta: "/impressao/gaveta",
  impressora: "/impressora",
  testarImpressora: "/impressora/teste",
  escolherImpressora: "/impressora/escolha",
} as const;

/**
 * Porta do Agente Local.
 *
 * Fixa de propósito: a tela precisa encontrá-lo sem configuração, e pedir ao
 * lojista que digite uma porta é um chamado de suporte garantido. Escolhida
 * fora das faixas comuns de desenvolvimento e da 9100 das impressoras de rede.
 */
export const PORTA_AGENTE = 9787;

/** Onde a tela procura o Agente. Sempre a própria máquina. */
export const ENDERECO_AGENTE = `http://127.0.0.1:${String(PORTA_AGENTE)}`;

/**
 * Cabeçalho com o segredo de emparelhamento.
 *
 * O instalador grava o mesmo valor no Agente e no servidor da loja, e o servidor
 * o entrega à tela de quem entrou no caixa.
 * Ele **não** é a defesa principal — a defesa é o `Origin` conferido pelo
 * Agente, que o navegador não deixa forjar. Este cabeçalho é a segunda camada,
 * para o caso de um programa local qualquer resolver falar com o Agente.
 */
export const CABECALHO_SEGREDO = "x-erp-agente";

/**
 * Onde a tela pergunta em que caixa está (ADR-0036).
 *
 * Responde só no computador de um caixa ligado ao servidor, na mesma origem da
 * tela e sem segredo: o identificador é necessário antes do login, e não abre
 * porta nenhuma. No servidor da loja o caminho dá 404.
 */
export const CAMINHO_DA_ESTACAO = "/agente/estacao";

export interface EstacaoLigada {
  readonly id: string;
  /** Como a retaguarda a chama: "Caixa 2". */
  readonly nome: string;
}
