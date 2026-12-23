import { fileURLToPath } from "node:url";

import {
  type Ambiente,
  carregarAmbiente,
  carregarArquivoDeAmbiente,
} from "./ambiente.js";
import { montarContainer } from "./composicao/container.js";
import { redefinirSenha } from "./terminal/redefinirSenha.js";
import { TerminalDoConsole } from "./terminal/Terminal.js";

/**
 * Entrada do atalho "Redefinir senha do administrador" (ADR-0031).
 *
 * Como o `index.ts`, só monta e chama: o que tem decisão mora em `terminal/`.
 */
async function principal(terminal: TerminalDoConsole): Promise<boolean> {
  let ambiente: Ambiente;

  try {
    carregarArquivoDeAmbiente(fileURLToPath(new URL(".env", import.meta.url)));
    ambiente = carregarAmbiente();
  } catch {
    // O motivo comum é a falta de permissão: só administrador do Windows lê o
    // arquivo com a senha do banco.
    terminal.escrever(
      "Não foi possível ler a configuração do sistema.\n\n" +
        "Abra pelo menu Iniciar, em ERP PDV, e responda Sim quando o Windows pedir permissão.",
    );
    return false;
  }

  const container = montarContainer(ambiente);

  try {
    return await redefinirSenha(terminal, container.redefinirSenhaDoAdministrador);
  } catch {
    terminal.escrever(
      "\nO banco de dados não respondeu, e a senha não foi trocada.\n\n" +
        'Abra os Serviços do Windows, inicie "ERPPDVBanco" e tente de novo.',
    );
    return false;
  } finally {
    await container.encerrar();
  }
}

const terminal = new TerminalDoConsole(process.stdin, process.stdout);
const trocou = await principal(terminal);

// A janela fecha junto com o processo, e levaria a mensagem embora.
await terminal.perguntar("\nAperte Enter para fechar.");
process.exit(trocou ? 0 : 1);
