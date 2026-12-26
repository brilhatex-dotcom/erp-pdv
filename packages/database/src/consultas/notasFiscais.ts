import type { SituacaoDocumentoFiscal } from "@erp/domain";

import type { Prisma, PrismaClient } from "../gerado/index.js";

/** Uma nota, como a tela do caixa a mostra. */
export interface NotaFiscalNaLista {
  readonly id: string;
  readonly vendaId: string;
  readonly vendaNumero: number;
  readonly criadaEm: Date;
  readonly situacao: SituacaoDocumentoFiscal;
  readonly serie?: number | undefined;
  readonly numero?: number | undefined;
  readonly chave?: string | undefined;
  readonly protocolo?: string | undefined;
  readonly mensagem?: string | undefined;
  /** A venda foi cancelada; a nota acompanha, ou já acompanhou. */
  readonly vendaCancelada: boolean;
}

/** As últimas notas de um caixa, da mais nova para a mais antiga. */
export function notasDaEstacao(
  prisma: PrismaClient,
  estacaoId: string,
  limite: number,
): Promise<readonly NotaFiscalNaLista[]> {
  return listar(prisma, { estacaoId }, limite);
}

export async function notaDaVenda(
  prisma: PrismaClient,
  vendaId: string,
): Promise<NotaFiscalNaLista | undefined> {
  const [nota] = await listar(prisma, { vendaId }, 1);

  return nota;
}

async function listar(
  prisma: PrismaClient,
  onde: Prisma.DocumentoFiscalWhereInput,
  limite: number,
): Promise<readonly NotaFiscalNaLista[]> {
  const linhas = await prisma.documentoFiscal.findMany({
    where: onde,
    include: { venda: { select: { numero: true } } },
    orderBy: { criadoEm: "desc" },
    take: limite,
  });

  return linhas.map((linha) => ({
    id: linha.id,
    vendaId: linha.vendaId,
    vendaNumero: linha.venda.numero,
    criadaEm: linha.criadoEm,
    situacao: linha.situacao,
    serie: linha.serie ?? undefined,
    numero: linha.numero ?? undefined,
    chave: linha.chave ?? undefined,
    protocolo: linha.protocolo ?? undefined,
    mensagem: linha.erroMensagem ?? undefined,
    vendaCancelada: linha.motivoCancelamento !== null,
  }));
}
