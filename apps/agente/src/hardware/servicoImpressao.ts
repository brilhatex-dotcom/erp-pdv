import {
  type AjustesDoCupom,
  COLUNAS_80MM,
  Cupom,
  type DadosCupom,
  montarCupomDeTeste,
  montarCupomVenda,
} from "@erp/printing";

import type { Impressora, ResultadoImpressao } from "./contrato.js";

/**
 * Impressão de cupom, com o caminho degradado que o balcão exige.
 *
 * **Este módulo existe para garantir uma coisa: a venda nunca espera pela
 * impressora.** É o princípio 1 do projeto, e é onde ele deixa de ser texto e
 * vira código.
 *
 * A ordem importa. O cupom é impresso **depois** de a venda estar gravada no
 * servidor, nunca antes. Imprimir primeiro e gravar depois produz o pior
 * defeito possível deste tipo de sistema: o cliente sai da loja com um cupom de
 * uma venda que o caixa não registrou.
 *
 * Falha de impressão vira **aviso**, não erro: a venda aconteceu, o dinheiro
 * entrou, e o operador precisa saber que o papel acabou — não que "a operação
 * falhou", que é falso e o faria refazer a venda.
 */

const SEM_RESPOSTA =
  "A impressora não respondeu. Confira se ela está ligada, com papel e com o cabo firme.";

export type Aviso =
  | { readonly tipo: "IMPRESSO" }
  | { readonly tipo: "SEM_IMPRESSORA" }
  | { readonly tipo: "NAO_IMPRESSO"; readonly mensagem: string };

export interface DadosImpressaoCupom {
  readonly cupom: DadosCupom;
  readonly colunas?: number | undefined;
  /** Houve pagamento em espécie — só então a gaveta abre. */
  readonly houveDinheiro: boolean;
}

/** O que é desta impressora, e não da loja. */
export interface AjustesDoPapel extends AjustesDoCupom {
  readonly colunas?: number | undefined;
}

export class ServicoImpressao {
  constructor(
    private readonly impressora: Impressora,
    private readonly registrar: (mensagem: string) => void = () => undefined,
    private readonly ajustes: AjustesDoPapel = {},
  ) {}

  async imprimirCupom(dados: DadosImpressaoCupom): Promise<Aviso> {
    // A largura escolhida neste caixa vence a da loja: o rolo é desta impressora.
    const colunas = this.ajustes.colunas ?? dados.colunas;
    const bytes = montarCupomVenda(dados.cupom, {
      ...(colunas === undefined ? {} : { colunas }),
      semAcentos: this.ajustes.semAcentos,
      abrirGaveta: dados.houveDinheiro,
    });

    return this.#entregar(
      bytes,
      "Cupom não impresso. A venda foi registrada normalmente.",
    );
  }

  /**
   * Abre a gaveta fora de uma venda.
   *
   * Sangria, suprimento e troca de operador precisam disto. O comando vai
   * sozinho no fluxo, sem texto: a impressora executa o pulso e não consome
   * papel.
   */
  async abrirGaveta(): Promise<Aviso> {
    return this.#entregar(
      new Cupom().abrirGaveta().bytes(),
      "Gaveta não abriu. A venda foi registrada normalmente.",
    );
  }

  /** O papel de teste. Não há venda em jogo, e a mensagem diz o que conferir. */
  async imprimirTeste(quando: Date): Promise<Aviso> {
    return this.#entregar(
      montarCupomDeTeste({
        colunas: this.ajustes.colunas ?? COLUNAS_80MM,
        semAcentos: this.ajustes.semAcentos,
        quando,
      }),
      SEM_RESPOSTA,
    );
  }

  async testarGaveta(): Promise<Aviso> {
    return this.#entregar(new Cupom().abrirGaveta().bytes(), SEM_RESPOSTA);
  }

  async #entregar(bytes: Uint8Array, mensagem: string): Promise<Aviso> {
    let resultado: ResultadoImpressao;

    try {
      resultado = await this.impressora.imprimir(bytes);
    } catch (causa) {
      // Rede de segurança: um transporte que lance em vez de devolver `FALHOU`
      // é defeito de programação, mas não pode derrubar o caixa por isso.
      resultado = {
        tipo: "FALHOU",
        motivo: causa instanceof Error ? causa.message : String(causa),
      };
    }

    if (resultado.tipo !== "FALHOU") return resultado;

    // O detalhe técnico vai para o log — é o que permite diagnosticar sem ir à
    // loja. Para o operador vai a frase que ele consegue agir sobre.
    this.registrar(`${mensagem} ${resultado.motivo}`);

    return { tipo: "NAO_IMPRESSO", mensagem };
  }
}
