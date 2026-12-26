import {
  type CategoriaErroFiscal,
  CNPJ,
  ConfiguracaoFiscal,
  type DocumentoFiscal,
  Empresa,
  Endereco,
  err,
  ErroFiscal,
  type EventoConfirmado,
  Identificador,
  InscricaoEstadual,
  NCM,
  ok,
  PerfilTributario,
  type Result,
  type RetornoDaNota,
  type Venda,
} from "@erp/domain";
import { beforeEach, describe, expect, it } from "vitest";

import type {
  ComandoDeCancelamento,
  ComandoDeEmissao,
  ComandoDeInutilizacao,
  ProvedorFiscal,
} from "../../portas/servicos/ProvedorFiscal.js";
import {
  AGORA,
  type Balcao,
  BOLO,
  CLIENTE,
  CREDENCIAL_GERENTE,
  EAN_REFRI,
  montarBalcao,
  OPERADOR,
  REFRI,
} from "../../testes/balcao.js";
import { ProcessarNotasFiscais } from "./ProcessarNotasFiscais.js";
import { ReenviarNota } from "./ReenviarNota.js";

const id = (sufixo: string) =>
  Identificador.criar(`018f3a2b-7c1d-7e4f-8a9b-1c2d3e6f${sufixo}`).unwrap();
const AUTORIZADA: RetornoDaNota = {
  situacao: "AUTORIZADO",
  chave: "1".repeat(44),
  protocolo: "135",
  xml: "<nfe/>",
};
const CONTINGENCIA: RetornoDaNota = {
  situacao: "CONTINGENCIA",
  chave: "1".repeat(44),
  xml: "<nfe/>",
};
const EVENTO: EventoConfirmado = { protocolo: "900", xml: "<evento/>" };
const falha = (categoria: CategoriaErroFiscal) => new ErroFiscal(categoria, "Não deu.");

/** Responde o que o teste mandar, na ordem; sem roteiro, autoriza tudo. */
class ProvedorRoteirizado implements ProvedorFiscal {
  readonly chamadas: string[] = [];
  readonly emissoes: ComandoDeEmissao[] = [];
  readonly emitirCom: (RetornoDaNota | ErroFiscal)[] = [];
  readonly consultarCom: (RetornoDaNota | ErroFiscal | undefined)[] = [];
  readonly eventosCom: ErroFiscal[] = [];
  aoEmitir: () => void = () => undefined;

  emitir(comando: ComandoDeEmissao): Promise<Result<RetornoDaNota, ErroFiscal>> {
    this.chamadas.push("EMITIR");
    this.emissoes.push(comando);
    this.aoEmitir();
    return responder(this.emitirCom.shift() ?? AUTORIZADA);
  }

  consultar(): Promise<Result<RetornoDaNota | undefined, ErroFiscal>> {
    this.chamadas.push("CONSULTAR");
    return responder<RetornoDaNota | undefined>(this.consultarCom.shift());
  }

  cancelar({
    justificativa,
  }: ComandoDeCancelamento): Promise<Result<EventoConfirmado, ErroFiscal>> {
    this.chamadas.push(`CANCELAR ${justificativa}`);
    return responder(this.eventosCom.shift() ?? EVENTO);
  }

  inutilizar({
    serie,
    numero,
  }: ComandoDeInutilizacao): Promise<Result<EventoConfirmado, ErroFiscal>> {
    this.chamadas.push(`INUTILIZAR ${String(serie)}/${String(numero)}`);
    return responder(this.eventosCom.shift() ?? EVENTO);
  }
}

function responder<T>(resposta: T | ErroFiscal): Promise<Result<T, ErroFiscal>> {
  return Promise.resolve(resposta instanceof ErroFiscal ? err(resposta) : ok(resposta));
}

function empresa(inscricao?: string): Empresa {
  return Empresa.criar({
    id: id("0001"),
    razaoSocial: "Mercadinho Bom Preço Ltda",
    cnpj: CNPJ.criar("11222333000181").unwrap(),
    inscricaoEstadual:
      inscricao === undefined ? undefined : InscricaoEstadual.criar(inscricao).unwrap(),
    regimeTributario: "SIMPLES_NACIONAL",
    endereco: Endereco.criar({
      logradouro: "Rua das Flores",
      numero: "10",
      bairro: "Centro",
      municipio: "São Paulo",
      uf: "SP",
      cep: "01001000",
    }).unwrap(),
  }).unwrap();
}

let balcao: Balcao;
let provedor: ProvedorRoteirizado;
let notas: ProcessarNotasFiscais;

