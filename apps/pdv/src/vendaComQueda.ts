import type { VendaNoAgente } from "@erp/agente-contrato";

import type { ApiDoBalcao } from "./api/servidor.js";
import type {
  CredencialSupervisor,
  ItemNoFio,
  PagamentoNoFio,
  QuantidadeNoFio,
  VendaNoFio,
} from "./api/tipos.js";
import { agente } from "./balcao.js";

/**
 * A venda que sobrevive à queda do servidor.
 *
 * ### O que conta como queda
 *
 * **Só falha de transporte.** `fetch` que rejeita, tempo esgotado, 502, 503,
 * 504. Um 400 é o servidor dizendo que a venda está errada, e um 401 é sessão
 * expirada: cair para a fila nesses casos gravaria localmente uma venda que o
 * servidor vai recusar na importação — e o operador só descobriria no dia
 * seguinte, com o cliente longe.
 *
 * ### Uma vez offline, offline até o fim da venda
 *
 * Metade dos itens no servidor e metade na fila produziria duas vendas
 * parciais, nenhuma cobrável. Se o servidor some no meio, a venda **inteira**
 * passa para a estação — itens e o que já foi pago —, e sobe depois dizendo de
 * qual venda é continuação, para o servidor não ficar com as duas (ADR-0030).
 *
 * O que só o servidor sabe não passa: desconto (é ele quem confere o limite de
 * cada operador) e fiado (é ele quem conhece a dívida do cliente). O desconto
 * sai e a tela avisa; com fiado lançado, a venda espera o servidor.
 *
 * ### O que a fila faz e o que não faz
 *
 * Bipar, receber, concluir e desistir. Desconto, cliente, guardar e
 * devolução dependem do servidor — a tela desliga esses botões e diz por quê,
 * em vez de deixar o operador descobrir na hora de apertar.
 */

export type Origem = "SERVIDOR" | "FILA";

export class VendaIndisponivel extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "VendaIndisponivel";
  }
}

const SEM_CONEXAO =
  "Sem conexão com o servidor da loja. Verifique a rede e tente de novo.";

/**
 * Verdadeiro quando a falha é de transporte, e não do servidor recusando.
 *
 * `TypeError` é o que `fetch` lança quando não conseguiu falar com ninguém —
 * cabo solto, servidor desligado, DNS. Os 5xx aqui são os que significam
 * "tente de novo": 500 é defeito de programação no servidor, e reenviar não
 * resolve nem melhora.
 */
export function ehQuedaDeServidor(causa: unknown): boolean {
  if (causa instanceof TypeError) return true;

  const status = (causa as { readonly status?: unknown }).status;

  return status === 502 || status === 503 || status === 504;
}

export interface ContextoVenda {
  readonly api: ApiDoBalcao;
  readonly estacaoId: string;
  readonly operadorId: string;
  /**
   * No treino, a queda do servidor para a venda em vez de cair para a fila: a
   * fila do Agente entrega ao servidor de verdade, e a venda de treino
   * entraria no movimento da loja (ADR-0026).
   */
  readonly treinamento?: boolean | undefined;
}

const TREINO_SEM_SERVIDOR =
  "O treino precisa do servidor da loja, que não respondeu. Verifique a rede e tente de novo.";

export interface Leitura {
  readonly codigo: string;
  /** Peso digitado, com unidade. */
  readonly quantidade?: QuantidadeNoFio | undefined;
  /** O "3 ×": milésimos na unidade do produto. */
  readonly multiplicador?: string | undefined;
  readonly supervisor?: CredencialSupervisor | undefined;
}

/** A venda depois da operação, e por qual caminho ela segue. */
export interface Seguimento {
  readonly venda: VendaNoFio;
  readonly origem: Origem;
  /** O que o operador precisa saber sobre a passagem para a estação. */
  readonly aviso?: string | undefined;
}

export interface Bipado extends Seguimento {
  /** O item que a leitura criou ou engordou. Ausente na fila. */
  readonly item?: ItemNoFio | undefined;
  readonly somado: boolean;
  /** A venda passou para a estação, mas este item não entrou — e por quê. */
  readonly recusa?: string | undefined;
}

