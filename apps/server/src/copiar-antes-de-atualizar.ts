import { CopiarAntesDeAtualizar, textoDoErro } from "@erp/application";
import { fileURLToPath } from "node:url";

import { abrirInstalacao, migracoesDoPrograma } from "./atualizacao/instalacao.js";

/**
 * Chamado pelo instalador **antes** de trocar qualquer arquivo (ADR-0034), a
 * partir de uma pasta temporária: `node copiar-antes-de-atualizar.js <pasta
 * instalada> <pasta das cópias>`. Sair com código diferente de zero interrompe a atualização, e a
 * loja continua na versão em que estava.
 *
 * Só pode importar o que o `erp-pdv.nsi` extrai para lá. O Prisma não vai.
 */
const [, , raiz = "", copias] = process.argv;

try {
  const { banco, pasta } = await abrirInstalacao(raiz, copias);
  const resultado = await new CopiarAntesDeAtualizar(banco, pasta, {
    agora: () => new Date(),
  }).executar(
    await migracoesDoPrograma(
      fileURLToPath(new URL("prisma/migrations", import.meta.url)),
    ),
  );

  if (resultado.isErr()) throw new Error(textoDoErro(resultado.error));

  process.stdout.write(
    resultado.value === undefined
      ? "Esta versão não muda o banco: a cópia não é necessária.\n"
      : `Cópia feita e conferida: ${resultado.value.nome}\n`,
  );
} catch (causa) {
  process.stderr.write(`${causa instanceof Error ? causa.message : String(causa)}\n`);
  process.exitCode = 1;
}
