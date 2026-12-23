import type { EstadoConexaoNoAgente } from "@erp/agente-contrato";

import type { FilaDeVendas, VendaPendente } from "../armazenamento-local/filaDeVendas.js";

/**
 * Envia ao servidor as vendas que ficaram na fila.
 *
 * ### Reenviar tem que ser seguro
 *
 * A resposta do servidor pode se perder depois de ele ter gravado a venda. Se o
 * reenvio criasse uma segunda venda, o fechamento de caixa acusaria dinheiro
 * que não existe — e ninguém conseguiria explicar de onde veio. Por isso a
 * venda leva um identificador gerado na estação: o servidor reconhece o repetido
 * e responde "já tenho essa" em vez de criar outra.
 *
 * ### Uma de cada vez, na ordem
 *
 * Enviar em paralelo seria mais rápido e produziria vendas fora de ordem no
 * relatório do dia. A fila de uma estação tem dezenas de itens; a ordem vale
 * mais que os milissegundos.
 *
 * ### Falha não é motivo para desistir
 *
 * O servidor voltar leva o tempo que leva. O recuo exponencial evita que a
 * estação martele a rede da loja — que é a mesma rede pela qual o outro caixa
 * está tentando vender.
 */

export type ResultadoEnvio =
  | { readonly tipo: "ACEITA" }
  /** O servidor já tinha esta venda. Vale como aceita. */
  | { readonly tipo: "JA_EXISTIA" }
  /** O servidor recusou esta venda: reenviar sozinho não vai resolver. */
  | { readonly tipo: "RECUSADA"; readonly motivo: string }
  /** Rede, servidor fora do ar, tempo esgotado: tentar de novo depois. */
  | { readonly tipo: "INDISPONIVEL"; readonly motivo: string }
  /**
   * O servidor atende, mas esta venda ainda não pode entrar — caixa fechado, por
   * exemplo. Espera na fila sem segurar as outras.
   */
  | { readonly tipo: "ADIADA"; readonly motivo: string };

export interface EnvioDeVendas {
  enviar(venda: VendaPendente): Promise<ResultadoEnvio>;
  /**
   * O servidor está atendendo? `undefined` quando sim; senão, o motivo.
   *
   * Sem isto, a estação com a fila vazia só descobriria a queda na primeira
   * venda — e o caixa merece saber antes de começar a atender.
   */
  sondar(): Promise<string | undefined>;
}

/**
 * Conectado **também tem fila**: a estação pode ter acabado de abrir com vendas
 * de ontem ainda não enviadas. Omitir o número faria o fechamento de caixa
 * acreditar que não há nada pendente justamente no momento em que há.
 */
export type EstadoConexao = EstadoConexaoNoAgente;

/** Depois disto, o problema deixou de ser do caixa e passa a ser do gerente. */
export const LIMITE_CRITICO_MS = 4 * 60 * 60 * 1000;

const RECUO_INICIAL_MS = 1000;
/**
 * O teto é também quanto o caixa espera, no pior caso, para as vendas subirem
 * depois que o servidor volta. Uma pergunta pequena a cada 15 segundos não pesa
 * na rede da loja; um minuto inteiro seguraria o fechamento do caixa.
 */
const RECUO_MAXIMO_MS = 15_000;
/** Entre uma sondagem e outra quando está tudo bem. */
const INTERVALO_CONECTADO_MS = 5000;

export interface OpcoesSincronizador {
  readonly fila: FilaDeVendas;
  readonly envio: EnvioDeVendas;
  readonly agora?: () => Date;
  readonly registrar?: (mensagem: string) => void;
}

export interface ResumoSincronizacao {
  readonly enviadas: number;
  readonly recusadas: number;
  /** Verdadeiro quando parou por indisponibilidade — há mais a enviar. */
  readonly interrompida: boolean;
}

export class Sincronizador {
  readonly #fila: FilaDeVendas;
  readonly #envio: EnvioDeVendas;
  readonly #agora: () => Date;
  readonly #registrar: (mensagem: string) => void;

  #recuoMs = RECUO_INICIAL_MS;
  #offlineDesde: Date | undefined;
  readonly #motivoDoAdiamento = new Map<string, string>();
  #emCurso: Promise<ResumoSincronizacao> | undefined;

  constructor(opcoes: OpcoesSincronizador) {
    this.#fila = opcoes.fila;
    this.#envio = opcoes.envio;
    this.#agora = opcoes.agora ?? (() => new Date());
    this.#registrar = opcoes.registrar ?? ((): void => undefined);
  }

  /** Quanto esperar antes da próxima tentativa. */
  get proximaTentativaEmMs(): number {
    return this.#offlineDesde === undefined ? INTERVALO_CONECTADO_MS : this.#recuoMs;
  }