/**
 * Bipa um item, caindo para a fila se o servidor não responder.
 *
 * Quem chama guarda a origem devolvida e usa a mesma daí em diante.
 *
 * `aoAbrir` avisa da venda assim que o servidor a cria — **antes** do item. Se
 * o item for recusado (código errado, sem estoque), a venda aberta continua
 * sendo a da tela, e a próxima bipada entra nela em vez de abrir outra: sem
 * isso, cada código digitado errado deixaria uma venda vazia esquecida no
 * caixa.
 */
export async function biparItem(
  contexto: ContextoVenda,
  origem: Origem,
  vendaAberta: VendaNoFio | undefined,
  leitura: Leitura,
  aoAbrir?: (venda: VendaNoFio) => void,
): Promise<Bipado> {
  if (origem === "FILA") {
    return {
      venda: await biparNaFila(contexto, vendaAberta, leitura),
      origem,
      somado: false,
    };
  }

  let aberta = vendaAberta;

  try {
    if (aberta === undefined) {
      aberta = await contexto.api.iniciarVenda(contexto.estacaoId);
      aoAbrir?.(aberta);
    }

    const resposta = await contexto.api.adicionarItem(aberta.id, {
      codigo: leitura.codigo,
      quantidade:
        leitura.quantidade ??
        (leitura.multiplicador === undefined
          ? undefined
          : { milesimos: leitura.multiplicador }),
      supervisor: leitura.supervisor,
    });

    return {
      venda: resposta.venda,
      origem: "SERVIDOR",
      item: resposta.item,
      somado: resposta.somado,
    };
  } catch (causa) {
    exigirQueda(contexto, causa);
    vezesNaFila(leitura);

    if (aberta === undefined) {
      return {
        venda: await biparNaFila(contexto, undefined, leitura),
        origem: "FILA",
        somado: false,
      };
    }

    const assumida = await passarParaAEstacao(contexto, aberta, causa);

    try {
      return {
        ...assumida,
        venda: await biparNaFila(contexto, assumida.venda, leitura),
        somado: false,
      };
    } catch (recusa) {
      // A venda já é da estação, mesmo que este item não entre: devolvê-la para
      // o servidor deixaria a próxima bipada recomeçar a passagem do zero.
      if (!(recusa instanceof VendaIndisponivel)) throw recusa;

      return { ...assumida, somado: false, recusa: recusa.message };
    }
  }
}

/** Relança o que não é queda. No treino, a queda para a venda (ADR-0026). */
function exigirQueda(contexto: ContextoVenda, causa: unknown): void {
  if (!ehQuedaDeServidor(causa)) throw causa;
  if (contexto.treinamento === true) throw new VendaIndisponivel(TREINO_SEM_SERVIDOR);
}

/**
 * Entrega à estação a venda que o servidor deixou pela metade.
 *
 * Se a estação não puder assumir tudo, a venda continua como estava, do lado do
 * servidor, e quem chama recebe o motivo.
 */
async function passarParaAEstacao(
  contexto: ContextoVenda,
  venda: VendaNoFio,
  queda: unknown,
): Promise<Seguimento> {
  const ponte = await agente();
  // Computador sem Agente: vale o que o servidor disse, se disse alguma coisa.
  if (ponte === undefined) throw queda;

  if (venda.pagamentos.some(({ forma }) => forma === "CREDIARIO")) {
    throw new VendaIndisponivel(
      "O servidor não respondeu, e só ele registra o fiado. Aguarde a conexão voltar.",
    );
  }

  const assumida = await ponte.assumirVenda({
    estacaoId: contexto.estacaoId,
    operadorId: contexto.operadorId,
    continuaDe: venda.id,
    itens: venda.itens.map(({ produtoId, quantidade }) => ({ produtoId, quantidade })),
    pagamentos: venda.pagamentos.map(({ forma, valor }) => ({ forma, valor })),
  });
  if (assumida.tipo === "ERRO") throw new VendaIndisponivel(assumida.mensagem);

  const naEstacao = daFila(assumida.venda, venda.pagamentos);

  return {
    venda: naEstacao,
    origem: "FILA",
    aviso:
      naEstacao.total === venda.total
        ? "O servidor parou de responder. A venda continua nesta estação."
        : venda.descontoTotal === "0"
          ? "O servidor parou de responder e o total mudou. Confira com o cliente."
          : "O servidor parou de responder e o desconto saiu da venda. Confira o total com o cliente.",
  };
}

