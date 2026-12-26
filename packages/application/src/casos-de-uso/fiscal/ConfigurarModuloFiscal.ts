import {
  classificacaoObrigatoriaDesde,
  ConfiguracaoFiscal,
  type ContextoFiscal,
  type DomainError,
  type Empresa,
  err,
  type ErroRegraNegocio,
  type Identificador,
  impedimentoParaEmitir,
  ok,
  regimeAtendido,
  type Result,
} from "@erp/domain";

import { auditar } from "../../auditoria/RegistroAuditoria.js";
import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";
import type { Repositorios } from "../../portas/repositorios/Repositorios.js";

/** O que as telas precisam saber antes de mostrar qualquer campo de imposto. */
export interface SituacaoFiscal {
  readonly ativo: boolean;
  /** Por que não dá para emitir agora, mesmo com o módulo ligado. */
  readonly impedimento?: ErroRegraNegocio | undefined;
  /** Ausente quando o regime da loja ainda não é atendido. */
  readonly contexto?: ContextoFiscal | undefined;
  readonly classificacaoObrigatoriaDesde?: string | undefined;
}

export class ObterSituacaoFiscal {
  constructor(
    private readonly leitura: Pick<Repositorios, "configuracaoFiscal" | "empresa">,
  ) {}

  async executar(dia: string): Promise<SituacaoFiscal> {
    const configuracao = await this.leitura.configuracaoFiscal.atual();
    const empresa = await this.leitura.empresa.atual();
    const contexto = contextoDe(empresa, dia);

    return {
      ativo: configuracao?.ativo ?? false,
      impedimento: impedimentoParaEmitir(empresa),
      contexto,
      classificacaoObrigatoriaDesde:
        contexto === undefined
          ? undefined
          : classificacaoObrigatoriaDesde(contexto.regime, dia),
    };
  }
}

/** Liga ou desliga o módulo fiscal, e deixa na auditoria quem fez. */
export class DefinirModuloFiscal {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly geradorId: GeradorId,
    private readonly relogio: Relogio,
  ) {}

  async executar(entrada: {
    readonly ativo: boolean;
    readonly usuarioId: Identificador;
  }): Promise<Result<ConfiguracaoFiscal, DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const configuracao =
        (await repositorios.configuracaoFiscal.atual()) ??
        ConfiguracaoFiscal.desligada(this.geradorId.proximo());
      const antes = configuracao.ativo;

      if (entrada.ativo) {
        const ligada = configuracao.ligar(await repositorios.empresa.atual());
        if (ligada.isErr()) return err(ligada.error);
      } else {
        configuracao.desligar();
      }

      if (antes === configuracao.ativo) return ok(configuracao);

      await repositorios.configuracaoFiscal.salvar(configuracao);
      await auditar(repositorios, this.geradorId, {
        ocorridoEm: this.relogio.agora(),
        acao: "CONFIGURACAO_ALTERADA",
        usuarioId: entrada.usuarioId,
        descricao: configuracao.ativo ? "Nota fiscal ligada" : "Nota fiscal desligada",
        entidade: "configuracao_fiscal",
        entidadeId: configuracao.id,
        dados: { antes, depois: configuracao.ativo },
      });

      return ok(configuracao);
    });
  }
}

function contextoDe(
  empresa: Empresa | undefined,
  dia: string,
): ContextoFiscal | undefined {
  const regime = empresa?.regimeTributario;

  return regime !== undefined && regimeAtendido(regime) ? { regime, dia } : undefined;
}

/** O regime e o dia contra os quais conferir, ou por que não dá para conferir. */
export async function contextoFiscal(
  repositorios: Pick<Repositorios, "empresa">,
  dia: string,
): Promise<Result<ContextoFiscal, ErroRegraNegocio>> {
  const empresa = await repositorios.empresa.atual();
  const impedimento = impedimentoParaEmitir(empresa);
  if (impedimento !== undefined) return err(impedimento);

  // Sem impedimento, a empresa existe e o regime é um dos atendidos.
  return ok(contextoDe(empresa, dia) as ContextoFiscal);
}
