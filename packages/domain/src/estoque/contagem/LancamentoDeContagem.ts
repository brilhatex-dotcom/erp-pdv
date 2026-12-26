import { Entity } from "../../shared/Entity.js";
import { ErroValidacao } from "../../shared/DomainError.js";
import type { Identificador } from "../../shared/Identificador.js";
import { err, ok, type Result } from "../../shared/Result.js";
import type { Quantidade } from "../../valores/Quantidade.js";

/**
 * - `CONTAGEM`: alguém contou esta quantidade, neste lugar da loja.
 * - `ANULACAO`: aquele lançamento foi engano.
 * - `RECONTAGEM`: o que se contou deste produto até aqui não vale mais.
 */
export type TipoDeLancamento = "CONTAGEM" | "ANULACAO" | "RECONTAGEM";

/**
 * Teto por lançamento, na unidade do produto.
 *
 * O leitor de código de barras digita onde o cursor estiver. Com ele no campo
 * de quantidade, o próximo produto vira 7.891.000.100.103 unidades do anterior
 * — e o menor código de barras tem oito dígitos, um a mais do que cabe aqui.
 */
const QUANTIDADE_MAXIMA = 9_999_999n;

/** Folga para o relógio do celular, que não é o do servidor. */
const TOLERANCIA_DO_RELOGIO_MS = 5 * 60_000;

/** Papel esquecido há mais tempo que isso é ano ou mês digitado errado. */
const DIAS_PARA_TRAS = 7;

export interface DadosLancamento {
  readonly id: Identificador;
  readonly contagemId: Identificador;
  readonly produtoId: Identificador;
  readonly tipo: TipoDeLancamento;
  /** Na unidade do produto. Só em `CONTAGEM`. */
  readonly quantidade: Quantidade | undefined;
  /** Como a pessoa contou — "3 fardos". Só em `CONTAGEM`. */
  readonly informada: Quantidade | undefined;
  /** O instante a que a quantidade se refere. É com ele que o saldo se compara. */
  readonly contadoEm: Date;
  readonly registradoEm: Date;
  readonly usuarioId: Identificador;
  /** O lançamento desfeito. Só em `ANULACAO`. */
  readonly anulaId: Identificador | undefined;
}

type Autoria = Pick<DadosLancamento, "id" | "registradoEm" | "usuarioId">;

/**
 * Um fato da contagem. Imutável como os movimentos de estoque: corrigir é
 * lançar outro, e a loja consegue ver depois quem contou o quê.
 */
export class LancamentoDeContagem extends Entity {
  private constructor(private readonly dados: DadosLancamento) {
    super(dados.id);
  }

  static contar(
    dados: Autoria & {
      readonly contagemId: Identificador;
      readonly produtoId: Identificador;
      readonly quantidade: Quantidade;
      readonly informada: Quantidade;
      /** Quando foi contado, se não foi agora: a folha de papel digitada depois. */
      readonly contadoEm: Date | undefined;
    },
  ): Result<LancamentoDeContagem, ErroValidacao> {
    const { quantidade, registradoEm } = dados;

    if (quantidade.ehNegativa()) {
      return err(
        new ErroValidacao(
          "CONTAGEM_NEGATIVA",
          "A quantidade contada não pode ser negativa. Se não há nenhum, informe zero.",
        ),
      );
    }

    if (quantidade.milesimos > QUANTIDADE_MAXIMA * 1000n) {
      return err(
        new ErroValidacao(
          "CONTAGEM_ALTA_DEMAIS",
          "Quantidade alta demais. Confira se o leitor não digitou um código de barras aqui.",
        ),
      );
    }

    const contadoEm = instanteDaContagem(dados.contadoEm ?? registradoEm, registradoEm);
    if (contadoEm.isErr()) return err(contadoEm.error);

    return ok(
      new LancamentoDeContagem({
        ...dados,
        tipo: "CONTAGEM",
        contadoEm: contadoEm.unwrap(),
        anulaId: undefined,
      }),
    );
  }

