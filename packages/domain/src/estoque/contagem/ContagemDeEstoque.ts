import type { Produto } from "../../catalogo/Produto.js";
import { AggregateRoot } from "../../shared/AggregateRoot.js";
import { ErroRegraNegocio } from "../../shared/DomainError.js";
import type { Identificador } from "../../shared/Identificador.js";
import { err, ok, type Result } from "../../shared/Result.js";

export type SituacaoDaContagem = "ABERTA" | "CONFIRMADA" | "CANCELADA";

export interface CategoriaContada {
  readonly id: Identificador;
  /** Congelado na abertura: renomear a categoria não reescreve a contagem. */
  readonly nome: string;
}

/** Quem encerrou a contagem, e quando. */
export interface Encerramento {
  readonly em: Date;
  readonly porId: Identificador;
}

export interface DadosContagem {
  readonly id: Identificador;
  /** Ausente é a loja inteira. */
  readonly categoria: CategoriaContada | undefined;
  readonly abertaEm: Date;
  readonly abertaPorId: Identificador;
  readonly situacao: SituacaoDaContagem;
  readonly encerramento: Encerramento | undefined;
}

/**
 * Uma contagem do estoque da loja (ADR-0038).
 *
 * Só diz **o que** se conta e em que pé está. Os números ficam nos
 * `LancamentoDeContagem`, que várias pessoas gravam ao mesmo tempo: guardá-los
 * aqui faria um celular sobrescrever o que o outro acabou de contar.
 */
export class ContagemDeEstoque extends AggregateRoot {
  readonly #categoria: CategoriaContada | undefined;
  readonly #abertaEm: Date;
  readonly #abertaPorId: Identificador;
  #situacao: SituacaoDaContagem;
  #encerramento: Encerramento | undefined;

  private constructor(dados: DadosContagem) {
    super(dados.id);
    this.#categoria = dados.categoria;
    this.#abertaEm = dados.abertaEm;
    this.#abertaPorId = dados.abertaPorId;
    this.#situacao = dados.situacao;
    this.#encerramento = dados.encerramento;
  }

  static abrir(
    dados: Pick<DadosContagem, "id" | "categoria" | "abertaEm" | "abertaPorId">,
  ): ContagemDeEstoque {
    return new ContagemDeEstoque({
      ...dados,
      situacao: "ABERTA",
      encerramento: undefined,
    });
  }

  /** Uso exclusivo do repositório. */
  static reconstituir(dados: DadosContagem): ContagemDeEstoque {
    return new ContagemDeEstoque(dados);
  }

  /** Recusa o que chega depois de a contagem ter terminado. */
  exigirAberta(): Result<void, ErroRegraNegocio> {
    if (this.#situacao === "ABERTA") return ok(undefined);

    return err(
      new ErroRegraNegocio(
        "CONTAGEM_ENCERRADA",
        this.#situacao === "CONFIRMADA"
          ? "Esta contagem já foi confirmada. Para corrigir, conte de novo."
          : "Esta contagem foi cancelada.",
        { situacao: this.#situacao },
      ),
    );
  }

  /**
   * O produto pode ser contado aqui?
   *
   * De outra categoria não entra: quem confere uma contagem de bebidas não
   * espera achar arroz corrigido no meio. Desativado entra — o que sobrou de um
   * item fora de linha também está na prateleira.
   */
  exigirProduto(
    produto: Pick<Produto, "descricao" | "categoriaId">,
  ): Result<void, ErroRegraNegocio> {
    const categoria = this.#categoria;
    if (categoria === undefined || produto.categoriaId?.equals(categoria.id) === true) {
      return ok(undefined);
    }

    return err(
      new ErroRegraNegocio(
        "PRODUTO_FORA_DA_CONTAGEM",
        `${produto.descricao} não é da categoria ${categoria.nome}, que é a desta contagem.`,
      ),
    );
  }

  confirmar(por: Encerramento): Result<void, ErroRegraNegocio> {
    return this.#encerrar("CONFIRMADA", por);
  }

  cancelar(por: Encerramento): Result<void, ErroRegraNegocio> {
    return this.#encerrar("CANCELADA", por);
  }

  #encerrar(
    situacao: SituacaoDaContagem,
    por: Encerramento,
  ): Result<void, ErroRegraNegocio> {
    const aberta = this.exigirAberta();
    if (aberta.isErr()) return aberta;

    this.#situacao = situacao;
    this.#encerramento = por;

    return ok(undefined);
  }

  get categoria(): CategoriaContada | undefined {
    return this.#categoria;
  }

  /** Como a loja a chama: "Loja inteira" ou o nome da categoria. */
  get nome(): string {
    return this.#categoria?.nome ?? "Loja inteira";
  }

  get abertaEm(): Date {
    return this.#abertaEm;
  }

  get abertaPorId(): Identificador {
    return this.#abertaPorId;
  }

  get situacao(): SituacaoDaContagem {
    return this.#situacao;
  }

  get encerramento(): Encerramento | undefined {
    return this.#encerramento;
  }
}
