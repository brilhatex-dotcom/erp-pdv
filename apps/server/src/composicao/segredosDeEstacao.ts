import type { SegredosDeEstacao } from "@erp/application";
import { createHash, randomBytes, randomInt } from "node:crypto";

/**
 * Sem 0/O, 1/I/L: o código é lido numa tela e digitado noutra, às vezes ditado
 * de um lado ao outro da loja.
 */
const ALFABETO = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const LETRAS = 8;

/**
 * Os segredos que ligam um computador de caixa (ADR-0036).
 *
 * SHA-256, e não Argon2id: a chave tem 256 bits sorteados, e não há o que
 * adivinhar. É conferida a cada pedido do Agente, e o custo do Argon2id —
 * que protege senha escolhida por gente — sairia da máquina que atende o caixa.
 */
export const segredosDeEstacao: SegredosDeEstacao = {
  novoCodigo: () => {
    const letras = Array.from({ length: LETRAS }, () =>
      ALFABETO.charAt(randomInt(ALFABETO.length)),
    ).join("");

    return `${letras.slice(0, LETRAS / 2)}-${letras.slice(LETRAS / 2)}`;
  },
  novaCredencial: () => randomBytes(32).toString("base64url"),
  resumo: (segredo) => createHash("sha256").update(segredo).digest("hex"),
};