  /** Desfaz este lançamento. */
  anular(por: Autoria): LancamentoDeContagem {
    return new LancamentoDeContagem({
      ...por,
      contagemId: this.contagemId,
      produtoId: this.produtoId,
      tipo: "ANULACAO",
      quantidade: undefined,
      informada: undefined,
      contadoEm: por.registradoEm,
      anulaId: this.id,
    });
  }

  /** Descarta o que já se contou do produto e o devolve a quem está contando. */
  static recontar(
    dados: Autoria & {
      readonly contagemId: Identificador;
      readonly produtoId: Identificador;
    },
  ): LancamentoDeContagem {
    return new LancamentoDeContagem({
      ...dados,
      tipo: "RECONTAGEM",
      quantidade: undefined,
      informada: undefined,
      contadoEm: dados.registradoEm,
      anulaId: undefined,
    });
  }

  /** Uso exclusivo do repositório. */
  static reconstituir(dados: DadosLancamento): LancamentoDeContagem {
    return new LancamentoDeContagem(dados);
  }

  get contagemId(): Identificador {
    return this.dados.contagemId;
  }

  get produtoId(): Identificador {
    return this.dados.produtoId;
  }

  get tipo(): TipoDeLancamento {
    return this.dados.tipo;
  }

  get quantidade(): Quantidade | undefined {
    return this.dados.quantidade;
  }

  get informada(): Quantidade | undefined {
    return this.dados.informada;
  }

  get contadoEm(): Date {
    return this.dados.contadoEm;
  }

  get registradoEm(): Date {
    return this.dados.registradoEm;
  }

  get usuarioId(): Identificador {
    return this.dados.usuarioId;
  }

  get anulaId(): Identificador | undefined {
    return this.dados.anulaId;
  }
}

function instanteDaContagem(
  informado: Date,
  registradoEm: Date,
): Result<Date, ErroValidacao> {
  const atraso = registradoEm.getTime() - informado.getTime();

  if (atraso < -TOLERANCIA_DO_RELOGIO_MS) {
    return err(
      new ErroValidacao(
        "CONTAGEM_NO_FUTURO",
        "A hora da contagem não pode ser depois de agora.",
      ),
    );
  }

  if (atraso > DIAS_PARA_TRAS * 24 * 60 * 60_000) {
    return err(
      new ErroValidacao(
        "CONTAGEM_ANTIGA",
        `A contagem só pode ser de até ${String(DIAS_PARA_TRAS)} dias atrás. Confira a data.`,
      ),
    );
  }

  return ok(atraso < 0 ? registradoEm : informado);
}

/** O que vale da contagem de um produto, depois das correções. */
export interface ContagemDoProduto {
  readonly produtoId: Identificador;
  /** Vazio quando alguém mandou recontar e ninguém contou ainda. */
  readonly lancamentos: readonly LancamentoDeContagem[];
}

/**
 * Aplica as anulações e os pedidos de recontagem, na ordem em que foram
 * gravados.
 *
 * O produto cujo único lançamento foi desfeito some da lista: é como se
 * ninguém o tivesse contado, que é o que aconteceu.
 */
export function contagemPorProduto(
  emOrdem: readonly LancamentoDeContagem[],
): readonly ContagemDoProduto[] {
  const produtos = new Map<
    string,
    { produtoId: Identificador; vigentes: LancamentoDeContagem[]; recontar: boolean }
  >();

  for (const lancamento of emOrdem) {
    const { produtoId } = lancamento;
    const produto = produtos.get(produtoId.valor) ?? {
      produtoId,
      vigentes: [],
      recontar: false,
    };
    produtos.set(produtoId.valor, produto);

    switch (lancamento.tipo) {
      case "CONTAGEM":
        produto.vigentes.push(lancamento);
        break;
      case "ANULACAO":
        produto.vigentes = produto.vigentes.filter(
          (atual) => lancamento.anulaId?.equals(atual.id) !== true,
        );
        break;
      case "RECONTAGEM":
        produto.vigentes = [];
        produto.recontar = true;
        break;
    }
  }

  return [...produtos.values()]
    .filter((produto) => produto.recontar || produto.vigentes.length > 0)
    .map(({ produtoId, vigentes }) => ({ produtoId, lancamentos: vigentes }));
}