/** Quantas vezes bipar na fila, que só sabe receber um código de cada vez. */
function vezesNaFila(leitura: Leitura): number {
  if (leitura.quantidade !== undefined) {
    throw new VendaIndisponivel(
      "Sem conexão com o servidor, o peso digitado não entra. Use a etiqueta da balança.",
    );
  }

  if (leitura.multiplicador === undefined) return 1;

  const milesimos = BigInt(leitura.multiplicador);

  if (milesimos % 1000n !== 0n || milesimos > 99_000n) {
    throw new VendaIndisponivel(
      "Sem conexão com o servidor, a quantidade precisa ser inteira e até 99. Bipe item a item.",
    );
  }

  return Number(milesimos / 1000n);
}

async function biparNaFila(
  contexto: ContextoVenda,
  vendaAberta: VendaNoFio | undefined,
  leitura: Leitura,
): Promise<VendaNoFio> {
  const vezes = vezesNaFila(leitura);
  const ponte = await agente();

  // Computador sem Agente: não há fila. É o único caso em que a venda para.
  if (ponte === undefined) throw new VendaIndisponivel(SEM_CONEXAO);

  if (vendaAberta === undefined) {
    await ponte.iniciarVenda({
      estacaoId: contexto.estacaoId,
      operadorId: contexto.operadorId,
    });
  }

  let resultado = await ponte.adicionarItem(leitura.codigo);
  for (let vez = 1; vez < vezes && resultado.tipo === "OK"; vez += 1) {
    resultado = await ponte.adicionarItem(leitura.codigo);
  }

  if (resultado.tipo === "ERRO") throw new VendaIndisponivel(resultado.mensagem);

  return daFila(resultado.venda, vendaAberta?.pagamentos ?? []);
}

export interface Pagando {
  readonly forma: string;
  /** Rótulo para a lista da tela e o comprovante. */
  readonly descricao: string;
  readonly valor: string;
  readonly chave: string;
  readonly parcelas?: number | undefined;
  readonly autorizacao?: string | undefined;
  readonly confirmacao?: "MANUAL" | "SIMULADA" | undefined;
  readonly supervisor?: CredencialSupervisor | undefined;
}

/**
 * Registra um pagamento, levando a venda para a estação se o servidor sumir.
 *
 * Se na passagem o total mudou — o desconto saiu —, o pagamento **não** é
 * registrado: o cliente concordou com outro valor. A venda volta para a tela
 * com o aviso, e o operador recebe de novo.
 *
 * O servidor pode ter registrado o pagamento e só a resposta ter se perdido.
 * Não cobra duas vezes: a venda de lá é substituída pela da estação.
 */
export async function pagar(
  contexto: ContextoVenda,
  origem: Origem,
  venda: VendaNoFio,
  pagamento: Pagando,
): Promise<Seguimento> {
  if (origem === "FILA") {
    return { venda: await pagarNaFila(venda, pagamento), origem };
  }

  try {
    const resposta = await contexto.api.registrarPagamento(venda.id, {
      forma: pagamento.forma,
      valor: pagamento.valor,
      parcelas: pagamento.parcelas,
      autorizacao: pagamento.autorizacao,
      confirmacao: pagamento.confirmacao,
      chave: pagamento.chave,
      supervisor: pagamento.supervisor,
    });

    return { venda: resposta.venda, origem };
  } catch (causa) {
    exigirQueda(contexto, causa);

    // Repetir com a mesma chave não lança duas vezes: vale esperar.
    if (pagamento.forma === "CREDIARIO" && (await agente()) !== undefined) {
      throw new VendaIndisponivel(
        "O servidor não respondeu, e só ele registra o fiado. Escolha outra forma ou aguarde.",
      );
    }

    const assumida = await passarParaAEstacao(contexto, venda, causa);
    if (assumida.venda.total !== venda.total) return assumida;

    return { ...assumida, venda: await pagarNaFila(assumida.venda, pagamento) };
  }
}

