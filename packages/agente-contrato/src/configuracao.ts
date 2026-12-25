/**
 * O `config.json` do Agente, como quem instala o grava.
 *
 * São dois instaladores — o do servidor da loja e o do caixa (ADR-0036) — e um
 * leitor só. A forma mora aqui para os dois não divergirem: um campo com outro
 * nome não dá erro na instalação, dá venda parada na fila.
 */
export interface DadosDaConfiguracao {
  /** Endereço do servidor da loja. */
  readonly api: string;
  readonly segredo: string;
  readonly credencial: string;
  readonly pasta: string;
  /** De onde a tela é servida. */
  readonly origens: readonly string[];
  /** Só no computador de um caixa que não é o servidor. */
  readonly tela?:
    | { readonly porta: number; readonly estacaoId: string; readonly nome: string }
    | undefined;
  /** O conteúdo do arquivo que já existe, se existe. */
  readonly anterior?: string | undefined;
}

export interface ConfiguracaoGravada {
  readonly conteudo: string;
  /** Existia um arquivo que não dava para ler; a impressora voltou ao padrão. */
  readonly anteriorIlegivel: boolean;
}

/**
 * A impressora e as colunas são do técnico, que as aponta à mão, e sobrevivem a
 * qualquer reinstalação. O resto é de quem instala e é regravado.
 */
export function conteudoDaConfiguracao(dados: DadosDaConfiguracao): ConfiguracaoGravada {
  const anterior = lerObjeto(dados.anterior);

  const configuracao = {
    api: dados.api,
    segredo: dados.segredo,
    credencial: dados.credencial,
    pastaDados: dados.pasta.replaceAll("\\", "/"),
    origensPermitidas: dados.origens,
    ...(dados.tela === undefined ? {} : { tela: dados.tela }),
    impressora: anterior?.["impressora"] ?? { tipo: "NENHUMA" },
    colunas: anterior?.["colunas"] ?? 48,
  };

  return {
    conteudo: `${JSON.stringify(configuracao, null, 2)}\n`,
    anteriorIlegivel: dados.anterior !== undefined && anterior === undefined,
  };
}

/** Tolera a marca que o Bloco de Notas põe no começo do arquivo. */
export function lerObjeto(
  texto: string | undefined,
): Record<string, unknown> | undefined {
  try {
    const lido: unknown = JSON.parse((texto ?? "").replace(/^\uFEFF/, ""));

    return typeof lido === "object" && lido !== null
      ? (lido as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
