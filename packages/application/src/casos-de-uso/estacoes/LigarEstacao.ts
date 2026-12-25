import {
  codigoDeLigacaoInvalido,
  type DomainError,
  err,
  ErroConflito,
  ErroNaoEncontrado,
  EstacaoDeCaixa,
  type Identificador,
  ok,
  type Result,
} from "@erp/domain";

import { type AcaoAuditada, auditar } from "../../auditoria/RegistroAuditoria.js";
import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";
import type { Repositorios } from "../../portas/repositorios/Repositorios.js";

/** O que o domínio não sabe fazer: sortear e resumir segredos. */
export interface SegredosDeEstacao {
  /** Curto, para uma pessoa digitar no outro computador. */
  novoCodigo(): string;
  novaCredencial(): string;
  resumo(segredo: string): string;
}

/** O código em claro existe uma vez só, nesta resposta. */
export interface CodigoOferecido {
  readonly estacao: EstacaoDeCaixa;
  readonly codigo: string;
  readonly expiraEm: Date;
}

/**
 * Liga à loja o computador de outro caixa (ADR-0036).
 *
 * A retaguarda dá nome ao caixa e mostra um código; o computador o digita e
 * recebe a chave dele. O código passa por uma pessoa e por isso é curto, vence
 * em minutos e serve uma vez; a chave só passa entre as máquinas.
 */
export class LigarEstacao {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly relogio: Relogio,
    private readonly geradorId: GeradorId,
    private readonly segredos: SegredosDeEstacao,
  ) {}

  async adicionar(entrada: {
    readonly nome: string;
    readonly usuarioId: Identificador;
  }): Promise<Result<CodigoOferecido, DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const criada = EstacaoDeCaixa.criar({
        id: this.geradorId.proximo(),
        nome: entrada.nome,
        criadaEm: this.relogio.agora(),
      });
      if (criada.isErr()) return err(criada.error);

      const estacao = criada.unwrap();
      const existentes = await repositorios.estacoes.todas();

      // Dois "Caixa 2" na lista, e ninguém sabe qual desligar.
      if (existentes.some(({ nome }) => mesmoNome(nome, estacao.nome))) {
        return err(
          new ErroConflito(
            "CAIXA_JA_EXISTE",
            `Já existe um caixa chamado ${estacao.nome}. Para trocar o computador dele, use "Gerar código" na linha dele.`,
          ),
        );
      }

      return ok(await this.#oferecer(repositorios, estacao, entrada.usuarioId));
    });
  }

  /** Para o código que venceu, e para trocar o computador de um caixa. */
  async novoCodigo(entrada: {
    readonly id: Identificador;
    readonly usuarioId: Identificador;
  }): Promise<Result<CodigoOferecido, DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const estacao = await repositorios.estacoes.porId(entrada.id);
      if (estacao === undefined) return err(naoEncontrada());

      return ok(await this.#oferecer(repositorios, estacao, entrada.usuarioId));
    });
  }

  /** O outro computador, com o código que alguém digitou nele. */
  async ligar(
    codigo: string,
  ): Promise<
    Result<{ readonly estacao: EstacaoDeCaixa; readonly credencial: string }, DomainError>
  > {
    return this.unitOfWork.transacao(async (repositorios) => {
      const estacao = await repositorios.estacoes.porCodigo(
        this.segredos.resumo(normalizar(codigo)),
      );
      if (estacao === undefined) return err(codigoDeLigacaoInvalido());

      const agora = this.relogio.agora();
      const credencial = this.segredos.novaCredencial();
      const ligada = estacao.ligar(this.segredos.resumo(credencial), agora);
      if (ligada.isErr()) return err(ligada.error);

      await repositorios.estacoes.salvar(estacao);
      // Sem `usuarioId`: o código prova que alguém da loja o entregou, não quem
      // o digitou. Quem o gerou está no registro anterior.
      await this.#auditar(repositorios, estacao, agora, {
        acao: "COMPUTADOR_LIGADO",
        descricao: `Computador ligado como ${estacao.nome}`,
      });

      return ok({ estacao, credencial });
    });
  }

  /** O computador foi vendido, roubado ou saiu de uso: a chave dele morre agora. */
  async desligar(entrada: {
    readonly id: Identificador;
    readonly usuarioId: Identificador;
  }): Promise<Result<EstacaoDeCaixa, DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const estacao = await repositorios.estacoes.porId(entrada.id);
      if (estacao === undefined) return err(naoEncontrada());

      const agora = this.relogio.agora();
      estacao.desligar(agora);

      await repositorios.estacoes.salvar(estacao);
      await this.#auditar(repositorios, estacao, agora, {
        acao: "COMPUTADOR_DESLIGADO",
        descricao: `${estacao.nome} desligado: o computador dele não entrega mais vendas`,
        usuarioId: entrada.usuarioId,
      });

      return ok(estacao);
    });
  }

  async #oferecer(
    repositorios: Repositorios,
    estacao: EstacaoDeCaixa,
    usuarioId: Identificador,
  ): Promise<CodigoOferecido> {
    const agora = this.relogio.agora();
    const codigo = this.segredos.novoCodigo();
    const expiraEm = estacao.oferecerCodigo(
      this.segredos.resumo(normalizar(codigo)),
      agora,
    );

    await repositorios.estacoes.salvar(estacao);
    await this.#auditar(repositorios, estacao, agora, {
      acao: "CODIGO_DE_CAIXA_GERADO",
      descricao: `Código gerado para ligar um computador como ${estacao.nome}`,
      usuarioId,
    });

    return { estacao, codigo, expiraEm };
  }

  async #auditar(
    repositorios: Repositorios,
    estacao: EstacaoDeCaixa,
    ocorridoEm: Date,
    registro: {
      readonly acao: AcaoAuditada;
      readonly descricao: string;
      readonly usuarioId?: Identificador;
    },
  ): Promise<void> {
    await auditar(repositorios, this.geradorId, {
      ocorridoEm,
      ...registro,
      entidade: "estacao",
      entidadeId: estacao.id,
    });
  }
}

/** Quem digita não precisa acertar o traço nem a maiúscula. */
function normalizar(codigo: string): string {
  return codigo.toUpperCase().replaceAll(/[^A-Z0-9]/g, "");
}

function mesmoNome(um: string, outro: string): boolean {
  return um.localeCompare(outro, "pt-BR", { sensitivity: "base" }) === 0;
}

function naoEncontrada(): ErroNaoEncontrado {
  return new ErroNaoEncontrado("CAIXA_NAO_ENCONTRADO", "Este caixa não existe mais.");
}