beforeEach(async () => {
  balcao = montarBalcao();
  provedor = new ProvedorRoteirizado();
  notas = new ProcessarNotasFiscais(
    balcao.unitOfWork,
    provedor,
    balcao.geradorId,
    balcao.relogio,
    (instante) => instante.toISOString().slice(0, 10),
  );

  balcao.empresa.definir(empresa("110042490114"));
  await balcao.configuracaoFiscal.salvar(
    ConfiguracaoFiscal.reconstituir(id("0002"), true),
  );
  const revenda = PerfilTributario.reconstituir(id("0003"), {
    nome: "Revenda",
    situacaoIcms: "102",
    natureza: "5102",
  });
  await balcao.perfisTributarios.salvar(revenda);
  const refri = await balcao.produtos.porId(REFRI);
  refri?.definirDadosFiscais({
    ncm: NCM.criar("22021000").unwrap(),
    origem: "0",
    perfilTributarioId: revenda.id,
  });
  // O bolo fica sem NCM de propósito: é a nota que não sai.
});

const vender = (...codigos: string[]): Promise<Venda> =>
  balcao.vendaConcluida([{ forma: "DINHEIRO", valor: "50,00" }], ...codigos);

async function cancelar(venda: Venda): Promise<void> {
  (
    await balcao.cancelarVenda.executar({
      vendaId: venda.id,
      operadorId: OPERADOR,
      motivo: "Cliente desistiu",
      credencialSupervisor: CREDENCIAL_GERENTE,
    })
  ).unwrap();
}

const processar = async (opcoes?: { semEsperar: boolean }) =>
  (await notas.executar(opcoes)).unwrap();

async function notaDe(venda: Venda): Promise<DocumentoFiscal> {
  const documento = await balcao.documentosFiscais.porVenda(venda.id);
  if (documento === undefined) throw new Error("a venda não tem nota");
  return documento;
}

const passar = (segundos: number) => {
  balcao.relogio.avancar(segundos * 1000);
};

describe("ProcessarNotasFiscais — emitir", () => {
  it("🔑 a venda concluída vira nota autorizada, com número da série da estação", async () => {
    const primeira = await vender(EAN_REFRI);
    const segunda = await vender(EAN_REFRI, EAN_REFRI);

    expect(await processar()).toBeUndefined();

    expect((await notaDe(primeira)).situacao).toBe("AUTORIZADO");
    expect((await notaDe(primeira)).numeracao).toEqual({ serie: 1, numero: 1 });
    expect((await notaDe(segunda)).numeracao).toEqual({ serie: 1, numero: 2 });
    expect(provedor.emissoes[0]?.referencia).toBe((await notaDe(primeira)).id);
    expect(provedor.emissoes[1]?.nota.total.formatar()).toBe("R$ 19,80");
  });

  it("a venda identificada leva o cliente", async () => {
    const venda = await balcao.vendaCom(EAN_REFRI);
    await balcao.identificarCliente.executar({ vendaId: venda.id, clienteId: CLIENTE });
    await balcao.registrarPagamento.executar({
      vendaId: venda.id,
      operadorId: OPERADOR,
      forma: "PIX",
      valor: venda.total,
    });
    (await balcao.finalizarVenda.executar({ vendaId: venda.id })).unwrap();
    await processar();

    // A Dona Cida não tem CPF no cadastro: a nota sai sem destinatário.
    expect(provedor.emissoes[0]?.nota.destinatario).toBeUndefined();
    expect((await notaDe(venda)).situacao).toBe("AUTORIZADO");
  });

  it("processar de novo não emite de novo", async () => {
    await vender(EAN_REFRI);
    await processar();
    await processar();

    expect(provedor.chamadas).toEqual(["EMITIR"]);
  });

  it("🔑 o evento repetido não abre uma segunda nota", async () => {
    const venda = await vender(EAN_REFRI);
    const evento = balcao.outbox.eventos.find(
      (atual) => atual.tipo === "VendaFinalizada",
    );
    await balcao.outbox.enfileirar(evento === undefined ? [] : [evento]);
    await processar();

    expect(balcao.documentosFiscais.itens.size).toBe(1);
    expect((await notaDe(venda)).situacao).toBe("AUTORIZADO");
  });

  it("com o módulo desligado, a venda não tem nota — nem depois de ligar", async () => {
    await balcao.configuracaoFiscal.salvar(
      ConfiguracaoFiscal.reconstituir(id("0002"), false),
    );
    await vender(EAN_REFRI);
    await processar();
    await balcao.configuracaoFiscal.salvar(
      ConfiguracaoFiscal.reconstituir(id("0002"), true),
    );
    await processar();

    expect(balcao.documentosFiscais.itens.size).toBe(0);
  });

  it("sem configuração nenhuma, também não", async () => {
    balcao.configuracaoFiscal.configuracao = undefined;
    await vender(EAN_REFRI);
    await processar();

    expect(balcao.documentosFiscais.itens.size).toBe(0);
  });

  it("evento de venda que sumiu não trava a fila", async () => {
    const perdida = await vender(EAN_REFRI);
    balcao.vendas.itens.delete(perdida.id.valor);
    const venda = await vender(EAN_REFRI);
    await processar();

    expect(balcao.documentosFiscais.itens.size).toBe(1);
    expect((await notaDe(venda)).situacao).toBe("AUTORIZADO");
  });

  it("mais eventos do que cabem numa leitura: trata todos", async () => {
    const venda = await vender(EAN_REFRI);
    const [evento] = balcao.outbox.eventos;
    await balcao.outbox.enfileirar(
      Array.from({ length: 150 }, () => evento).flatMap((atual) => atual ?? []),
    );
    await processar();

    expect(await balcao.outbox.pendentes(10)).toEqual([]);
    expect((await notaDe(venda)).situacao).toBe("AUTORIZADO");
  });
});

