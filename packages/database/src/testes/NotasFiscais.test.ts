import {
  DocumentoFiscal,
  ErroFiscal,
  Identificador,
  montarUuidV7,
  type RetornoDaNota,
} from "@erp/domain";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { notaDaVenda, notasDaEstacao } from "../consultas/notasFiscais.js";
import { DocumentoFiscalRepositorioPrisma } from "../repositorios/DocumentoFiscalRepositorioPrisma.js";
import { OutboxRepositorioPrisma } from "../repositorios/OutboxRepositorioPrisma.js";
import {
  criarClienteDeTeste,
  garantirUsuario,
  limparBanco,
  prepararBanco,
} from "./banco.js";

/** As notas e a fila que as origina, no banco de verdade (ADR-0040). */

const prisma = criarClienteDeTeste();
const documentos = new DocumentoFiscalRepositorioPrisma(prisma);
const outbox = new OutboxRepositorioPrisma(prisma);

const novoId = (): Identificador =>
  montarUuidV7(Date.now(), new Uint8Array(randomBytes(10))).unwrap();
const AGORA = new Date("2026-12-26T15:00:00.000Z");
const segundos = (quantos: number) => new Date(AGORA.getTime() + quantos * 1000);
const ESTACAO = novoId();
const OUTRA_ESTACAO = novoId();
const OPERADOR = novoId();
const SESSAO = novoId();

beforeAll(() => {
  prepararBanco();
});

afterAll(async () => {
  await prisma.$disconnect();
});

let proximaVenda = 1;

beforeEach(async () => {
  await limparBanco(prisma);
  await garantirUsuario(prisma, OPERADOR.valor);
  await prisma.sessaoCaixa.create({
    data: {
      id: SESSAO.valor,
      estacaoId: ESTACAO.valor,
      operadorId: OPERADOR.valor,
      fundoTroco: 0n,
      abertaEm: AGORA,
    },
  });
  proximaVenda = 1;
});

async function documentoDeVenda(
  criadoEm = AGORA,
  estacaoId = ESTACAO,
): Promise<DocumentoFiscal> {
  const vendaId = novoId();
  await prisma.venda.create({
    data: {
      id: vendaId.valor,
      numero: proximaVenda++,
      sessaoCaixaId: SESSAO.valor,
      operadorId: OPERADOR.valor,
      estacaoId: estacaoId.valor,
      status: "FINALIZADA",
      abertaEm: criadoEm,
      finalizadaEm: criadoEm,
    },
  });

  return DocumentoFiscal.abrir({ id: novoId(), vendaId, estacaoId }, criadoEm);
}

const autorizada = (chave: string): RetornoDaNota => ({
  situacao: "AUTORIZADO",
  chave: chave.repeat(44),
  protocolo: "135",
  xml: "<nfe/>",
});

describe("DocumentoFiscalRepositorioPrisma", () => {
  it("🔑 guarda e devolve o documento inteiro, em cada fase", async () => {
    const documento = await documentoDeVenda();
    await documentos.salvar(documento);
    const pendente = await documentos.porId(documento.id);
    expect(pendente?.passo).toBe("EMITIR");
    expect(pendente?.numeracao).toBeUndefined();
    expect(pendente?.erro).toBeUndefined();

    documento.iniciarEnvio({ serie: 1, numero: 7 });
    documento.registrarFalha(new ErroFiscal("SERVICO_INDISPONIVEL", "Sem rede."), AGORA);
    await documentos.salvar(documento);
    const esperando = await documentos.porVenda(documento.vendaId);
    expect(esperando?.passo).toBe("CONSULTAR");
    expect(esperando?.tentativas).toBe(1);
    expect(esperando?.proximaTentativaEm).toEqual(segundos(10));
    expect(esperando?.erro).toEqual({
      categoria: "SERVICO_INDISPONIVEL",
      mensagem: "Sem rede.",
    });

    documento.registrarRetorno(autorizada("1"), AGORA);
    documento.acompanharCancelamento("Cliente desistiu", AGORA);
    await documentos.salvar(documento);
    const cancelando = await documentos.porId(documento.id);
    expect(cancelando?.passo).toBe("CANCELAR");
    expect(cancelando?.numeracao).toEqual({ serie: 1, numero: 7 });
    expect(cancelando?.chave).toBe("1".repeat(44));
    expect(cancelando?.protocolo).toBe("135");
    expect(cancelando?.motivoCancelamento).toBe("Cliente desistiu");
    expect(cancelando?.criadoEm).toEqual(AGORA);
  });

  it("o que não existe não é encontrado", async () => {
    expect(await documentos.porId(novoId())).toBeUndefined();
    expect(await documentos.porVenda(novoId())).toBeUndefined();
    expect(await documentos.proximaTentativa()).toBeUndefined();
  });

  it("🔑 a história guarda o XML, e ninguém a altera nem apaga", async () => {
    const documento = await documentoDeVenda();
    documento.iniciarEnvio({ serie: 1, numero: 1 });
    documento.registrarRetorno(autorizada("1"), AGORA);
    await documentos.salvar(documento);
    await documentos.salvar(documento);

    const fatos = await prisma.fatoDocumentoFiscal.findMany({
      orderBy: { situacao: "asc" },
    });
    expect(fatos.map((fato) => [fato.situacao, fato.xml])).toEqual([
      ["PENDENTE", null],
      ["AUTORIZADO", "<nfe/>"],
    ]);

    await expect(
      prisma.fatoDocumentoFiscal.updateMany({ data: { xml: "" } }),
    ).rejects.toThrow(/append-only/);
    await expect(prisma.fatoDocumentoFiscal.deleteMany()).rejects.toThrow(/append-only/);
  });

  it("🔑 o banco recusa duas notas para a mesma venda, e o número repetido", async () => {
    const primeiro = await documentoDeVenda();
    primeiro.iniciarEnvio({ serie: 1, numero: 1 });
    await documentos.salvar(primeiro);

    const mesmaVenda = DocumentoFiscal.abrir(
      { id: novoId(), vendaId: primeiro.vendaId, estacaoId: ESTACAO },
      AGORA,
    );
    await expect(documentos.salvar(mesmaVenda)).rejects.toThrow();

    const mesmoNumero = await documentoDeVenda();
    mesmoNumero.iniciarEnvio({ serie: 1, numero: 1 });
    await expect(documentos.salvar(mesmoNumero)).rejects.toThrow();
  });

  it("🔑 cada estação tem a sua série, sem lacuna nem repetição, mesmo ao mesmo tempo", async () => {
    expect(await documentos.reservarNumero(ESTACAO)).toEqual({ serie: 1, numero: 1 });
    expect(await documentos.reservarNumero(OUTRA_ESTACAO)).toEqual({
      serie: 2,
      numero: 1,
    });

    const juntos = await Promise.all(
      Array.from({ length: 20 }, () => documentos.reservarNumero(ESTACAO)),
    );
    expect(juntos.map((atual) => atual.numero).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, indice) => indice + 2),
    );
    expect(new Set(juntos.map((atual) => atual.serie))).toEqual(new Set([1]));
  });

  it("lista o que já venceu, da mais antiga para a mais nova", async () => {
    const nova = await documentoDeVenda(segundos(2));
    const antiga = await documentoDeVenda(segundos(1));
    const pronta = await documentoDeVenda();
    pronta.iniciarEnvio({ serie: 1, numero: 1 });
    pronta.registrarRetorno(autorizada("1"), AGORA);
    for (const documento of [nova, antiga, pronta]) await documentos.salvar(documento);

    const ids = async (ate: Date, limite = 10) =>
      (await documentos.aProcessar(ate, limite)).map((atual) => atual.valor);

    expect(await documentos.proximaTentativa()).toEqual(segundos(1));
    expect(await ids(AGORA)).toEqual([]);
    expect(await ids(segundos(1))).toEqual([antiga.id.valor]);
    expect(await ids(segundos(5))).toEqual([antiga.id.valor, nova.id.valor]);
    expect(await ids(segundos(5), 1)).toEqual([antiga.id.valor]);
  });
});