async function pagarNaFila(venda: VendaNoFio, pagamento: Pagando): Promise<VendaNoFio> {
  const ponte = await agente();
  if (ponte === undefined) throw new VendaIndisponivel(SEM_CONEXAO);

  const resultado = await ponte.registrarPagamento(pagamento.forma, pagamento.valor);
  if (resultado.tipo === "ERRO") throw new VendaIndisponivel(resultado.mensagem);

  const pagamentos: PagamentoNoFio[] = [
    ...venda.pagamentos,
    {
      indice: venda.pagamentos.length,
      forma: pagamento.forma,
      descricao: pagamento.descricao,
      valor: pagamento.valor,
      parcelas: pagamento.parcelas ?? 1,
      autorizacao: pagamento.autorizacao,
      confirmacao: "MANUAL",
    },
  ];

  return {
    ...venda,
    faltaPagar: resultado.faltaPagar,
    ...pagosETroco(venda.total, pagamentos),
  };
}

/**
 * Fecha a venda. Na fila, retorna só depois de o disco ter confirmado.
 *
 * Devolve a venda como ficou; o troco vem nela. Se o servidor sumir aqui, a
 * estação assume e conclui — e se ele já tinha concluído antes de sumir, a
 * importação reconhece a venda em vez de criar outra. Se o total mudou na
 * passagem, a venda volta **aberta**, para o operador receber a diferença.
 */
export async function finalizar(
  contexto: ContextoVenda,
  origem: Origem,
  venda: VendaNoFio,
): Promise<Seguimento> {
  if (origem === "FILA") return { venda: await finalizarNaFila(venda), origem };

  try {
    return { venda: await contexto.api.finalizar(venda.id), origem };
  } catch (causa) {
    exigirQueda(contexto, causa);

    const assumida = await passarParaAEstacao(contexto, venda, causa);
    if (assumida.venda.total !== venda.total) return assumida;

    return { ...assumida, venda: await finalizarNaFila(assumida.venda) };
  }
}

async function finalizarNaFila(venda: VendaNoFio): Promise<VendaNoFio> {
  const ponte = await agente();
  if (ponte === undefined) throw new VendaIndisponivel(SEM_CONEXAO);

  const resultado = await ponte.finalizar(venda.id);
  if (resultado.tipo === "ERRO") throw new VendaIndisponivel(resultado.mensagem);

  return { ...venda, status: "FINALIZADA", faltaPagar: "0", troco: resultado.troco };
}

/** Desiste da venda na fila — nada foi gravado, nada sobra. */
export async function descartarNaFila(): Promise<void> {
  const ponte = await agente();
  await ponte?.cancelar();
}

/**
 * A venda da fila no formato da tela.
 *
 * Sem número — numerar é do servidor, e duas estações isoladas escolhendo
 * sozinhas produziriam duas vendas 47 no mesmo dia — e sem desconto, que a
 * fila não aplica.
 */
function daFila(venda: VendaNoAgente, pagamentos: readonly PagamentoNoFio[]): VendaNoFio {
  return {
    id: venda.id,
    numero: 0,
    status: "ABERTA",
    estacaoId: "",
    operadorId: "",
    abertaEm: new Date().toISOString(),
    subtotal: venda.total,
    descontoItens: "0",
    descontoVenda: "0",
    descontoTotal: "0",
    total: venda.total,
    faltaPagar: venda.faltaPagar,
    ...pagosETroco(venda.total, pagamentos),
    itens: venda.itens.map((item) => ({
      numero: item.numero,
      produtoId: "",
      descricao: item.descricao,
      quantidade: item.quantidade,
      precoUnitario: item.precoUnitario,
      totalBruto: item.total,
      desconto: "0",
      descontoRateado: "0",
      total: item.total,
    })),
    pagamentos,
  };
}

/** Só para exibir a venda offline: o troco que vale é o que a fila devolve ao concluir. */
function pagosETroco(
  total: string,
  pagamentos: readonly PagamentoNoFio[],
): {
  readonly totalPago: string;
  readonly troco: string;
  readonly pagamentos: readonly PagamentoNoFio[];
} {
  const pago = pagamentos.reduce((soma, pagamento) => soma + BigInt(pagamento.valor), 0n);
  const sobra = pago - BigInt(total);

  return {
    totalPago: pago.toString(),
    troco: (sobra > 0n ? sobra : 0n).toString(),
    pagamentos,
  };
}