describe("ProcessarNotasFiscais — recusada", () => {
  it("🔑 produto sem NCM: não sai da loja, não gasta número, e diz o que falta", async () => {
    const venda = await vender("BOL001");
    await processar();

    const nota = await notaDe(venda);
    expect(nota.situacao).toBe("REJEITADO");
    expect(nota.erro?.mensagem).toBe(
      "Bolo de Fubá: falta o NCM e falta a regra de imposto.",
    );
    expect(nota.numeracao).toBeUndefined();
    expect(provedor.chamadas).toEqual([]);
  });

  it("🔑 corrigida e reenviada, é autorizada", async () => {
    const venda = await vender("BOL001");
    await processar();
    (await balcao.produtos.porId(BOLO))?.definirDadosFiscais({
      ncm: NCM.criar("19059090").unwrap(),
      origem: "0",
      perfilTributarioId: id("0003"),
    });

    const reenviar = new ReenviarNota(balcao.unitOfWork, balcao.relogio);
    (await reenviar.executar((await notaDe(venda)).id)).unwrap();
    await processar();

    expect((await notaDe(venda)).situacao).toBe("AUTORIZADO");
  });

  it("reenviar recusa a que não foi recusada e a que não existe", async () => {
    const venda = await vender(EAN_REFRI);
    await processar();
    const reenviar = new ReenviarNota(balcao.unitOfWork, balcao.relogio);

    const boa = await reenviar.executar((await notaDe(venda)).id);
    const nenhuma = await reenviar.executar(id("ffff"));

    expect(boa.isErr() && boa.error.codigo).toBe("NOTA_NAO_RECUSADA");
    expect(nenhuma.isErr() && nenhuma.error.codigo).toBe("NOTA_NAO_ENCONTRADA");
  });

  it("empresa que não pode emitir: a nota diz por quê", async () => {
    balcao.empresa.definir(empresa());
    const venda = await vender(EAN_REFRI);
    await processar();

    expect((await notaDe(venda)).erro).toEqual({
      categoria: "REJEICAO_CADASTRAL",
      mensagem:
        "Informe a inscrição estadual no cadastro da empresa antes de ligar a nota fiscal.",
    });
  });
});

describe("ProcessarNotasFiscais — internet", () => {
  it("🔑 resposta perdida: consulta e encontra, sem emitir outra vez", async () => {
    provedor.emitirCom.push(falha("SERVICO_INDISPONIVEL"));
    provedor.consultarCom.push(AUTORIZADA);
    const venda = await vender(EAN_REFRI);

    expect(await processar()).toEqual(new Date(AGORA.getTime() + 10_000));
    await processar();
    expect(provedor.chamadas).toEqual(["EMITIR"]);

    passar(10);
    expect(await processar()).toBeUndefined();
    expect(provedor.chamadas).toEqual(["EMITIR", "CONSULTAR"]);
    expect((await notaDe(venda)).situacao).toBe("AUTORIZADO");
  });

  it("o provedor não recebeu: emite com o mesmo número, na mesma passada", async () => {
    provedor.emitirCom.push(falha("SERVICO_INDISPONIVEL"));
    const venda = await vender(EAN_REFRI);
    await processar();
    passar(10);
    await processar();

    expect(provedor.chamadas).toEqual(["EMITIR", "CONSULTAR", "EMITIR"]);
    expect(provedor.emissoes.map((emissao) => emissao.numero)).toEqual([1, 1]);
    expect((await notaDe(venda)).situacao).toBe("AUTORIZADO");
  });

  it("a internet volta: `semEsperar` confirma a contingência na hora", async () => {
    provedor.emitirCom.push(CONTINGENCIA);
    provedor.consultarCom.push(falha("SERVICO_INDISPONIVEL"), AUTORIZADA);
    const venda = await vender(EAN_REFRI);
    await processar();
    expect((await notaDe(venda)).situacao).toBe("CONTINGENCIA");

    await processar({ semEsperar: true });
    expect((await notaDe(venda)).situacao).toBe("CONTINGENCIA");
    await processar({ semEsperar: true });
    expect((await notaDe(venda)).situacao).toBe("AUTORIZADO");
  });
});

