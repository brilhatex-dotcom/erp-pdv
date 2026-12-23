import { ClienteAgente } from "@erp/agente-contrato";

/**
 * O Agente Local, visto de dentro da tela.
 *
 * ### Descoberto de tempos em tempos, não a cada bipada
 *
 * A resposta vale alguns segundos. Perguntar a cada item custaria uma ida à
 * rede local no caminho mais quente do produto; perguntar uma vez só faria a
 * tela que abriu antes do serviço — o computador ligando de manhã — passar o
 * dia sem contingência.
 *
 * ### Ausência de Agente não é erro
 *
 * No treino, no segundo computador, ou antes de o serviço subir, não há Agente.
 * A tela continua vendendo contra o servidor da loja: o que ela perde é
 * contingência e gaveta, não a venda (princípio 1).
 *
 * ### O segredo vem do servidor da loja
 *
 * O código do navegador é público e não pode carregá-lo embutido. Ele chega no
 * contexto do caixa, depois do login, e fica só em memória: gravado no
 * navegador, sobreviveria a quem saiu (ADR-0030).
 */

const VALIDADE_MS = 10_000;

interface Conhecido {
  readonly segredo: string;
  readonly cliente: ClienteAgente;
}

let conhecido: Conhecido | undefined;
let consulta: { readonly resposta: Promise<boolean>; readonly em: number } | undefined;
let paraTeste: { readonly cliente: ClienteAgente | undefined } | undefined;

/** Chamado com o contexto do caixa. Sem segredo, a estação trabalha sem Agente. */
export function definirSegredoDoAgente(segredo: string | undefined): void {
  if (conhecido?.segredo === segredo) return;

  conhecido =
    segredo === undefined
      ? undefined
      : { segredo, cliente: new ClienteAgente({ segredo }) };
  consulta = undefined;
}

/** O Agente desta estação, ou `undefined` quando não há um. */
export async function agente(): Promise<ClienteAgente | undefined> {
  if (paraTeste !== undefined) return paraTeste.cliente;
  if (conhecido === undefined) return undefined;

  const { cliente } = conhecido;
  const agora = Date.now();

  if (consulta === undefined || agora - consulta.em > VALIDADE_MS) {
    consulta = { resposta: cliente.disponivel(), em: agora };
  }

  return (await consulta.resposta) ? cliente : undefined;
}

/**
 * Substitui o cliente — só para teste.
 *
 * A alternativa seria injetar o cliente em cada tela que o usa, o que espalharia
 * um detalhe de infraestrutura por toda a interface para servir apenas ao teste.
 */
export function definirAgenteParaTeste(substituto: ClienteAgente | undefined): void {
  paraTeste = { cliente: substituto };
}

/** Volta ao começo: sem segredo, sem resposta guardada e sem dublê. */
export function esquecerAgente(): void {
  paraTeste = undefined;
  definirSegredoDoAgente(undefined);
}
