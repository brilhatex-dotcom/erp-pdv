import {
  type ContagemDeEstoque,
  type DomainError,
  err,
  ErroConflito,
  ErroNaoAutorizado,
  ErroRegraNegocio,
  type Identificador,
  type ItemConfirmado,
  MovimentoEstoque,
  ok,
  Quantidade,
  type Result,
} from "@erp/domain";

import { auditar } from "../../auditoria/RegistroAuditoria.js";
import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";

import { montarConferencia } from "./ConferirContagem.js";
import { contagemNaoEncontrada } from "./ContarEstoque.js";

export interface ResumoDaContagem {
  readonly conferidos: number;
  /** Os que tinham diferença. */
  readonly corrigidos: number;
}

/**
 * Terminar a contagem: corrigir o estoque com ela, ou jogá-la fora (ADR-0038).
 *
 * Quem confirma é o gerente ou o administrador, e nunca só quem contou: uma
 * falta que se corrige sozinha é uma falta que ninguém investiga.
 */
export class EncerrarContagem {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly relogio: Relogio,
    private readonly geradorId: GeradorId,
  ) {}

  /**
   * Corrige o estoque, tudo ou nada.
   *
   * O ajuste é a **diferença**, e nunca "o saldo passa a ser 18". Uma venda que
   * termine enquanto isto grava soma-se à correção em vez de ser apagada por
   * ela — é o que faz a loja poder confirmar com o caixa atendendo.
   */
  async confirmar(entrada: {
    readonly contagemId: Identificador;
    /** A da conferência que o gerente está vendo. */
    readonly versao: number;
    readonly usuarioId: Identificador;
  }): Promise<Result<ResumoDaContagem, DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const contagem = await repositorios.contagens.paraEncerrar(entrada.contagemId);
      if (contagem === undefined) return err(contagemNaoEncontrada());

      // Antes de conferir: numa contagem já encerrada, o motivo é esse, e não
      // uma diferença que a própria confirmação fez sumir.
      const aberta = contagem.exigirAberta();
      if (aberta.isErr()) return err(aberta.error);

      const agora = this.relogio.agora();

      const conferencia = await montarConferencia(repositorios.contagens, contagem.id);
      if (conferencia.versao !== entrada.versao) {
        return err(
          new ErroConflito(
            "CONTAGEM_MUDOU",
            "Contaram mais produtos enquanto você conferia. Confira de novo antes de confirmar.",
          ),
        );
      }

      const itens: ItemConfirmado[] = [];
      const ajustes: MovimentoEstoque[] = [];

      for (const { produto, resultado, custo } of conferencia.itens) {
        if (resultado.situacao === "RECONTAR") {
          return err(
            new ErroRegraNegocio(
              "CONTAGEM_COM_DUVIDA",
              `Não dá para saber o estoque de ${produto.descricao}. Mande recontar antes de confirmar.`,
              { produtoId: produto.id.valor, motivo: resultado.motivo },
            ),
          );
        }

        const { contado, esperado, diferenca } = resultado;
        itens.push({ produtoId: produto.id, contado, esperado, custo });

        if (diferenca !== 0n) {
          ajustes.push(
            this.#ajuste(contagem, {
              produtoId: produto.id,
              diferenca: Quantidade.deMilesimos(diferenca, produto.unidade).unwrap(),
              usuarioId: entrada.usuarioId,
              agora,
            }),
          );
        }
      }

      if (itens.length === 0) {
        return err(
          new ErroRegraNegocio(
            "CONTAGEM_VAZIA",
            "Nenhum produto foi contado. Conte ao menos um, ou cancele a contagem.",
          ),
        );
      }

      contagem.confirmar({ em: agora, porId: entrada.usuarioId }).unwrap();

      await repositorios.estoque.registrarAjustes(ajustes);
      await repositorios.contagens.guardarResultado(contagem.id, itens);
      await repositorios.contagens.salvar(contagem);

      const resumo = { conferidos: itens.length, corrigidos: ajustes.length };
      await auditar(repositorios, this.geradorId, {
        ocorridoEm: agora,
        acao: "CONTAGEM_CONFIRMADA",
        usuarioId: entrada.usuarioId,
        descricao: `Contagem confirmada (${contagem.nome}): ${plural(resumo.conferidos, "produto conferido", "produtos conferidos")}, ${plural(resumo.corrigidos, "corrigido", "corrigidos")}`,
        entidade: "contagem",
        entidadeId: contagem.id,
        dados: resumo,
      });

      return ok(resumo);
    });
  }

  async cancelar(entrada: {
    readonly contagemId: Identificador;
    readonly usuarioId: Identificador;
    /** Quem não pode confirmar só cancela a que abriu por engano, ainda vazia. */
    readonly podeConfirmar: boolean;
  }): Promise<Result<void, DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const contagem = await repositorios.contagens.paraEncerrar(entrada.contagemId);
      if (contagem === undefined) return err(contagemNaoEncontrada());

      const aberta = contagem.exigirAberta();
      if (aberta.isErr()) return err(aberta.error);

      const lancamentos = await repositorios.contagens.lancamentos(contagem.id);
      if (!entrada.podeConfirmar && lancamentos.length > 0) {
        return err(
          new ErroNaoAutorizado(
            "CONTAGEM_EM_ANDAMENTO",
            "Já contaram produtos aqui. Só o gerente pode cancelar esta contagem.",
          ),
        );
      }

      const agora = this.relogio.agora();
      contagem.cancelar({ em: agora, porId: entrada.usuarioId }).unwrap();

      await repositorios.contagens.salvar(contagem);
      await auditar(repositorios, this.geradorId, {
        ocorridoEm: agora,
        acao: "CONTAGEM_CANCELADA",
        usuarioId: entrada.usuarioId,
        descricao: `Contagem cancelada (${contagem.nome}): o estoque não mudou`,
        entidade: "contagem",
        entidadeId: contagem.id,
      });

      return ok(undefined);
    });
  }

  #ajuste(
    contagem: ContagemDeEstoque,
    dados: {
      readonly produtoId: Identificador;
      readonly diferenca: Quantidade;
      readonly usuarioId: Identificador;
      readonly agora: Date;
    },
  ): MovimentoEstoque {
    const falta = dados.diferenca.ehNegativa();

    // `unwrap`: diferença diferente de zero e com motivo é sempre um movimento
    // válido. Se um dia não for, é defeito, e a transação inteira volta atrás.
    return MovimentoEstoque.criar({
      id: this.geradorId.proximo(),
      produtoId: dados.produtoId,
      tipo: falta ? "AJUSTE_NEGATIVO" : "AJUSTE_POSITIVO",
      quantidade: falta ? dados.diferenca.negar() : dados.diferenca,
      origem: { tipo: "INVENTARIO", documentoId: contagem.id },
      usuarioId: dados.usuarioId,
      ocorridoEm: dados.agora,
      observacao: `Contagem de estoque: ${contagem.nome}`,
    }).unwrap();
  }
}

function plural(quantos: number, um: string, varios: string): string {
  return `${String(quantos)} ${quantos === 1 ? um : varios}`;
}
