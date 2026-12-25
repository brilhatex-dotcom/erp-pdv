import { VoltarVersao } from "@erp/application";
import { fileURLToPath } from "node:url";

import { abrirInstalacao, retirarMigracoesAlem } from "./atualizacao/instalacao.js";
import { TerminalDoConsole } from "./terminal/Terminal.js";
import { voltarVersao } from "./terminal/voltarVersao.js";

/**
 * A volta à versão anterior, para o suporte (ADR-0034 e `docs/operacao/BACKUP.md`).
 *
 * Sem atalho no menu, de propósito: tira do banco tudo o que a loja fez depois de
 * atualizar, e só termina com o instalador da versão anterior.
 */
const terminal = new TerminalDoConsole(process.stdin, process.stdout);

try {
  const { banco, pasta } = await abrirInstalacao(
    fileURLToPath(new URL("..", import.meta.url)),
  );
  const migracoes = await voltarVersao(
    terminal,
    new VoltarVersao(banco, pasta, { agora: () => new Date() }),
  );

  if (migracoes !== undefined) {
    await retirarMigracoesAlem(
      fileURLToPath(new URL("prisma/migrations", import.meta.url)),
      migracoes,
    );
  }
  process.exitCode = migracoes === undefined ? 1 : 0;
} catch (causa) {
  terminal.escrever(
    "\nA volta não terminou. Abra o PowerShell como administrador e confira se o serviço do banco está ligado.\n" +
      `Detalhe para o suporte: ${causa instanceof Error ? causa.message : String(causa)}`,
  );
  process.exitCode = 1;
}

process.exit();
