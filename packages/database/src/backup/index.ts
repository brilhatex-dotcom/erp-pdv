/**
 * Só a cópia de segurança, sem o Prisma junto.
 *
 * O instalador a usa **antes** de copiar a versão nova para o lugar, a partir de
 * uma pasta temporária: carregar o pacote inteiro levaria junto o motor do Prisma,
 * dezenas de megabytes que a cópia não usa (ADR-0034).
 */
export { FerramentaPostgres } from "./FerramentaPostgres.js";
export { PastaDeCopiasNoDisco } from "./PastaDeCopiasNoDisco.js";
