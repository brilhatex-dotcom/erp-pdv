import {
  CEST,
  type DomainError,
  err,
  ErroValidacao,
  type Identificador,
  NCM,
  ok,
  type Result,
} from "@erp/domain";

import { auditar } from "../../auditoria/RegistroAuditoria.js";
import { agregarErros } from "../../erros/agregarErros.js";
import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";
import { regraDeImpostoAusente } from "../catalogo/CadastrarProduto.js";
import { interpretarCodigoFiscal } from "../catalogo/interpretarProduto.js";

export interface EntradaClassificarProdutos {
  readonly produtoIds: readonly Identificador[];
  readonly perfilTributarioId?: Identificador | undefined;
  readonly ncm?: string | undefined;
  readonly cest?: string | undefined;
  readonly usuarioId: Identificador;
}

/**
 * Preenche regra, NCM e CEST de vários produtos de uma vez.
 *
 * O que não vier fica como está: escolher só a regra para cinquenta produtos não
 * pode apagar o NCM que alguém digitou em cada um.
 */
export class ClassificarProdutos {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly geradorId: GeradorId,
    private readonly relogio: Relogio,
  ) {}

  /** Devolve quantos produtos foram preenchidos. */
  async executar(
    entrada: EntradaClassificarProdutos,
  ): Promise<Result<number, DomainError>> {
    const problemas: ErroValidacao[] = [];
    const ncm = interpretarCodigoFiscal(
      entrada.ncm,
      (texto) => NCM.criar(texto),
      problemas,
    );
    const cest = interpretarCodigoFiscal(
      entrada.cest,
      (texto) => CEST.criar(texto),
      problemas,
    );
    const { perfilTributarioId, produtoIds } = entrada;

    if (problemas.length > 0) return err(agregarErros(problemas));

    if (ncm === undefined && cest === undefined && perfilTributarioId === undefined) {
      return err(
        new ErroValidacao(
          "CLASSIFICACAO_VAZIA",
          "Escolha a regra ou digite o NCM ou o CEST para preencher.",
        ),
      );
    }

    return this.unitOfWork.transacao(async (repositorios) => {
      const perfil =
        perfilTributarioId === undefined
          ? undefined
          : await repositorios.perfisTributarios.porId(perfilTributarioId);

      if (perfilTributarioId !== undefined && perfil?.ativo !== true) {
        return err(regraDeImpostoAusente());
      }

      const quantos = await repositorios.produtos.classificar({
        produtoIds,
        perfilTributarioId,
        ncm,
        cest,
      });
      if (quantos === 0) return ok(0);

      const preenchido = [
        ...(perfil === undefined ? [] : [`regra ${perfil.nome}`]),
        ...(ncm === undefined ? [] : [`NCM ${ncm.formatar()}`]),
        ...(cest === undefined ? [] : [`CEST ${cest.formatar()}`]),
      ].join(", ");

      await auditar(repositorios, this.geradorId, {
        ocorridoEm: this.relogio.agora(),
        acao: "PRODUTOS_CLASSIFICADOS",
        usuarioId: entrada.usuarioId,
        descricao: `${String(quantos)} produto(s) com dados fiscais preenchidos: ${preenchido}`,
        entidade: "produto",
        dados: { quantidade: quantos, preenchido },
      });

      return ok(quantos);
    });
  }
}
