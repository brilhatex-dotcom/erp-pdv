/**
 * Perguntas e respostas na janela preta do Windows.
 *
 * Escrito à mão porque o `readline` do Node não sabe esconder o que se digita, e
 * uma dependência só para trocar letra por asterisco não se justifica.
 */
export interface Terminal {
  escrever(texto: string): void;
  /** `undefined` quando a pessoa desistiu: Ctrl+C, ou a janela foi fechada. */
  perguntar(texto: string, opcoes?: { oculto?: boolean }): Promise<string | undefined>;
}

/** O que se usa do `process.stdin` — a parte do teclado só existe num terminal. */
export interface EntradaDeTeclado extends NodeJS.ReadableStream {
  readonly isTTY?: boolean;
  setRawMode?(ligado: boolean): unknown;
}

const CTRL_C = "\u0003";
const APAGAR = new Set(["\b", "\u007f"]);
/** Setas, Home, F1…: chegam como sequência, e não são texto. */
// eslint-disable-next-line no-control-regex
const TECLAS_ESPECIAIS = /\u001b(?:\[[0-9;]*[A-Za-z~]|O[A-Z]|)/g;

export class TerminalDoConsole implements Terminal {
  /** O que já chegou e ainda não foi lido: a entrada pode vir toda de uma vez. */
  #chegou: string[] = [];
  #acabou = false;
  #ultimoFoiRetorno = false;
  #avisar: () => void = () => undefined;
  readonly #interativo: boolean;

  constructor(
    private readonly entrada: EntradaDeTeclado,
    private readonly saida: NodeJS.WritableStream,
  ) {
    this.#interativo = entrada.isTTY === true;

    entrada.setEncoding("utf8");
    entrada.on("data", (pedaco: string | Buffer) => {
      this.#chegou.push(...Array.from(String(pedaco).replace(TECLAS_ESPECIAIS, "")));
      this.#avisar();
    });
    entrada.on("end", () => {
      this.#acabou = true;
      this.#avisar();
    });
  }

  escrever(texto: string): void {
    this.saida.write(`${texto}\n`);
  }

  async perguntar(
    texto: string,
    opcoes: { oculto?: boolean } = {},
  ): Promise<string | undefined> {
    this.saida.write(texto);
    // Tecla a tecla, sem o console repetir: é o que permite o asterisco.
    if (this.#interativo) this.entrada.setRawMode?.(true);

    try {
      return await this.#lerLinha(opcoes.oculto === true);
    } finally {
      if (this.#interativo) this.entrada.setRawMode?.(false);
      this.saida.write("\n");
    }
  }

  async #lerLinha(oculto: boolean): Promise<string | undefined> {
    const linha: string[] = [];

    for (;;) {
      const tecla = await this.#proximaTecla();

      // O Enter do Windows, fora do teclado, chega como dois caracteres.
      const sobraDoEnter = tecla === "\n" && this.#ultimoFoiRetorno;
      this.#ultimoFoiRetorno = tecla === "\r";
      if (sobraDoEnter) continue;

      if (tecla === undefined || tecla === CTRL_C) return undefined;
      if (tecla === "\r" || tecla === "\n") return linha.join("");

      if (APAGAR.has(tecla)) {
        if (linha.pop() !== undefined) this.#ecoar("\b \b");
        continue;
      }

      if (tecla < " ") continue;

      linha.push(tecla);
      this.#ecoar(oculto ? "*" : tecla);
    }
  }

  async #proximaTecla(): Promise<string | undefined> {
    while (this.#chegou.length === 0 && !this.#acabou) {
      await new Promise<void>((resolver) => {
        this.#avisar = resolver;
      });
    }

    return this.#chegou.shift();
  }

  #ecoar(texto: string): void {
    if (this.#interativo) this.saida.write(texto);
  }
}
