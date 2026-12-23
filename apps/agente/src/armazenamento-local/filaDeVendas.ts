import {
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  openSync,
  readFileSync,
  readSync,
  writeFileSync,
  writeSync,
} from "node:fs";

/**
 * Fila de vendas pendentes de sincronização.
 *
 * **É o arquivo mais importante do produto.** Enquanto o servidor está fora do
 * ar, ele é o único lugar do mundo onde a venda existe. Tudo aqui é desenhado
 * em torno disso.
 *
 * ### Append-only, como o estoque e o caixa
 *
 * Uma venda gravada é fato (princípio 5). Sincronizar não apaga nem reescreve a
 * linha: acrescenta outra dizendo "esta foi confirmada". Reescrever o arquivo a
 * cada confirmação abriria a janela em que uma queda de energia deixaria o
 * arquivo pela metade — justamente com as vendas ainda não enviadas dentro.
 *
 * ### Gravação síncrona, com `fsync`
 *
 * `fsyncSync` força o sistema operacional a levar a linha ao disco antes de
 * retornar — fechar o arquivo não basta, porque o conteúdo ainda pode estar só
 * na memória. É mais lento e é exatamente o que se quer: o operador só ouve
 * "pronto" depois de o disco ter confirmado.
 *
 * ### Linha quebrada não contamina o arquivo
 *
 * Falta de luz no meio de uma escrita pode deixar a última linha incompleta. Na
 * leitura, uma linha ilegível é **descartada e contada**, e o resto do arquivo
 * segue válido. É a vantagem concreta do formato de linha sobre um banco: o
 * estrago fica do tamanho de uma venda, não do arquivo inteiro (ADR-0021).
 *
 * ### Recusada não é apagada
 *
 * A venda que o servidor recusou aconteceu: o dinheiro está na gaveta. Ela sai
 * da lista de envio, para não travar as outras, e continua aqui, contada na
 * tela, até entrar.
 */

/** Uma venda esperando para ser enviada. */
export interface VendaPendente {
  /**
   * Identificador gerado na estação, **antes** de qualquer ida ao servidor.
   *
   * É ele que torna o reenvio seguro: o servidor reconhece o mesmo
   * identificador e não cria a venda duas vezes. Sem isso, uma resposta perdida
   * na rede viraria venda duplicada — e o fechamento de caixa acusaria dinheiro
   * que não existe.
   */
  readonly id: string;
  readonly estacaoId: string;
  readonly operadorId: string;
  readonly registradaEm: string;
  /** A venda do servidor que esta continua, quando ele caiu no meio dela. */
  readonly continuaDe?: string | undefined;
  readonly itens: readonly {
    readonly codigo: string;
    readonly produtoId?: string | undefined;
    readonly quantidade?: { readonly milesimos: string; readonly unidade: string };
    /** O preço cobrado do cliente, em centavos. */
    readonly precoUnitario?: string | undefined;
  }[];
  readonly pagamentos: readonly {
    readonly forma: string;
    readonly valor: string;
  }[];
  readonly total: string;
}

type Registro =
  | { readonly tipo: "VENDA"; readonly venda: VendaPendente }
  | { readonly tipo: "CONFIRMADA"; readonly id: string; readonly em: string }
  | {
      readonly tipo: "RECUSADA";
      readonly id: string;
      readonly em: string;
      readonly motivo: string;
    };

export interface VendaRecusada {
  readonly venda: VendaPendente;
  readonly motivo: string;
}

export interface EstadoDaFila {
  readonly pendentes: readonly VendaPendente[];
  /** O servidor recusou. Só voltam a ser enviadas quando alguém pede. */
  readonly recusadas: readonly VendaRecusada[];
  /** Linhas ilegíveis descartadas na leitura — sintoma de queda de energia. */
  readonly linhasCorrompidas: number;
}

export class FilaDeVendas {
  constructor(private readonly caminho: string) {}

  /**
   * Grava a venda e só então retorna.
   *
   * Quem chama pode dizer "venda concluída" ao operador com segurança: quando
   * esta função retorna, o disco já confirmou.
   */
  enfileirar(venda: VendaPendente): void {
    this.#acrescentar({ tipo: "VENDA", venda });
  }

  /** Marca a venda como aceita pelo servidor. Não apaga nada. */
  confirmar(id: string, em: Date): void {
    this.#acrescentar({ tipo: "CONFIRMADA", id, em: em.toISOString() });
  }

  /** Tira a venda do envio automático, sem perdê-la. */
  recusar(id: string, motivo: string, em: Date): void {
    this.#acrescentar({ tipo: "RECUSADA", id, em: em.toISOString(), motivo });
  }

