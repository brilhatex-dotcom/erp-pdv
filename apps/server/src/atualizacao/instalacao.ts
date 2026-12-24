import { FerramentaPostgres, PastaDeCopiasNoDisco } from "@erp/database/copias";
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { parseEnv } from "node:util";

/**
 * O banco e a pasta das cópias de uma instalação, seja de que versão ela for.
 *
 * Lê do `.env` só o que usa, e não pelo `carregarAmbiente`: antes de atualizar, o
 * arquivo ainda é o da versão antiga, e uma variável que ela não conhecia faria a
 * cópia falhar por um motivo que não tem nada com a cópia.
 */
export async function abrirInstalacao(
  raiz: string,
  copiasPadrao = "",
): Promise<{
  readonly banco: FerramentaPostgres;
  readonly pasta: PastaDeCopiasNoDisco;
}> {
  const env = parseEnv(await readFile(join(raiz, "servidor", ".env"), "utf8"));
  const urlBanco = env["DATABASE_URL"];
  // As primeiras versões ainda não gravavam onde as cópias ficam.
  const copias = env["PASTA_COPIAS"] || copiasPadrao;

  if (!urlBanco || !copias) {
    throw new Error("A configuração do servidor não diz onde estão o banco e as cópias.");
  }

  return {
    banco: new FerramentaPostgres({
      urlBanco,
      // As ferramentas da versão instalada: são as do banco que está no ar.
      pastaBinarios: env["PASTA_BINARIOS_POSTGRES"] || join(raiz, "postgres", "bin"),
      pastaDeTrabalho: join(copias, ".em-andamento"),
    }),
    pasta: new PastaDeCopiasNoDisco(copias),
  };
}

/** As migrações que um programa carrega: uma pasta para cada. */
export async function migracoesDoPrograma(pasta: string): Promise<readonly string[]> {
  return (await readdir(pasta, { withFileTypes: true }))
    .filter((entrada) => entrada.isDirectory())
    .map((entrada) => entrada.name)
    .sort();
}

/**
 * Tira do programa as migrações que o banco devolvido não tem.
 *
 * O instalador copia por cima e não apaga: as pastas da versão nova continuariam
 * ali, e o da versão anterior as aplicaria de novo no banco recém-devolvido.
 */
export async function retirarMigracoesAlem(
  pasta: string,
  ficam: readonly string[],
): Promise<void> {
  for (const migracao of await migracoesDoPrograma(pasta)) {
    if (!ficam.includes(migracao)) {
      await rm(join(pasta, migracao), { recursive: true, force: true });
    }
  }
}
