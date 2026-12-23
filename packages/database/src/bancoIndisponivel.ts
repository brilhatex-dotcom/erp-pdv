/**
 * O banco não respondeu — diferente de ter respondido um erro.
 *
 * A distinção decide o que o caixa faz: banco fora do ar é queda, e a venda
 * segue pela fila da estação; erro de dado não melhora mudando de caminho. Com
 * as duas no mesmo saco, um PostgreSQL parado com o servidor de pé travaria o
 * balcão — e as vendas da fila seriam dadas por recusadas.
 */
export const BANCO_INDISPONIVEL = "BANCO_INDISPONIVEL";

/**
 * Códigos do Prisma para "não consegui falar com o banco": não alcançado
 * (P1001, P1002), tempo esgotado (P1008), conexão encerrada (P1017), fila de
 * conexões cheia (P2024) e transação que não abriu ou expirou (P2028).
 */
const CODIGOS = new Set(["P1001", "P1002", "P1008", "P1017", "P2024", "P2028"]);

export function bancoIndisponivel(causa: unknown): boolean {
  if (typeof causa !== "object" || causa === null) return false;

  const { name, code } = causa as { readonly name?: unknown; readonly code?: unknown };

  return (
    name === "PrismaClientInitializationError" ||
    (typeof code === "string" && CODIGOS.has(code))
  );
}
