import {
  type DomainError,
  err,
  ErroNaoEncontrado,
  ErroRegraNegocio,
  ok,
  type Result,
} from "@erp/domain";

import { ErroInfraestrutura } from "../../erros/ErroInfraestrutura.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type {
  BancoEmAtualizacao,
  CopiaGuardada,
  FerramentaDeBackup,
  PastaDeCopias,
} from "./portas.js";

/**
 * A ida e a volta de uma troca de versão (ADR-0034).
 *
 * A migração é o único momento em que o instalador mexe nos dados da loja, e a
 * cópia feita antes dela é o único caminho de volta: as feitas depois já têm o
 * estrago dentro.
 */

type BancoDaLoja = FerramentaDeBackup & BancoEmAtualizacao;

export class CopiarAntesDeAtualizar {
  constructor(
    private readonly banco: BancoDaLoja,
    private readonly pasta: PastaDeCopias,
    private readonly relogio: Relogio,
  ) {}

  /**
   * Copia o banco se a versão nova for mudá-lo.
   *
   * Sem migração a aplicar não há o que desfazer, e exigir a cópia impediria o
   * técnico de reinstalar por cima justamente para consertar a loja.
   *
   * @returns a cópia, ou `undefined` quando ela é dispensável.
   */
  async executar(
    migracoesDaVersaoNova: readonly string[],
  ): Promise<Result<CopiaGuardada | undefined, DomainError>> {
    const aplicadas = new Set(await this.banco.migracoesAplicadas());
    const muda = migracoesDaVersaoNova.some((migracao) => !aplicadas.has(migracao));

    // Sem nenhuma aplicada, o banco é de uma instalação que parou no começo.
    if (aplicadas.size === 0 || !muda) return ok(undefined);

    return copiar(this.banco, this.pasta, this.relogio, "ANTES_DE_ATUALIZAR");
  }
}

export class VoltarVersao {
  constructor(
    private readonly banco: BancoDaLoja,
    private readonly pasta: PastaDeCopias,
    private readonly relogio: Relogio,
  ) {}

  /** As cópias de antes de atualizar que restauram, da mais nova para a mais velha. */
  async copias(): Promise<readonly CopiaGuardada[]> {
    return (await this.pasta.listar())
      .filter((copia) => copia.origem === "ANTES_DE_ATUALIZAR" && copia.prova.restaurou)
      .sort((a, b) => b.criadaEm.getTime() - a.criadaEm.getTime());
  }

  /**
   * Devolve o banco ao que era antes da atualização.
   *
   * @returns as migrações do banco devolvido — as que o programa tem de ter.
   */
  async executar(nome: string): Promise<Result<readonly string[], DomainError>> {
    const caminho = await this.pasta.caminhoDe(nome);
    if (caminho === undefined) {
      return err(
        new ErroNaoEncontrado(
          "COPIA_NAO_ENCONTRADA",
          "Essa cópia não está mais na pasta.",
        ),
      );
    }

    // O sistema no ar gravaria no banco de outra versão assim que ele voltasse.
    if ((await this.banco.conexoesAbertas()) > 0) {
      return err(
        new ErroRegraNegocio(
          "SISTEMA_NO_AR",
          'O sistema ainda está usando o banco. Pare o serviço "ERP PDV — Servidor" e tente de novo.',
        ),
      );
    }

    const prova = await this.banco.provar(caminho);
    if (!prova.restaurou) {
      return err(
        new ErroRegraNegocio(
          "COPIA_NAO_RESTAURA",
          `Esta cópia não restaurou na conferência (${prova.motivo}).`,
        ),
      );
    }

    // O que se vendeu depois de atualizar sai do banco, mas não se perde.
    const antes = await copiar(
      this.banco,
      this.pasta,
      this.relogio,
      "ANTES_DE_RESTAURAR",
    );
    if (antes.isErr()) return err(antes.error);

    const substituido = await this.banco.substituir(caminho);
    if (substituido.isErr()) return err(substituido.error);

    return ok(prova.resumo.migracoes);
  }
}

/** Gera, prova e guarda. A cópia que não restaura fica na pasta, e é recusada. */
async function copiar(
  banco: FerramentaDeBackup,
  pasta: PastaDeCopias,
  relogio: Relogio,
  origem: "ANTES_DE_ATUALIZAR" | "ANTES_DE_RESTAURAR",
): Promise<Result<CopiaGuardada, DomainError>> {
  const criadaEm = relogio.agora();
  const gerado = await banco.gerar();
  if (gerado.isErr()) return err(gerado.error);

  const prova = await banco.provar(gerado.value.caminho);
  const copia = await pasta.guardar(gerado.value, { origem, criadaEm, prova });

  return prova.restaurou
    ? ok(copia)
    : err(
        new ErroInfraestrutura(
          "COPIA_NAO_RESTAURA",
          "A cópia de segurança foi feita, mas não passou na conferência.",
          { causa: prova.motivo },
        ),
      );
}
