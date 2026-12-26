import type { ProcessarNotasFiscais } from "@erp/application";
import type { FastifyInstance } from "fastify";

/** Depois de um erro nosso ou do banco: sem pressa, e sem desistir. */
const NOVA_TENTATIVA_MS = 60_000;
/** O `setTimeout` estoura acima de 2^31: uma espera longa vira várias. */
const MAIOR_ESPERA_MS = 60 * 60 * 1000;

/**
 * Quem acorda o processamento das notas, e garante um por vez.
 *
 * É pedido depois de cada operação que grava, e volta sozinho quando há nota
 * esperando nova tentativa. Nenhuma falha sai daqui: nota que não anda é
 * problema da nota, e o servidor é o caixa da loja (princípio 1).
 */
export class EmissorDeNotas {
  #emCurso: Promise<void> = Promise.resolve();
  #marcada: Promise<void> | undefined;
  #semEsperar = false;
  #relogio: NodeJS.Timeout | undefined;
  #parado = false;

  constructor(
    private readonly processar: Pick<ProcessarNotasFiscais, "executar">,
    private readonly aoFalhar: (motivo: unknown) => void,
  ) {}

  /** Termina quando uma passada **começada depois** deste pedido termina. */
  acordar({ semEsperar = false } = {}): Promise<void> {
    this.#semEsperar ||= semEsperar;
    this.#marcada ??= this.#emCurso.then(() => {
      this.#marcada = undefined;
      this.#emCurso = this.#passar();

      return this.#emCurso;
    });

    return this.#marcada;
  }

  /** Espera a passada em curso: o banco ainda precisa estar de pé para ela. */
  parar(): Promise<void> {
    this.#parado = true;
    clearTimeout(this.#relogio);

    return this.#emCurso;
  }

  async #passar(): Promise<void> {
    if (this.#parado) return;

    clearTimeout(this.#relogio);
    const semEsperar = this.#semEsperar;
    this.#semEsperar = false;

    try {
      const resultado = await this.processar.executar({ semEsperar });
      if (resultado.isErr()) {
        this.#falhar(resultado.error);
        return;
      }

      const voltarEm = resultado.unwrap();
      if (voltarEm !== undefined) this.#agendar(voltarEm.getTime() - Date.now());
    } catch (causa) {
      this.#falhar(causa);
    }
  }

  #falhar(motivo: unknown): void {
    this.aoFalhar(motivo);
    this.#agendar(NOVA_TENTATIVA_MS);
  }

  #agendar(espera: number): void {
    // Pararam no meio da passada: um relógio novo sobreviveria ao servidor.
    if (this.#parado) return;

    this.#relogio = setTimeout(
      () => void this.acordar(),
      Math.min(Math.max(espera, 0), MAIOR_ESPERA_MS),
    );
    this.#relogio.unref();
  }
}

/** Monta o emissor e o acorda depois de cada operação que deu certo. */
export function ligarEmissor(
  servidor: FastifyInstance,
  processar: Pick<ProcessarNotasFiscais, "executar">,
): EmissorDeNotas {
  const emissor = new EmissorDeNotas(processar, (motivo) => {
    servidor.log.error({ err: motivo }, "o processamento das notas fiscais falhou");
  });

  servidor.addHook("onResponse", (requisicao, resposta) => {
    if (requisicao.method !== "GET" && resposta.statusCode < 400) void emissor.acordar();

    return Promise.resolve();
  });
  servidor.addHook("onClose", () => emissor.parar());

  return emissor;
}
