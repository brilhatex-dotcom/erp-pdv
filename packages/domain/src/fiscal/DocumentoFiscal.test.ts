import { describe, expect, it } from "vitest";

import { Identificador } from "../shared/Identificador.js";
import { DocumentoFiscal, type RetornoDaNota } from "./DocumentoFiscal.js";
import { type CategoriaErroFiscal, ErroFiscal } from "./ErroFiscal.js";

const id = (sufixo: string) =>
  Identificador.criar(`018f3a2b-7c1d-7e4f-8a9b-0000000000${sufixo}`).unwrap();
const AGORA = new Date("2026-12-26T15:00:00Z");
const depois = (segundos: number) => new Date(AGORA.getTime() + segundos * 1000);
const NUMERO = { serie: 1, numero: 7 };
const CHAVE = "35261211222333000181650010000000071000000019";

const AUTORIZADA: RetornoDaNota = {
  situacao: "AUTORIZADO",
  chave: CHAVE,
  protocolo: "135",
  xml: "<nfe/>",
};
const CONTINGENCIA: RetornoDaNota = {
  situacao: "CONTINGENCIA",
  chave: CHAVE,
  xml: "<nfe/>",
};
const EVENTO = { protocolo: "900", xml: "<evento/>" };

const falha = (categoria: CategoriaErroFiscal) => new ErroFiscal(categoria, "Não deu.");

function aberto(): DocumentoFiscal {
  return DocumentoFiscal.abrir(
    { id: id("01"), vendaId: id("02"), estacaoId: id("03") },
    AGORA,
  );
}

function enviado(): DocumentoFiscal {
  const documento = aberto();
  documento.iniciarEnvio(NUMERO);
  return documento;
}

function autorizado(): DocumentoFiscal {
  const documento = enviado();
  documento.registrarRetorno(AUTORIZADA, AGORA);
  return documento;
}

const situacoes = (documento: DocumentoFiscal) =>
  documento.coletarFatos().map((fato) => fato.situacao);

describe("DocumentoFiscal — emitir", () => {
  it("nasce pendente, sem número, para emitir já", () => {
    const documento = aberto();

    expect(documento.situacao).toBe("PENDENTE");
    expect(documento.numeracao).toBeUndefined();
    expect(documento.passo).toBe("EMITIR");
    expect(documento.proximaTentativaEm).toEqual(AGORA);
  });

  it("autorizada: guarda chave, protocolo e XML, e não há mais o que fazer", () => {
    const documento = autorizado();

    expect(documento.situacao).toBe("AUTORIZADO");
    expect(documento.chave).toBe(CHAVE);
    expect(documento.protocolo).toBe("135");
    expect(documento.numeracao).toEqual(NUMERO);
    expect(documento.passo).toBeUndefined();
    expect(documento.coletarFatos()).toEqual([
      { ocorridoEm: AGORA, situacao: "PENDENTE" },
      { ocorridoEm: AGORA, situacao: "AUTORIZADO", protocolo: "135", xml: "<nfe/>" },
    ]);
    expect(documento.coletarFatos()).toEqual([]);
  });

  it("🔑 resposta perdida: a próxima tentativa consulta, não emite de novo", () => {
    const documento = enviado();
    documento.registrarFalha(falha("SERVICO_INDISPONIVEL"), AGORA);

    expect(documento.passo).toBe("CONSULTAR");
    expect(documento.situacao).toBe("PENDENTE");
    expect(documento.erro?.categoria).toBe("SERVICO_INDISPONIVEL");
  });

  it("🔑 duplicidade também leva a consultar", () => {
    const documento = enviado();
    documento.registrarFalha(falha("DUPLICIDADE"), AGORA);

    expect(documento.passo).toBe("CONSULTAR");
  });

  it("o provedor não conhece a nota: emite, com o mesmo número", () => {
    const documento = enviado();
    documento.registrarFalha(falha("SERVICO_INDISPONIVEL"), AGORA);
    documento.registrarNaoEncontrada(depois(10));

    expect(documento.passo).toBe("EMITIR");
    documento.iniciarEnvio({ serie: 1, numero: 99 });
    expect(documento.numeracao).toEqual(NUMERO);
  });

  it("espera cada vez mais entre as tentativas, até 5 minutos", () => {
    const documento = enviado();
    const esperas = [1, 2, 3, 4, 5].map(() => {
      documento.registrarFalha(falha("ERRO_INTERNO_PROVEDOR"), AGORA);
      return ((documento.proximaTentativaEm?.getTime() ?? 0) - AGORA.getTime()) / 1000;
    });

    expect(esperas).toEqual([10, 30, 60, 300, 300]);
    expect(documento.tentativas).toBe(5);
    // Tentar de novo não é mudança de situação: não enche a história.
    expect(situacoes(documento)).toEqual(["PENDENTE"]);
  });
});

