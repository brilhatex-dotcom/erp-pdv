import type { DocumentoFiscalRepository } from "@erp/application";
import {
  type CategoriaErroFiscal,
  DocumentoFiscal,
  type Identificador,
  type NumeracaoFiscal,
} from "@erp/domain";

import type {
  DocumentoFiscal as LinhaDocumento,
  Prisma,
  PrismaClient,
} from "../gerado/index.js";
import { paraId } from "../mapeadores/comuns.js";

type ClientePrisma = PrismaClient | Prisma.TransactionClient;

export class DocumentoFiscalRepositorioPrisma implements DocumentoFiscalRepository {
  constructor(private readonly prisma: ClientePrisma) {}

  async porId(id: Identificador): Promise<DocumentoFiscal | undefined> {
    const linha = await this.prisma.documentoFiscal.findUnique({
      where: { id: id.valor },
    });

    return linha === null ? undefined : paraDocumento(linha);
  }

  async porVenda(vendaId: Identificador): Promise<DocumentoFiscal | undefined> {
    const linha = await this.prisma.documentoFiscal.findUnique({
      where: { vendaId: vendaId.valor },
    });

    return linha === null ? undefined : paraDocumento(linha);
  }

  async salvar(documento: DocumentoFiscal): Promise<void> {
    const dados = {
      situacao: documento.situacao,
      serie: documento.numeracao?.serie ?? null,
      numero: documento.numeracao?.numero ?? null,
      envioSemResposta: documento.envioSemResposta,
      tentativas: documento.tentativas,
      proximaTentativaEm: documento.proximaTentativaEm ?? null,
      chave: documento.chave ?? null,
      protocolo: documento.protocolo ?? null,
      erroCategoria: documento.erro?.categoria ?? null,
      erroMensagem: documento.erro?.mensagem ?? null,
      motivoCancelamento: documento.motivoCancelamento ?? null,
    };

    await this.prisma.documentoFiscal.upsert({
      where: { id: documento.id.valor },
      create: {
        id: documento.id.valor,
        vendaId: documento.vendaId.valor,
        estacaoId: documento.estacaoId.valor,
        criadoEm: documento.criadoEm,
        ...dados,
      },
      update: dados,
    });

    const fatos = documento.coletarFatos();
    if (fatos.length === 0) return;

    await this.prisma.fatoDocumentoFiscal.createMany({
      data: fatos.map((fato) => ({
        id: crypto.randomUUID(),
        documentoId: documento.id.valor,
        ocorridoEm: fato.ocorridoEm,
        situacao: fato.situacao,
        mensagem: fato.mensagem ?? null,
        protocolo: fato.protocolo ?? null,
        xml: fato.xml ?? null,
      })),
    });
  }

  async reservarNumero(estacaoId: Identificador): Promise<NumeracaoFiscal> {
    // Numa instrução só: ler e depois gravar daria o mesmo número a dois
    // pedidos simultâneos.
    const [reservado] = await this.prisma.$queryRaw<[NumeracaoFiscal]>`
      INSERT INTO "series_fiscais" ("estacao_id", "serie", "proximo_numero")
      SELECT ${estacaoId.valor}::uuid, COALESCE(MAX("serie"), 0) + 1, 2
        FROM "series_fiscais"
      ON CONFLICT ("estacao_id")
        DO UPDATE SET "proximo_numero" = "series_fiscais"."proximo_numero" + 1
      RETURNING "serie", "proximo_numero" - 1 AS "numero"
    `;

    return reservado;
  }

  async aProcessar(ate: Date, limite: number): Promise<readonly Identificador[]> {
    const linhas = await this.prisma.documentoFiscal.findMany({
      where: { proximaTentativaEm: { lte: ate } },
      select: { id: true },
      // A mais antiga primeiro: os números da série saem na ordem das vendas.
      orderBy: [{ criadoEm: "asc" }, { id: "asc" }],
      take: limite,
    });

    return linhas.map((linha) => paraId(linha.id));
  }

  async proximaTentativa(): Promise<Date | undefined> {
    const { _min } = await this.prisma.documentoFiscal.aggregate({
      _min: { proximaTentativaEm: true },
      where: { proximaTentativaEm: { not: null } },
    });

    return _min.proximaTentativaEm ?? undefined;
  }
}

function paraDocumento(linha: LinhaDocumento): DocumentoFiscal {
  return DocumentoFiscal.reconstituir({
    id: paraId(linha.id),
    vendaId: paraId(linha.vendaId),
    estacaoId: paraId(linha.estacaoId),
    situacao: linha.situacao,
    numeracao:
      linha.serie === null || linha.numero === null
        ? undefined
        : { serie: linha.serie, numero: linha.numero },
    envioSemResposta: linha.envioSemResposta,
    tentativas: linha.tentativas,
    proximaTentativaEm: linha.proximaTentativaEm ?? undefined,
    chave: linha.chave ?? undefined,
    protocolo: linha.protocolo ?? undefined,
    erro:
      linha.erroCategoria === null || linha.erroMensagem === null
        ? undefined
        : {
            categoria: linha.erroCategoria as CategoriaErroFiscal,
            mensagem: linha.erroMensagem,
          },
    motivoCancelamento: linha.motivoCancelamento ?? undefined,
    criadoEm: linha.criadoEm,
  });
}