  get conectado(): boolean {
    return this.#offlineDesde === undefined;
  }

  /**
   * Tenta esvaziar a fila.
   *
   * **Para na primeira indisponibilidade.** Insistir nas seguintes gastaria a
   * rede para colher o mesmo erro, e furaria a ordem das vendas — a próxima
   * chegaria antes de uma que falhou.
   *
   * Uma passada de cada vez: o relógio e o pedido da tela ao mesmo tempo
   * mandariam a mesma venda duas vezes.
   *
   * As recusadas só vão junto quando alguém pede (`comRecusadas`), depois de
   * resolver o motivo.
   */
  async sincronizar(
    opcoes: { readonly comRecusadas?: boolean } = {},
  ): Promise<ResumoSincronizacao> {
    while (this.#emCurso !== undefined) {
      const resumo = await this.#emCurso.catch(() => undefined);
      if (opcoes.comRecusadas !== true && resumo !== undefined) return resumo;
    }

    this.#emCurso = this.#passar(opcoes.comRecusadas === true);

    try {
      return await this.#emCurso;
    } finally {
      this.#emCurso = undefined;
    }
  }

  async #passar(comRecusadas: boolean): Promise<ResumoSincronizacao> {
    const { pendentes, recusadas: paradas } = this.#fila.ler();
    const vendas = comRecusadas
      ? [...paradas.map(({ venda }) => venda), ...pendentes]
      : pendentes;

    let enviadas = 0;
    let recusadas = 0;

    if (vendas.length === 0) {
      const motivo = await this.#envio.sondar();

      if (motivo !== undefined) {
        this.#aoFalhar(motivo);
        return { enviadas, recusadas, interrompida: true };
      }
    }

    for (const venda of vendas) {
      const resultado = await this.#envio.enviar(venda);

      switch (resultado.tipo) {
        case "INDISPONIVEL":
          this.#aoFalhar(resultado.motivo);
          return { enviadas, recusadas, interrompida: true };

        case "ADIADA":
          // Uma vez por motivo: a fila é tentada a cada poucos segundos, e o
          // caixa pode passar a noite fechado.
          if (this.#motivoDoAdiamento.get(venda.id) !== resultado.motivo) {
            this.#motivoDoAdiamento.set(venda.id, resultado.motivo);
            this.#registrar(`Venda ${venda.id} continua na fila: ${resultado.motivo}`);
          }
          break;

        case "RECUSADA":
          // Mantê-la na lista de envio faria a estação tentar para sempre;
          // apagá-la perderia uma venda que aconteceu. Fica guardada, contada
          // na tela, até alguém resolver.
          this.#registrar(
            `Venda ${venda.id} recusada pelo servidor: ${resultado.motivo}`,
          );
          this.#fila.recusar(venda.id, resultado.motivo, this.#agora());
          recusadas += 1;
          break;

        case "ACEITA":
        case "JA_EXISTIA":
          this.#fila.confirmar(venda.id, this.#agora());
          this.#motivoDoAdiamento.delete(venda.id);
          enviadas += 1;
      }
    }

    this.#aoConseguir();

    return { enviadas, recusadas, interrompida: false };
  }

  /** O que o indicador da tela mostra. */
  estado(): EstadoConexao {
    const { pendentes, recusadas } = this.#fila.ler();
    const fila = {
      pendentes: pendentes.length,
      recusadas: recusadas.length,
      motivoDaRecusa: recusadas.at(-1)?.motivo,
    };

    if (this.#offlineDesde === undefined) return { tipo: "CONECTADO", ...fila };

    const desdeMs = this.#agora().getTime() - this.#offlineDesde.getTime();

    return desdeMs >= LIMITE_CRITICO_MS
      ? { tipo: "OFFLINE_CRITICO", ...fila, desdeMs }
      : { tipo: "OFFLINE", ...fila };
  }

  #aoFalhar(motivo: string): void {
    // Só a queda vai para o log, e não cada tentativa: uma noite sem servidor
    // encheria o arquivo de linhas iguais e enterraria a que interessa.
    if (this.#offlineDesde === undefined) {
      this.#registrar(`Servidor não respondeu: ${motivo}`);
      this.#offlineDesde = this.#agora();
    } else {
      this.#recuoMs = Math.min(this.#recuoMs * 2, RECUO_MAXIMO_MS);
    }
  }

  #aoConseguir(): void {
    if (this.#offlineDesde !== undefined) this.#registrar("Servidor voltou.");
    this.#offlineDesde = undefined;
    this.#recuoMs = RECUO_INICIAL_MS;
  }
}
