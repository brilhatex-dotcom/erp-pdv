import { readFileSync } from "node:fs";

import type { EscolhaDeImpressora, ImpressoraNoAgente } from "@erp/agente-contrato";
import { COLUNAS_58MM, COLUNAS_80MM } from "@erp/printing";
import { z } from "zod";

import { gravarInteiro } from "../armazenamento-local/gravarInteiro.js";
import { type ConfiguracaoImpressora, montarImpressora } from "./impressora.js";
import type { AuxiliarDoWindows } from "./impressoraWindows.js";
import { type AjustesDoPapel, ServicoImpressao } from "./servicoImpressao.js";

/**
 * A impressora deste caixa, trocada pela tela e sem reiniciar o serviço.
 *
 * ### Um arquivo só dela
 *
 * A escolha mora em `impressora.json`, ao lado do `config.json`, e não dentro
 * dele. Aquele guarda as chaves do caixa e é de quem instala: uma queda de
 * energia no meio da regravação deixaria a estação sem segredo, e o Agente não
 * subiria. Aqui o pior caso é voltar a imprimir pelo navegador.
 *
 * Pelo mesmo motivo o Agente da versão anterior, que não conhece este arquivo,
 * continua abrindo se a loja precisar voltar de versão (ADR-0034).
 */

/**
 * Nome de máquina ou IP. O endereço vem da tela e vira conexão: o que não tem
 * cara de endereço é recusado antes.
 */
const HOST = /^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$/;

export const esquemaEscolha = z.object({
  impressora: z.discriminatedUnion("tipo", [
    z.object({ tipo: z.literal("NENHUMA") }),
    z.object({ tipo: z.literal("WINDOWS"), nome: z.string().min(1).max(220) }),
    z.object({
      tipo: z.literal("REDE"),
      host: z.string().max(253).regex(HOST),
      porta: z.number().int().min(1).max(65_535).optional(),
    }),
  ]),
  larguraPapel: z.union([z.literal(58), z.literal(80)]),
  semAcentos: z.boolean(),
});

export interface OpcoesDaImpressora {
  readonly arquivo: string;
  /** O que estava no `config.json`, até alguém escolher pela tela. */
  readonly apontadaAMao: ConfiguracaoImpressora;
  readonly windows?: AuxiliarDoWindows | undefined;
  readonly registrar?: (mensagem: string) => void;
}

export class ImpressoraDaEstacao {
  readonly #opcoes: OpcoesDaImpressora;
  #escolha: EscolhaDeImpressora | undefined;
  #servico: ServicoImpressao;

  constructor(opcoes: OpcoesDaImpressora) {
    this.#opcoes = opcoes;
    this.#escolha = this.#ler();
    this.#servico =
      this.#escolha === undefined
        ? this.#montar(opcoes.apontadaAMao)
        : this.servicoPara(this.#escolha);
  }

  /** O serviço de agora: quem o guarda numa variável não vê a troca. */
  get servico(): ServicoImpressao {
    return this.#servico;
  }

  async situacao(): Promise<ImpressoraNoAgente> {
    return {
      impressora: this.#escolha?.impressora ?? this.#opcoes.apontadaAMao,
      larguraPapel: this.#escolha?.larguraPapel,
      semAcentos: this.#escolha?.semAcentos ?? false,
      instaladas: (await this.#opcoes.windows?.listar()) ?? [],
    };
  }

  /** Grava primeiro: a escolha que não sobrevive ao desligar não foi guardada. */
  escolher(escolha: EscolhaDeImpressora): void {
    gravarInteiro(this.#opcoes.arquivo, `${JSON.stringify(escolha, null, 2)}\n`);
    this.#escolha = escolha;
    this.#servico = this.servicoPara(escolha);
  }

  /** Para testar uma escolha antes de guardá-la. */
  servicoPara(escolha: EscolhaDeImpressora): ServicoImpressao {
    return this.#montar(escolha.impressora, {
      colunas: escolha.larguraPapel === 58 ? COLUNAS_58MM : COLUNAS_80MM,
      semAcentos: escolha.semAcentos,
    });
  }

  #montar(config: ConfiguracaoImpressora, ajustes?: AjustesDoPapel): ServicoImpressao {
    return new ServicoImpressao(
      montarImpressora(config, this.#opcoes.windows),
      this.#opcoes.registrar,
      ajustes,
    );
  }

  #ler(): EscolhaDeImpressora | undefined {
    let texto: string;

    try {
      texto = readFileSync(this.#opcoes.arquivo, "utf8");
    } catch {
      // Ninguém escolheu ainda.
      return undefined;
    }

    try {
      return esquemaEscolha.parse(JSON.parse(texto));
    } catch {
      this.#opcoes.registrar?.(
        "A escolha da impressora está ilegível. Escolha de novo na tela do caixa.",
      );
      return undefined;
    }
  }
}
