import type {
  CodigoUnidade,
  ContagemDeEstoque,
  Dinheiro,
  Identificador,
  ItemConfirmado,
  LancamentoDeContagem,
  MovimentoConferido,
} from "@erp/domain";

/** Um produto contado, como o sistema o vê agora. */
export interface PosicaoDeEstoque {
  readonly produto: {
    readonly id: Identificador;
    readonly sku: string;
    readonly descricao: string;
    readonly unidade: CodigoUnidade;
  };
  /** Milésimos. */
  readonly saldo: bigint;
  /** Médio do estoque ou, sem ele, o do cadastro. Ausente é "não informado". */
  readonly custo: Dinheiro | undefined;
  readonly movimentos: readonly MovimentoConferido[];
}

export interface AlvoDaPosicao {
  readonly produtoId: Identificador;
  /** Traz os movimentos a partir daqui. Ausente, não traz nenhum. */
  readonly desde: Date | undefined;
}

/**
 * A contagem de estoque (ADR-0038).
 *
 * As duas leituras com trava existem porque contar e encerrar disputam a mesma
 * linha: um lançamento que entrasse depois de a confirmação ter somado tudo
 * ficaria gravado numa contagem encerrada, sem ter corrigido nada.
 */
export interface ContagemRepository {
  porId(id: Identificador): Promise<ContagemDeEstoque | undefined>;
  /** Segura o encerramento até o fim da transação. Não segura outros lançamentos. */
  paraLancar(id: Identificador): Promise<ContagemDeEstoque | undefined>;
  /** Espera os lançamentos em andamento e segura os próximos. */
  paraEncerrar(id: Identificador): Promise<ContagemDeEstoque | undefined>;
  abertas(): Promise<readonly ContagemDeEstoque[]>;
  salvar(contagem: ContagemDeEstoque): Promise<void>;

  lancamento(id: Identificador): Promise<LancamentoDeContagem | undefined>;
  /** Todos, na ordem em que foram gravados. Só cresce: o total serve de versão. */
  lancamentos(contagemId: Identificador): Promise<readonly LancamentoDeContagem[]>;
  lancar(lancamentos: readonly LancamentoDeContagem[]): Promise<void>;

  /**
   * Saldo e movimentos **do mesmo instante**.
   *
   * Lidos em duas consultas, uma venda concluída no meio apareceria nos
   * movimentos e não no saldo, e viraria uma falta que não existe.
   */
  posicoes(alvos: readonly AlvoDaPosicao[]): Promise<readonly PosicaoDeEstoque[]>;

  /** O que a confirmação encontrou, para a loja consultar depois. */
  guardarResultado(
    contagemId: Identificador,
    itens: readonly ItemConfirmado[],
  ): Promise<void>;
}