describe("DocumentoFiscal — contingência", () => {
  it("emitida sem a SEFAZ: vale para o cliente e fica por confirmar", () => {
    const documento = enviado();
    documento.registrarRetorno(CONTINGENCIA, AGORA);

    expect(documento.situacao).toBe("CONTINGENCIA");
    expect(documento.chave).toBe(CHAVE);
    expect(documento.protocolo).toBeUndefined();
    expect(documento.passo).toBe("CONSULTAR");
    expect(documento.proximaTentativaEm).toEqual(depois(10));
  });

  it("ainda em contingência na consulta: espera mais, sem repetir a história", () => {
    const documento = enviado();
    documento.registrarRetorno(CONTINGENCIA, AGORA);
    documento.registrarRetorno(CONTINGENCIA, AGORA);

    expect(documento.proximaTentativaEm).toEqual(depois(30));
    expect(situacoes(documento)).toEqual(["PENDENTE", "CONTINGENCIA"]);
  });

  it("a internet volta: autorizada, com o protocolo", () => {
    const documento = enviado();
    documento.registrarRetorno(CONTINGENCIA, AGORA);
    documento.registrarRetorno(AUTORIZADA, depois(10));

    expect(documento.situacao).toBe("AUTORIZADO");
    expect(documento.protocolo).toBe("135");
    expect(documento.tentativas).toBe(0);
  });

  it("a SEFAZ recusa a nota de contingência: volta para alguém corrigir", () => {
    const documento = enviado();
    documento.registrarRetorno(CONTINGENCIA, AGORA);
    documento.registrarFalha(falha("REJEICAO_VALIDACAO"), depois(10));

    expect(documento.situacao).toBe("REJEITADO");
    expect(documento.podeReenviar).toBe(true);
  });

  it("🔑 venda cancelada em contingência: confirma a nota primeiro, depois cancela", () => {
    const documento = enviado();
    documento.registrarRetorno(CONTINGENCIA, AGORA);
    documento.acompanharCancelamento("Cliente desistiu", AGORA);

    expect(documento.passo).toBe("CONSULTAR");
    documento.registrarRetorno(AUTORIZADA, depois(10));
    expect(documento.passo).toBe("CANCELAR");
  });
});

describe("DocumentoFiscal — recusada", () => {
  it("espera correção: nada é reenviado sozinho", () => {
    const documento = enviado();
    documento.registrarFalha(falha("REJEICAO_VALIDACAO"), AGORA);

    expect(documento.situacao).toBe("REJEITADO");
    expect(documento.passo).toBeUndefined();
    expect(documento.erro).toEqual({
      categoria: "REJEICAO_VALIDACAO",
      mensagem: "Não deu.",
    });
    expect(documento.coletarFatos().at(-1)?.mensagem).toBe("Não deu.");
  });

  it("corrigida, sai com o mesmo número", () => {
    const documento = enviado();
    documento.registrarFalha(falha("REJEICAO_CADASTRAL"), AGORA);

    expect(documento.reenviar(depois(60)).isOk()).toBe(true);
    expect(documento.passo).toBe("EMITIR");
    expect(documento.erro).toBeUndefined();
    expect(documento.numeracao).toEqual(NUMERO);
  });

  it("só a recusada pode ser reenviada", () => {
    const resultado = autorizado().reenviar(AGORA);

    expect(resultado.isErr() && resultado.error.codigo).toBe("NOTA_NAO_RECUSADA");
  });
});

