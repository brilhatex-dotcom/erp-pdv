import {
  type CopiaGuardada,
  formatarTamanho,
  textoDoErro,
  type VoltarVersao,
} from "@erp/application";

import type { Terminal } from "./Terminal.js";

/** A palavra digitada: o que foi vendido depois de atualizar sai do banco. */
const CONFIRMACAO = "VOLTAR";

/**
 * A conversa da volta à versão anterior, com o técnico (ADR-0034).
 *
 * @returns as migrações do banco devolvido, ou `undefined` se nada foi trocado.
 */
export async function voltarVersao(
  terminal: Terminal,
  acao: Pick<VoltarVersao, "copias" | "executar">,
): Promise<readonly string[] | undefined> {
  terminal.escrever("ERP PDV — Voltar para a versão anterior\n");

  const copias = await acao.copias();
  if (copias.length === 0) {
    terminal.escrever("Não há cópia feita antes de uma atualização. Nada foi alterado.");
    return undefined;
  }

  const escolhida = await escolher(terminal, copias);
  if (escolhida === undefined) {
    desistiu(terminal);
    return undefined;
  }

  terminal.escrever(
    `\nO banco volta a ser o de ${quando(escolhida)}. O que foi vendido e cadastrado depois sai dele, e fica guardado numa cópia "Antes de restaurar".`,
  );
  const palavra = await terminal.perguntar(
    `Digite ${CONFIRMACAO} e aperte Enter para continuar: `,
  );
  if (palavra?.trim().toUpperCase() !== CONFIRMACAO) {
    desistiu(terminal);
    return undefined;
  }

  const resultado = await acao.executar(escolhida.nome);
  if (resultado.isErr()) {
    terminal.escrever(`\nNada foi trocado. ${textoDoErro(resultado.error)}`);
    return undefined;
  }

  terminal.escrever(
    "\nPronto: o banco voltou.\n\n" +
      "FALTA UM PASSO: execute agora o instalador da versão ANTERIOR. O programa instalado ainda é o novo, e não abre este banco.",
  );
  return resultado.value;
}

async function escolher(
  terminal: Terminal,
  copias: readonly CopiaGuardada[],
): Promise<CopiaGuardada | undefined> {
  terminal.escrever("Cópias feitas antes de atualizar:");
  copias.forEach((copia, posicao) => {
    terminal.escrever(
      `  ${String(posicao + 1)} — ${quando(copia)}, ${formatarTamanho(copia.tamanhoBytes)}`,
    );
  });
  terminal.escrever("");

  for (;;) {
    const resposta = await terminal.perguntar(
      "Digite o número da cópia e aperte Enter: ",
    );
    if (resposta === undefined) return undefined;

    const escolhida = /^\d+$/.test(resposta.trim())
      ? copias[Number(resposta) - 1]
      : undefined;
    if (escolhida !== undefined) return escolhida;

    terminal.escrever("Esse número não está na lista acima.\n");
  }
}

function quando(copia: CopiaGuardada): string {
  return copia.criadaEm.toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

function desistiu(terminal: Terminal): void {
  terminal.escrever("\nNada foi alterado.");
}
