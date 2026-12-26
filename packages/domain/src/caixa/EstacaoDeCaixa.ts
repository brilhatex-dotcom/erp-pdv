import { AggregateRoot } from "../shared/AggregateRoot.js";
import { ErroRegraNegocio, ErroValidacao } from "../shared/DomainError.js";
import type { Identificador } from "../shared/Identificador.js";
import { err, ok, type Result } from "../shared/Result.js";

/** Tempo de ir até o outro computador e digitar, e não mais que isso. */
export const MINUTOS_DO_CODIGO_DE_LIGACAO = 10;

/** O servidor anota o sinal uma vez por minuto: menos que isto acusaria caixa vivo. */
const MINUTOS_SEM_SINAL = 5;

export const TAMANHO_MAXIMO_NOME_ESTACAO = 40;

export type SituacaoDaEstacao =
  /** Criada, e o computador ainda não digitou o código. */
  "AGUARDANDO" | "LIGADA" | "DESLIGADA";

export interface DadosEstacaoDeCaixa {
  readonly id: Identificador;
  readonly nome: string;
  readonly criadaEm: Date;
  /** Resumo do código, nunca o código. */
  readonly codigo: { readonly resumo: string; readonly expiraEm: Date } | undefined;
  /** Resumo da chave com que o caixa se apresenta. */
  readonly credencial: string | undefined;
  readonly ligadaEm: Date | undefined;
  readonly desligadaEm: Date | undefined;
  /** A última vez que o caixa falou com o servidor. */
  readonly vistaEm: Date | undefined;
}

/**
 * Um computador de caixa que não é o servidor da loja (ADR-0036).
 *
 * ### Uma chave para cada caixa
 *
 * O caixa entrega vendas com a chave dele. Se o computador é vendido ou
 * roubado, desliga-se **aquele** — os outros continuam vendendo.
 *
 * ### O identificador fica, a chave troca
 *
 * Trocar o computador do "Caixa 2" gera um código novo para a mesma estação: o
 * caixa que ficou aberto nela continua sendo o dela, e a série fiscal também.
 * A chave antiga só morre quando a nova nasce — gerar um código por engano não
 * derruba o caixa que está vendendo.
 */
export class EstacaoDeCaixa extends AggregateRoot {
  readonly #nome: string;
  readonly #criadaEm: Date;
  readonly #vistaEm: Date | undefined;
  #codigo: DadosEstacaoDeCaixa["codigo"];
  #credencial: string | undefined;
  #ligadaEm: Date | undefined;
  #desligadaEm: Date | undefined;

  private constructor(dados: DadosEstacaoDeCaixa) {
    super(dados.id);
    this.#nome = dados.nome;
    this.#criadaEm = dados.criadaEm;
    this.#vistaEm = dados.vistaEm;
    this.#codigo = dados.codigo;
    this.#credencial = dados.credencial;
    this.#ligadaEm = dados.ligadaEm;
    this.#desligadaEm = dados.desligadaEm;
  }

  static criar(dados: {
    readonly id: Identificador;
    readonly nome: string;
    readonly criadaEm: Date;
  }): Result<EstacaoDeCaixa, ErroValidacao> {
    const nome = dados.nome.trim().replaceAll(/\s+/g, " ");

    if (nome === "" || nome.length > TAMANHO_MAXIMO_NOME_ESTACAO) {
      return err(
        new ErroValidacao(
          "NOME_DE_CAIXA_INVALIDO",
          `Dê um nome ao caixa, com até ${String(TAMANHO_MAXIMO_NOME_ESTACAO)} letras. Por exemplo: Caixa 2.`,
        ),
      );
    }

    return ok(
      new EstacaoDeCaixa({
        id: dados.id,
        nome,
        criadaEm: dados.criadaEm,
        codigo: undefined,
        credencial: undefined,
        ligadaEm: undefined,
        desligadaEm: undefined,
        vistaEm: undefined,
      }),
    );
  }

  /** Uso exclusivo do repositório. Ver `Produto.reconstituir` sobre não revalidar. */
  static reconstituir(dados: DadosEstacaoDeCaixa): EstacaoDeCaixa {
    return new EstacaoDeCaixa(dados);
  }

  get nome(): string {
    return this.#nome;
  }

  get criadaEm(): Date {
    return this.#criadaEm;
  }

  get codigo(): DadosEstacaoDeCaixa["codigo"] {
    return this.#codigo;
  }

  get credencial(): string | undefined {
    return this.#credencial;
  }

  get ligadaEm(): Date | undefined {
    return this.#ligadaEm;
  }

  get desligadaEm(): Date | undefined {
    return this.#desligadaEm;
  }

  get vistaEm(): Date | undefined {
    return this.#vistaEm;
  }

  get situacao(): SituacaoDaEstacao {
    if (this.#credencial !== undefined) return "LIGADA";

    return this.#desligadaEm === undefined ? "AGUARDANDO" : "DESLIGADA";
  }

  /**
   * Ligada, e calada há minutos: desligada da tomada ou fora da rede.
   *
   * O caixa pergunta ao servidor a cada poucos segundos. Calado, pode ter
   * vendas guardadas que o servidor ainda não conhece.
   */
  semSinal(agora: Date): boolean {
    if (this.situacao !== "LIGADA") return false;
    const visto = this.#vistaEm?.getTime() ?? 0;

    return agora.getTime() - visto > MINUTOS_SEM_SINAL * 60_000;
  }

  /** Um código novo invalida o anterior, mesmo que ainda estivesse no prazo. */
  oferecerCodigo(resumo: string, agora: Date): Date {
    const expiraEm = new Date(agora.getTime() + MINUTOS_DO_CODIGO_DE_LIGACAO * 60_000);
    this.#codigo = { resumo, expiraEm };

    return expiraEm;
  }

  /** O computador digitou o código. Ele serve uma vez só. */
  ligar(credencial: string, agora: Date): Result<void, ErroRegraNegocio> {
    if (this.#codigo === undefined || this.#codigo.expiraEm <= agora) {
      return err(codigoDeLigacaoInvalido());
    }

    this.#codigo = undefined;
    this.#credencial = credencial;
    this.#ligadaEm = agora;
    this.#desligadaEm = undefined;

    return ok(undefined);
  }

  /** Leva junto o código que ainda não foi usado. */
  desligar(agora: Date): void {
    this.#codigo = undefined;
    this.#credencial = undefined;
    this.#desligadaEm = agora;
  }
}

/**
 * Errado, vencido e já usado têm a mesma resposta: a saída é a mesma — gerar
 * outro —, e quem tenta adivinhar não descobre qual dos três foi.
 */
export function codigoDeLigacaoInvalido(): ErroRegraNegocio {
  return new ErroRegraNegocio(
    "CODIGO_DE_LIGACAO_INVALIDO",
    "Este código não serve: está errado, venceu ou já foi usado. Gere outro na retaguarda, em Computadores.",
  );
}
