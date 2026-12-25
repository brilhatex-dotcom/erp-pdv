/**
 * A impressora de um caixa, como a tela a mostra e o Agente a guarda (ADR-0037).
 *
 * É de **cada computador**, e não da loja: o caixa 1 pode ter uma térmica no cabo
 * USB e o caixa 2 uma de rede.
 */
export type LigacaoDaImpressora =
  | { readonly tipo: "NENHUMA" }
  /** Instalada no Windows deste computador — é o caso do cabo USB. */
  | { readonly tipo: "WINDOWS"; readonly nome: string }
  | { readonly tipo: "REDE"; readonly host: string; readonly porta?: number | undefined };

export interface EscolhaDeImpressora {
  readonly impressora: LigacaoDaImpressora;
  /** Em milímetros, como vem escrito na caixa da bobina. */
  readonly larguraPapel: 58 | 80;
  readonly semAcentos: boolean;
}

export interface ImpressoraInstalada {
  readonly nome: string;
  /** O Windows a conhece e não a alcança: desligada, ou com o cabo solto. */
  readonly desconectada: boolean;
}

export interface ImpressoraNoAgente {
  readonly impressora:
    | LigacaoDaImpressora
    /** Apontada à mão no `config.json`: a tela mostra, e não oferece. */
    | { readonly tipo: "ARQUIVO"; readonly caminho: string };
  /** Ausente até alguém escolher: vale a largura configurada para a loja. */
  readonly larguraPapel?: 58 | 80 | undefined;
  readonly semAcentos: boolean;
  /** As do Windows deste computador que servem para cupom. */
  readonly instaladas: readonly ImpressoraInstalada[];
}

/** O que o botão de teste mede: o papel ou a gaveta. */
export type AlvoDoTeste = "PAPEL" | "GAVETA";
