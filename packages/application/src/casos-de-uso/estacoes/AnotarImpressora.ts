import { type Identificador, ok } from "@erp/domain";

import { type AcaoAuditada, auditar } from "../../auditoria/RegistroAuditoria.js";
import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";

/**
 * Anota quem mexeu na impressora de um caixa, **antes** de o Agente obedecer.
 *
 * A impressora é do computador, e quem a troca é o Agente dele, que não sabe
 * quem está na tela (ADR-0037). A gaveta que abre sem venda é a que o dono
 * procura quando falta dinheiro: por isso o teste dela também é anotado.
 */
export class AnotarImpressora {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly relogio: Relogio,
    private readonly geradorId: GeradorId,
  ) {}

  async executar(entrada: {
    readonly ajuste: "ESCOLHA" | "TESTE_DA_GAVETA";
    readonly estacaoId: Identificador;
    readonly usuarioId: Identificador;
    /** Como a tela a descreve: "TERMICA, no Windows". */
    readonly impressora: string;
  }): Promise<void> {
    const testou = entrada.ajuste === "TESTE_DA_GAVETA";
    const acao: AcaoAuditada = testou ? "GAVETA_ABERTA_NO_TESTE" : "IMPRESSORA_ESCOLHIDA";

    await this.unitOfWork.transacao(async (repositorios) => {
      // O caixa do computador do servidor não está na lista dos ligados.
      const estacao = await repositorios.estacoes.porId(entrada.estacaoId);
      const caixa = estacao?.nome ?? "Caixa do servidor";

      await auditar(repositorios, this.geradorId, {
        ocorridoEm: this.relogio.agora(),
        acao,
        usuarioId: entrada.usuarioId,
        entidade: "Estacao",
        entidadeId: entrada.estacaoId,
        descricao: `${caixa}: ${testou ? "gaveta aberta no teste" : "impressora trocada"} (${entrada.impressora})`,
      });

      return ok(undefined);
    });
  }
}