describe("consultas de notas", () => {
  it("as últimas do caixa, da mais nova para a mais antiga, e só dele", async () => {
    const primeira = await documentoDeVenda();
    primeira.iniciarEnvio({ serie: 1, numero: 1 });
    primeira.registrarRetorno(autorizada("1"), AGORA);
    const recusada = await documentoDeVenda(segundos(1));
    recusada.registrarFalha(new ErroFiscal("REJEICAO_VALIDACAO", "Falta o NCM."), AGORA);
    const deOutroCaixa = await documentoDeVenda(segundos(2), OUTRA_ESTACAO);
    for (const atual of [primeira, recusada, deOutroCaixa])
      await documentos.salvar(atual);

    const notas = await notasDaEstacao(prisma, ESTACAO.valor, 10);
    expect(notas).toEqual([
      {
        id: recusada.id.valor,
        vendaId: recusada.vendaId.valor,
        vendaNumero: 2,
        criadaEm: segundos(1),
        situacao: "REJEITADO",
        mensagem: "Falta o NCM.",
        vendaCancelada: false,
      },
      {
        id: primeira.id.valor,
        vendaId: primeira.vendaId.valor,
        vendaNumero: 1,
        criadaEm: AGORA,
        situacao: "AUTORIZADO",
        serie: 1,
        numero: 1,
        chave: "1".repeat(44),
        protocolo: "135",
        vendaCancelada: false,
      },
    ]);
    expect(await notasDaEstacao(prisma, ESTACAO.valor, 1)).toHaveLength(1);
    expect((await notaDaVenda(prisma, primeira.vendaId.valor))?.id).toBe(
      primeira.id.valor,
    );
    expect(await notaDaVenda(prisma, novoId().valor)).toBeUndefined();
  });
});

describe("OutboxRepositorioPrisma — ler a fila", () => {
  it("🔑 devolve o que falta, na ordem, e o entregue não volta", async () => {
    const evento = (tipo: string, ocorridoEm: Date) => ({
      tipo,
      agregadoId: novoId(),
      ocorridoEm,
    });
    await outbox.enfileirar([
      evento("VendaCancelada", segundos(1)),
      evento("VendaFinalizada", AGORA),
    ]);

    const pendentes = await outbox.pendentes(10);
    expect(pendentes.map((atual) => atual.tipo)).toEqual([
      "VendaFinalizada",
      "VendaCancelada",
    ]);
    expect(pendentes[0]?.agregadoId).toBeInstanceOf(Identificador);
    expect(await outbox.pendentes(1)).toHaveLength(1);

    await outbox.entregar(pendentes.slice(0, 1), segundos(5));
    expect((await outbox.pendentes(10)).map((atual) => atual.tipo)).toEqual([
      "VendaCancelada",
    ]);
    expect(
      await prisma.eventoOutbox.findFirst({ where: { status: "ENTREGUE" } }),
    ).toMatchObject({ tipo: "VendaFinalizada", processadoEm: segundos(5) });
  });
});
