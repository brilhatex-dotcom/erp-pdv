import { apenasDigitos } from "@erp/utils";

import { ErroValidacao } from "../shared/DomainError.js";
import { err, ok, type Result } from "../shared/Result.js";
import type { ValueObject } from "../shared/ValueObject.js";

/**
 * NCM e CEST: os dois códigos que identificam a mercadoria para o Fisco.
 *
 * Confere-se só o **formato**. As tabelas oficiais têm milhares de linhas e
 * mudam várias vezes por ano: guardá-las aqui faria o sistema recusar um código
 * novo até a próxima atualização da loja. Quem confere a existência é a
 * autorização da nota.
 */

export class NCM implements ValueObject<NCM> {
  private constructor(readonly valor: string) {}

  static criar(bruto: string): Result<NCM, ErroValidacao> {
    const digitos = apenasDigitos(bruto);

    // Capítulo 00 não existe; "00000000" é o que se digita para passar pela
    // tela, e a nota voltaria recusada com o cliente esperando.
    if (digitos.length !== 8 || digitos.startsWith("00")) {
      return err(
        new ErroValidacao(
          "NCM_INVALIDO",
          "O NCM tem 8 números. Ele vem na nota do fornecedor.",
          { quantidadeInformada: digitos.length },
        ),
      );
    }

    return ok(new NCM(digitos));
  }

  /** `22021000` → `2202.10.00`, como o contador escreve. */
  formatar(): string {
    return `${this.valor.slice(0, 4)}.${this.valor.slice(4, 6)}.${this.valor.slice(6)}`;
  }

  equals(outro: NCM): boolean {
    return this.valor === outro.valor;
  }
}

export class CEST implements ValueObject<CEST> {
  private constructor(readonly valor: string) {}

  static criar(bruto: string): Result<CEST, ErroValidacao> {
    const digitos = apenasDigitos(bruto);

    if (digitos.length !== 7 || digitos.startsWith("00")) {
      return err(
        new ErroValidacao(
          "CEST_INVALIDO",
          "O CEST tem 7 números. Ele vem na nota do fornecedor.",
          { quantidadeInformada: digitos.length },
        ),
      );
    }

    return ok(new CEST(digitos));
  }

  /** `0301100` → `03.011.00`. */
  formatar(): string {
    return `${this.valor.slice(0, 2)}.${this.valor.slice(2, 5)}.${this.valor.slice(5)}`;
  }

  equals(outro: CEST): boolean {
    return this.valor === outro.valor;
  }
}

/** Origem da mercadoria — o campo `orig` da nota. */
export const ORIGENS_MERCADORIA = {
  "0": "Nacional",
  "1": "Estrangeira, importada pela própria loja",
  "2": "Estrangeira, comprada no Brasil",
  "3": "Nacional, com 40% a 70% de conteúdo importado",
  "4": "Nacional, feita conforme processo produtivo básico",
  "5": "Nacional, com até 40% de conteúdo importado",
  "6": "Estrangeira sem similar nacional, importada pela própria loja",
  "7": "Estrangeira sem similar nacional, comprada no Brasil",
  "8": "Nacional, com mais de 70% de conteúdo importado",
} as const;

export type OrigemMercadoria = keyof typeof ORIGENS_MERCADORIA;

/** Quase tudo que uma loja de bairro vende. */
export const ORIGEM_PADRAO: OrigemMercadoria = "0";

export function ehOrigemMercadoria(valor: string): valor is OrigemMercadoria {
  return Object.hasOwn(ORIGENS_MERCADORIA, valor);
}