describe("ProcessarNotasFiscais — venda cancelada", () => {
  it("🔑 a nota autorizada é cancelada junto", async () => {
    const venda = await vender(EAN_REFRI);
    await processar();
    await cancelar(venda);
    await processar();

    expect(provedor.chamadas.at(-1)).toBe(
      "CANCELAR Venda cancelada na loja: Cliente desistiu",
    );
    expect((await notaDe(venda)).situacao).toBe("CANCELADO");
  });

  it("cancelamento recusado: a nota segue autorizada, com o motivo", async () => {
    provedor.eventosCom.push(falha("REJEICAO_VALIDACAO"));
    const venda = await vender(EAN_REFRI);
    await processar();
    await cancelar(venda);
    await processar();

    expect((await notaDe(venda)).situacao).toBe("AUTORIZADO");
    expect((await notaDe(venda)).erro?.mensagem).toBe("Não deu.");
  });

  it("cancelada antes de a nota sair: ninguém é incomodado", async () => {
    const venda = await vender(EAN_REFRI);
    await cancelar(venda);
    await processar();

    expect(provedor.chamadas).toEqual([]);
    expect((await notaDe(venda)).situacao).toBe("DISPENSADO");
  });

  it("🔑 recusada com número: o número é inutilizado, mesmo que na segunda tentativa", async () => {
    provedor.emitirCom.push(falha("REJEICAO_VALIDACAO"));
    provedor.eventosCom.push(falha("SERVICO_INDISPONIVEL"));
    const venda = await vender(EAN_REFRI);
    await processar();
    await cancelar(venda);
    await processar();
    expect((await notaDe(venda)).situacao).toBe("REJEITADO");

    passar(10);
    await processar();
    expect(provedor.chamadas).toEqual(["EMITIR", "INUTILIZAR 1/1", "INUTILIZAR 1/1"]);
    expect((await notaDe(venda)).situacao).toBe("INUTILIZADO");
  });

  it("venda sem nota, cancelada: nada a fazer", async () => {
    balcao.configuracaoFiscal.configuracao = undefined;
    const venda = await vender(EAN_REFRI);
    await cancelar(venda);

    expect(await processar()).toBeUndefined();
  });
});

describe("ProcessarNotasFiscais — o que pode dar errado no meio", () => {
  it("o treino recomeçou enquanto o provedor respondia: nada é gravado", async () => {
    await vender(EAN_REFRI);
    provedor.aoEmitir = () => {
      balcao.documentosFiscais.itens.clear();
    };

    expect(await processar()).toBeUndefined();
    expect(balcao.documentosFiscais.itens.size).toBe(0);
  });

  it("o que sumiu entre a lista e a vez dele é pulado", async () => {
    await vender(EAN_REFRI);
    balcao.documentosFiscais.aProcessar = () => Promise.resolve([id("ffff")]);

    expect((await notas.executar()).isOk()).toBe(true);
    expect(provedor.chamadas).toEqual([]);
  });

  it.each([1, 2, 3, 4, 5])(
    "🔑 banco fora do ar na transação %i: devolve o erro, e a volta seguinte termina",
    async (falhaNa) => {
      const venda = await vender(EAN_REFRI);
      const { unitOfWork } = balcao;
      const antes = unitOfWork.transacoes;
      const original = unitOfWork.transacao.bind(unitOfWork);
      unitOfWork.transacao = (trabalho) => {
        unitOfWork.falharAoConfirmar = unitOfWork.transacoes - antes === falhaNa - 1;
        return original(trabalho);
      };

      expect((await notas.executar()).isErr()).toBe(true);

      unitOfWork.transacao = original;
      unitOfWork.falharAoConfirmar = false;
      provedor.consultarCom.push(AUTORIZADA);
      await processar();

      expect((await notaDe(venda)).situacao).toBe("AUTORIZADO");
      expect(provedor.chamadas.filter((chamada) => chamada === "EMITIR")).toHaveLength(1);
    },
  );
});
