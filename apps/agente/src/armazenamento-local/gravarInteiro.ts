import { closeSync, fsyncSync, openSync, renameSync, writeSync } from "node:fs";

/**
 * Grava ao lado e troca de uma vez.
 *
 * Escrever por cima deixaria o arquivo pela metade se a energia caísse no meio —
 * e a estação voltaria sem ele justamente no dia em que a luz está falhando.
 */
export function gravarInteiro(caminho: string, conteudo: string): void {
  const provisorio = `${caminho}.novo`;
  const descritor = openSync(provisorio, "w");

  try {
    writeSync(descritor, conteudo, null, "utf8");
    fsyncSync(descritor);
  } finally {
    closeSync(descritor);
  }

  renameSync(provisorio, caminho);
}
