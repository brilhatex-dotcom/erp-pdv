import {
  type DocumentoFiscal,
  type DomainError,
  err,
  ErroNaoEncontrado,
  type Identificador,
  ok,
  type Result,
} from "@erp/domain";

import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";

/** Põe a nota recusada de volta na fila, depois de alguém corrigir o motivo. */
export class ReenviarNota {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly relogio: Relogio,
  ) {}

  async executar(
    documentoId: Identificador,
  ): Promise<Result<DocumentoFiscal, DomainError>> {
    return this.unitOfWork.transacao(async ({ documentosFiscais }) => {
      const documento = await documentosFiscais.porId(documentoId);
      if (documento === undefined) {
        return err(new ErroNaoEncontrado("NOTA_NAO_ENCONTRADA", "Nota não encontrada."));
      }

      const reenviada = documento.reenviar(this.relogio.agora());
      if (reenviada.isErr()) return err(reenviada.error);

      await documentosFiscais.salvar(documento);

      return ok(documento);
    });
  }
}
