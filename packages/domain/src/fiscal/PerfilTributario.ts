import { apenasDigitos, normalizarParaBusca, textoOpcional } from "@erp/utils";

import { AggregateRoot } from "../shared/AggregateRoot.js";
import { ErroValidacao } from "../shared/DomainError.js";
import type { Identificador } from "../shared/Identificador.js";
import { err, ok, type Result } from "../shared/Result.js";

import {
  combinacoesAceitas,
  type NaturezaDeVenda,
  type RegimeAtendido,
  type SituacaoIcms,
} from "./tabelaNfce.js";

const TAMANHO_MAXIMO_NOME = 60;

export interface DadosPerfilTributario {
  readonly nome: string;
  readonly situacaoIcms: SituacaoIcms;
  readonly natureza: NaturezaDeVenda;
  /**
   * `cClassTrib` da reforma, 6 números. Os 3 primeiros são o CST do IBS/CBS.
   *
   * Opcional enquanto o regime da loja não a exige; ver
   * `classificacaoObrigatoriaDesde`.
   */
  readonly classificacaoReforma?: string | undefined;
  readonly ativo?: boolean | undefined;
}

/** O regime e o dia contra os quais a regra é conferida. */
export interface ContextoFiscal {
  readonly regime: RegimeAtendido;
  /** `AAAA-MM-DD`, no calendário da loja. */
  readonly dia: string;
}

/**
 * Como uma família de produtos é tributada.
 *
 * Uma loja tem milhares de produtos e meia dúzia de jeitos de tributar. O
 * contador define os jeitos, com nome que a loja entende, e o produto aponta
 * para um deles — mudar a regra muda todos os produtos dela de uma vez.
 */
export class PerfilTributario extends AggregateRoot {
  #nome: string;
  #situacaoIcms: SituacaoIcms;
  #natureza: NaturezaDeVenda;
  #classificacaoReforma: string | undefined;
  #ativo: boolean;

  private constructor(id: Identificador, dados: DadosPerfilTributario) {
    super(id);
    this.#nome = dados.nome;
    this.#situacaoIcms = dados.situacaoIcms;
    this.#natureza = dados.natureza;
    this.#classificacaoReforma = dados.classificacaoReforma;
    this.#ativo = dados.ativo ?? true;
  }

  static criar(
    id: Identificador,
    dados: DadosPerfilTributario,
    contexto: ContextoFiscal,
  ): Result<PerfilTributario, ErroValidacao[]> {
    const conferidos = conferir(dados, contexto);

    return conferidos.isErr()
      ? err(conferidos.error)
      : ok(new PerfilTributario(id, conferidos.unwrap()));
  }

  /** Reconstrói um perfil já persistido. Não revalida — ver `Produto`. */
  static reconstituir(id: Identificador, dados: DadosPerfilTributario): PerfilTributario {
    return new PerfilTributario(id, dados);
  }

  get nome(): string {
    return this.#nome;
  }

  get nomeBusca(): string {
    return normalizarParaBusca(this.#nome);
  }

  get situacaoIcms(): SituacaoIcms {
    return this.#situacaoIcms;
  }

  get natureza(): NaturezaDeVenda {
    return this.#natureza;
  }

  get classificacaoReforma(): string | undefined {
    return this.#classificacaoReforma;
  }

  get ativo(): boolean {
    return this.#ativo;
  }

  /** Produto com ICMS já pago por substituição precisa do CEST na nota. */
  get exigeCest(): boolean {
    return this.#situacaoIcms === "500";
  }

  /**
   * Se a nota sairia com esta regra.
   *
   * Muda sem ninguém tocar no perfil: a loja que deixou de ser MEI, ou uma nota
   * técnica nova.
   */
  serveEm(contexto: ContextoFiscal): boolean {
    return this.#ativo && combinam(this.#situacaoIcms, this.#natureza, contexto);
  }

  alterar(
    dados: DadosPerfilTributario,
    contexto: ContextoFiscal,
  ): Result<void, ErroValidacao[]> {
    const conferidos = conferir(dados, contexto);
    if (conferidos.isErr()) return err(conferidos.error);

    const novos = conferidos.unwrap();
    this.#nome = novos.nome;
    this.#situacaoIcms = novos.situacaoIcms;
    this.#natureza = novos.natureza;
    this.#classificacaoReforma = novos.classificacaoReforma;
    this.#ativo = novos.ativo ?? true;

    return ok(undefined);
  }
}

function combinam(
  situacao: SituacaoIcms,
  natureza: NaturezaDeVenda,
  { regime, dia }: ContextoFiscal,
): boolean {
  return combinacoesAceitas(regime, dia)[situacao]?.includes(natureza) ?? false;
}

function conferir(
  dados: DadosPerfilTributario,
  contexto: ContextoFiscal,
): Result<DadosPerfilTributario, ErroValidacao[]> {
  const erros: ErroValidacao[] = [];
  const nome = dados.nome.trim();

  if (nome === "") {
    erros.push(new ErroValidacao("PERFIL_NOME_VAZIO", "Dê um nome para a regra."));
  } else if (nome.length > TAMANHO_MAXIMO_NOME) {
    erros.push(
      new ErroValidacao(
        "PERFIL_NOME_LONGO",
        `O nome deve ter no máximo ${String(TAMANHO_MAXIMO_NOME)} caracteres.`,
        { tamanho: nome.length },
      ),
    );
  }

  if (!combinam(dados.situacaoIcms, dados.natureza, contexto)) {
    erros.push(
      new ErroValidacao(
        "PERFIL_COMBINACAO_RECUSADA",
        `A nota seria recusada: o CSOSN ${dados.situacaoIcms} não combina com o CFOP ${dados.natureza} no regime da loja.`,
        { situacaoIcms: dados.situacaoIcms, natureza: dados.natureza },
      ),
    );
  }

  const classificacao = textoOpcional(dados.classificacaoReforma);
  const digitos = classificacao === undefined ? undefined : apenasDigitos(classificacao);

  if (digitos !== undefined && digitos.length !== 6) {
    erros.push(
      new ErroValidacao(
        "PERFIL_CLASSIFICACAO_INVALIDA",
        "A classificação da reforma (cClassTrib) tem 6 números.",
        { quantidadeInformada: digitos.length },
      ),
    );
  }

  if (erros.length > 0) return err(erros);

  return ok({ ...dados, nome, classificacaoReforma: digitos });
}