describe("DocumentoFiscal — venda cancelada", () => {
  it("nota autorizada é cancelada, com justificativa que a SEFAZ aceita", () => {
    const documento = autorizado();
    documento.acompanharCancelamento("Erro", depois(60));

    expect(documento.passo).toBe("CANCELAR");
    expect(documento.justificativa).toBe("Venda cancelada na loja: Erro");
    expect(documento.justificativa.length).toBeGreaterThanOrEqual(15);

    documento.registrarCancelamento(EVENTO, depois(61));
    expect(documento.situacao).toBe("CANCELADO");
    expect(documento.protocolo).toBe("900");
    expect(documento.passo).toBeUndefined();
    expect(documento.coletarFatos().at(-1)).toEqual({
      ocorridoEm: depois(61),
      situacao: "CANCELADO",
      mensagem: "Erro",
      protocolo: "900",
      xml: "<evento/>",
    });
  });

  it("a justificativa longa cabe no limite, e existe mesmo sem motivo", () => {
    const documento = autorizado();
    expect(documento.justificativa).toBe("Venda cancelada na loja: não concluída");

    documento.acompanharCancelamento("x".repeat(400), AGORA);
    expect(documento.justificativa).toHaveLength(255);
  });

  it("🔑 cancelamento recusado: a nota segue valendo, e o motivo fica à vista", () => {
    const documento = autorizado();
    documento.acompanharCancelamento("Erro", AGORA);
    documento.registrarFalha(falha("REJEICAO_VALIDACAO"), AGORA);

    expect(documento.situacao).toBe("AUTORIZADO");
    expect(documento.erro?.mensagem).toBe("Não deu.");
    expect(documento.passo).toBeUndefined();
    expect(documento.podeReenviar).toBe(false);
  });

  it("antes de gastar um número: dispensada, sem falar com ninguém", () => {
    const documento = aberto();
    documento.acompanharCancelamento("Erro", AGORA);

    expect(documento.situacao).toBe("DISPENSADO");
    expect(documento.passo).toBeUndefined();
    expect(situacoes(documento)).toEqual(["PENDENTE", "DISPENSADO"]);
  });

  it("🔑 recusada com número reservado: o número é inutilizado", () => {
    const documento = enviado();
    documento.registrarFalha(falha("REJEICAO_VALIDACAO"), AGORA);
    documento.acompanharCancelamento("Erro", AGORA);

    expect(documento.passo).toBe("INUTILIZAR");
    documento.registrarInutilizacao(EVENTO, AGORA);
    expect(documento.situacao).toBe("INUTILIZADO");
  });

  it("corrigida e ainda não reenviada: também inutiliza", () => {
    const documento = enviado();
    documento.registrarFalha(falha("REJEICAO_VALIDACAO"), AGORA);
    documento.reenviar(AGORA).unwrap();
    documento.acompanharCancelamento("Erro", AGORA);

    expect(documento.passo).toBe("INUTILIZAR");
  });

  it("🔑 sem saber se a nota existe, consulta antes de decidir", () => {
    const documento = enviado();
    documento.registrarFalha(falha("SERVICO_INDISPONIVEL"), AGORA);
    documento.acompanharCancelamento("Erro", AGORA);
    expect(documento.passo).toBe("CONSULTAR");

    documento.registrarNaoEncontrada(depois(10));
    expect(documento.passo).toBe("INUTILIZAR");
  });

  it("recusada na resposta que faltava: inutiliza o número", () => {
    const documento = enviado();
    documento.acompanharCancelamento("Erro", AGORA);
    documento.registrarFalha(falha("REJEICAO_VALIDACAO"), AGORA);

    expect(documento.passo).toBe("INUTILIZAR");
  });

  it("o cancelamento pedido duas vezes vale uma", () => {
    const documento = autorizado();
    documento.acompanharCancelamento("Primeiro", AGORA);
    documento.registrarCancelamento(EVENTO, AGORA);
    documento.acompanharCancelamento("Segundo", AGORA);

    expect(documento.motivoCancelamento).toBe("Primeiro");
    expect(documento.situacao).toBe("CANCELADO");
  });
});

it("reconstituído, continua de onde parou e sem história nova", () => {
  const documento = DocumentoFiscal.reconstituir({
    id: id("01"),
    vendaId: id("02"),
    estacaoId: id("03"),
    situacao: "PENDENTE",
    numeracao: NUMERO,
    envioSemResposta: true,
    tentativas: 2,
    proximaTentativaEm: AGORA,
    criadoEm: AGORA,
  });

  expect(documento.passo).toBe("CONSULTAR");
  expect(documento.envioSemResposta).toBe(true);
  expect(documento.criadoEm).toEqual(AGORA);
  expect(documento.coletarFatos()).toEqual([]);
});