  /**
   * O que ainda falta enviar, na ordem em que foi vendido.
   *
   * A ordem importa: as vendas entram no servidor na sequência em que
   * aconteceram, e é assim que o relatório do dia bate com a fita do caixa.
   */
  ler(): EstadoDaFila {
    if (!existsSync(this.caminho)) {
      return { pendentes: [], recusadas: [], linhasCorrompidas: 0 };
    }

    const linhas = readFileSync(this.caminho, "utf8").split("\n");
    const vendas = new Map<string, VendaPendente>();
    const confirmadas = new Set<string>();
    const motivos = new Map<string, string>();
    let linhasCorrompidas = 0;

    for (const linha of linhas) {
      if (linha.trim() === "") continue;

      const registro = interpretar(linha);

      if (registro === undefined) {
        linhasCorrompidas += 1;
        continue;
      }

      if (registro.tipo === "VENDA") vendas.set(registro.venda.id, registro.venda);
      else if (registro.tipo === "RECUSADA") motivos.set(registro.id, registro.motivo);
      else confirmadas.add(registro.id);
    }

    const pendentes: VendaPendente[] = [];
    const recusadas: VendaRecusada[] = [];

    for (const venda of vendas.values()) {
      if (confirmadas.has(venda.id)) continue;

      const motivo = motivos.get(venda.id);
      if (motivo === undefined) pendentes.push(venda);
      else recusadas.push({ venda, motivo });
    }

    return { pendentes, recusadas, linhasCorrompidas };
  }

  quantidadePendente(): number {
    return this.ler().pendentes.length;
  }

  /**
   * Reescreve o arquivo sem o que já foi confirmado.
   *
   * Só roda com a fila **vazia de pendentes e de recusadas** — na partida do
   * Agente. Compactar com venda dentro trocaria um arquivo que só cresce por
   * uma janela em que uma queda de energia leva tudo. Linha ilegível também
   * impede: pode ser uma venda que o suporte ainda consegue ler a olho.
   *
   * Devolve quantas linhas foram descartadas.
   */
  compactar(): number {
    const { pendentes, recusadas, linhasCorrompidas } = this.ler();

    if (pendentes.length + recusadas.length + linhasCorrompidas > 0) return 0;
    if (!existsSync(this.caminho)) return 0;

    const antes = readFileSync(this.caminho, "utf8")
      .split("\n")
      .filter((linha) => linha.trim() !== "").length;

    writeFileSync(this.caminho, "", "utf8");

    return antes;
  }

  #acrescentar(registro: Registro): void {
    // A linha e a quebra vão numa escrita só: duas escritas deixariam a janela
    // em que a queda de energia separa o conteúdo do terminador.
    const linha = `${this.#terminadorQueFalta()}${JSON.stringify(registro)}\n`;

    const descritor = openSync(this.caminho, "a");

    try {
      writeSync(descritor, linha, null, "utf8");
      fsyncSync(descritor);
    } finally {
      closeSync(descritor);
    }
  }

  /**
   * A quebra de linha que uma queda de energia comeu.
   *
   * Com a última linha cortada ao meio, a próxima venda grudaria nela e as duas
   * ficariam ilegíveis — a queda de ontem apagaria a primeira venda de hoje.
   */
  #terminadorQueFalta(): "" | "\n" {
    if (!existsSync(this.caminho)) return "";

    const descritor = openSync(this.caminho, "r");

    try {
      const { size } = fstatSync(descritor);
      if (size === 0) return "";

      const ultimo = Buffer.alloc(1);
      readSync(descritor, ultimo, 0, 1, size - 1);

      return ultimo.toString("latin1") === "\n" ? "" : "\n";
    } finally {
      closeSync(descritor);
    }
  }
}

/** `undefined` para linha ilegível — a última de um arquivo truncado. */
function interpretar(linha: string): Registro | undefined {
  let bruto: unknown;

  try {
    bruto = JSON.parse(linha);
  } catch {
    return undefined;
  }

  if (typeof bruto !== "object" || bruto === null) return undefined;

  const registro = bruto as Partial<Registro>;

  if (registro.tipo === "CONFIRMADA") {
    return typeof registro.id === "string" && typeof registro.em === "string"
      ? { tipo: "CONFIRMADA", id: registro.id, em: registro.em }
      : undefined;
  }

  if (registro.tipo === "RECUSADA") {
    return typeof registro.id === "string"
      ? {
          tipo: "RECUSADA",
          id: registro.id,
          em: String(registro.em),
          motivo: String(registro.motivo),
        }
      : undefined;
  }

  if (registro.tipo === "VENDA") {
    const venda = (registro as { venda?: unknown }).venda;

    // Só o identificador é conferido: é o que a fila precisa para não duplicar.
    // Validar a venda inteira aqui faria uma mudança de campo no futuro
    // descartar vendas antigas que estavam perfeitamente boas.
    return typeof venda === "object" &&
      venda !== null &&
      typeof (venda as { id?: unknown }).id === "string"
      ? { tipo: "VENDA", venda: venda as VendaPendente }
      : undefined;
  }

  return undefined;
}
