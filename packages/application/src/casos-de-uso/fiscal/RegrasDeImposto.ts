import {
  type ContextoFiscal,
  type DadosPerfilTributario,
  type DomainError,
  err,
  ErroConflito,
  ErroNaoEncontrado,
  type Identificador,
  modelosDePerfil,
  ok,
  PerfilTributario,
  type Result,
} from "@erp/domain";

import { auditar } from "../../auditoria/RegistroAuditoria.js";
import { agregarErros } from "../../erros/agregarErros.js";
import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";
import type { Repositorios } from "../../portas/repositorios/Repositorios.js";
import { contextoFiscal } from "./ConfigurarModuloFiscal.js";

interface Autoria {
  readonly usuarioId: Identificador;
  /** `AAAA-MM-DD`, no calendário da loja. */
  readonly dia: string;
}

export interface EntradaRegraDeImposto extends Autoria {
  /** Ausente cria. */
  readonly id?: Identificador | undefined;
  readonly dados: DadosPerfilTributario;
}

/**
 * As regras de imposto da loja (`PerfilTributario`).
 *
 * Toda mudança vai para a auditoria com o antes e o depois: a regra vale para
 * centenas de produtos, e imposto errado só aparece meses depois, na conversa
 * com o contador.
 */
export class DefinirRegraDeImposto {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly geradorId: GeradorId,
    private readonly relogio: Relogio,
  ) {}

  async executar(
    entrada: EntradaRegraDeImposto,
  ): Promise<Result<PerfilTributario, DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const contexto = await contextoFiscal(repositorios, entrada.dia);
      if (contexto.isErr()) return err(contexto.error);

      const atual =
        entrada.id === undefined
          ? undefined
          : await repositorios.perfisTributarios.porId(entrada.id);

      if (entrada.id !== undefined && atual === undefined) {
        return err(
          new ErroNaoEncontrado("PERFIL_NAO_ENCONTRADO", "Regra não encontrada."),
        );
      }

      const antes = atual === undefined ? undefined : resumir(atual);
      const gravada = this.#aplicar(atual, entrada.dados, contexto.unwrap());
      if (gravada.isErr()) return err(gravada.error);

      const perfil = gravada.unwrap();
      const homonimo = await repositorios.perfisTributarios.porNome(perfil.nomeBusca);

      if (homonimo !== undefined && !homonimo.id.equals(perfil.id)) {
        return err(
          new ErroConflito(
            "PERFIL_JA_EXISTE",
            `Já existe uma regra chamada ${homonimo.nome}.`,
            { perfilId: homonimo.id.valor },
          ),
        );
      }

      const depois = resumir(perfil);
      if (antes === depois) return ok(perfil);

      await repositorios.perfisTributarios.salvar(perfil);
      await this.#anotar(repositorios, perfil, entrada.usuarioId, antes);

      return ok(perfil);
    });
  }

  /**
   * Cria as regras mais usadas do varejo no regime da loja.
   *
   * Só as que faltam: apertar o botão duas vezes não duplica nada, e a regra que
   * o contador já ajustou não volta ao que era.
   */
  async criarAsMaisUsadas(
    autoria: Autoria,
  ): Promise<Result<readonly PerfilTributario[], DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const contexto = await contextoFiscal(repositorios, autoria.dia);
      if (contexto.isErr()) return err(contexto.error);

      const existentes = await repositorios.perfisTributarios.listar();
      const criadas: PerfilTributario[] = [];

      for (const modelo of modelosDePerfil(contexto.unwrap().regime)) {
        const jaTem = existentes.some(
          (perfil) =>
            perfil.situacaoIcms === modelo.situacaoIcms &&
            perfil.natureza === modelo.natureza,
        );
        if (jaTem) continue;

        const perfil = PerfilTributario.criar(
          this.geradorId.proximo(),
          modelo,
          contexto.unwrap(),
        ).unwrap();

        // Mesmo nome com outros códigos: a loja já usa a palavra para outra
        // coisa, e a regra dela vence.
        if (existentes.some((atual) => atual.nomeBusca === perfil.nomeBusca)) continue;

        await repositorios.perfisTributarios.salvar(perfil);
        await this.#anotar(repositorios, perfil, autoria.usuarioId, undefined);
        criadas.push(perfil);
      }

      return ok(criadas);
    });
  }

  #aplicar(
    atual: PerfilTributario | undefined,
    dados: DadosPerfilTributario,
    contexto: ContextoFiscal,
  ): Result<PerfilTributario, DomainError> {
    if (atual === undefined) {
      const criado = PerfilTributario.criar(this.geradorId.proximo(), dados, contexto);
      return criado.isErr() ? err(agregarErros(criado.error)) : ok(criado.unwrap());
    }

    const alterado = atual.alterar(dados, contexto);
    return alterado.isErr() ? err(agregarErros(alterado.error)) : ok(atual);
  }

  async #anotar(
    repositorios: Repositorios,
    perfil: PerfilTributario,
    usuarioId: Identificador,
    antes: string | undefined,
  ): Promise<void> {
    const depois = resumir(perfil);

    await auditar(repositorios, this.geradorId, {
      ocorridoEm: this.relogio.agora(),
      acao: "REGRA_DE_IMPOSTO_ALTERADA",
      usuarioId,
      descricao:
        antes === undefined
          ? `Regra de imposto criada: ${depois}`
          : `Regra de imposto alterada: de ${antes} para ${depois}`,
      entidade: "perfil_tributario",
      entidadeId: perfil.id,
      dados: { antes: antes ?? null, depois },
    });
  }
}

function resumir(perfil: PerfilTributario): string {
  return [
    `${perfil.nome} (CSOSN ${perfil.situacaoIcms}, CFOP ${perfil.natureza}`,
    ...(perfil.classificacaoReforma === undefined
      ? []
      : [`cClassTrib ${perfil.classificacaoReforma}`]),
    ...(perfil.ativo ? [] : ["desativada"]),
  ]
    .join(", ")
    .concat(")");
}
