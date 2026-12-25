import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { auxiliarDoWindows, impressoraDoWindows } from "./impressoraWindows.js";

/**
 * O programa de verdade é provado no Windows, ao gerar o instalador
 * (`apps/instalador/provas/impressora.ps1`). Aqui se prova a conversa com ele:
 * o que o Agente manda, e o que entende de volta.
 */

const CUPOM = Uint8Array.from([0x1b, 0x40, 0x84, 0x00, 0xff]);

function programaQue(corpo: string): { programa: string; pasta: string } {
  const pasta = mkdtempSync(join(tmpdir(), "erp-auxiliar-"));
  const programa = join(pasta, "programa");
  writeFileSync(programa, `#!/bin/sh\ncd "${pasta}"\n${corpo}\n`);
  chmodSync(programa, 0o755);

  return { programa, pasta };
}

describe("a lista do Windows", () => {
  it("🔑 traz o nome com acento e diz qual está desconectada", async () => {
    const { programa } = programaQue(
      `printf 'C\\tTÉRMICA DO BALCÃO\\r\\nD\\tEPSON TM-T20\\n'`,
    );

    expect(await auxiliarDoWindows({ programa })?.listar()).toEqual([
      { nome: "TÉRMICA DO BALCÃO", desconectada: false },
      { nome: "EPSON TM-T20", desconectada: true },
    ]);
  });

  it("falhou: lista vazia, e o motivo no log", async () => {
    const { programa } = programaQue(`echo "o spooler está parado" >&2; exit 1`);
    const registrar = vi.fn();

    expect(await auxiliarDoWindows({ programa, registrar })?.listar()).toEqual([]);
    expect(registrar).toHaveBeenCalledWith(
      expect.stringContaining("o spooler está parado"),
    );
  });

  it("onde não há o programa, não há auxiliar", () => {
    expect(auxiliarDoWindows()).toBeUndefined();
  });
});

describe("imprimir", () => {
  it("🔑 os bytes chegam iguais, e o nome não vira comando", async () => {
    const { programa, pasta } = programaQue(`printf '%s' "$2" > nome; cat > cupom`);
    const nome = 'TERMICA & echo "oi" $(whoami)';

    const resultado = await auxiliarDoWindows({ programa })?.imprimir(nome, CUPOM);

    expect(resultado).toEqual({ tipo: "IMPRESSO" });
    expect(readFileSync(join(pasta, "nome"), "utf8")).toBe(nome);
    expect(new Uint8Array(readFileSync(join(pasta, "cupom")))).toEqual(CUPOM);
  });

  it("🔑 a recusa vira falha com o motivo, nunca exceção", async () => {
    // Fecha a entrada sem ler: o cupom grande não pode derrubar o Agente.
    const { programa } = programaQue(`exec <&-; echo "cabo solto" >&2; exit 1`);

    const resultado = await auxiliarDoWindows({ programa })?.imprimir(
      "TERMICA",
      new Uint8Array(1_000_000),
    );

    expect(resultado).toEqual({
      tipo: "FALHOU",
      motivo: "Impressora TERMICA: cabo solto",
    });
  });

  it("🔑 o Windows que não responde não prende o caixa", async () => {
    const { programa } = programaQue(`exec sleep 30`);

    const resultado = await auxiliarDoWindows({ programa, tempoLimiteMs: 100 })?.imprimir(
      "TERMICA",
      CUPOM,
    );

    expect(resultado).toMatchObject({
      tipo: "FALHOU",
      motivo: expect.stringContaining("não respondeu a tempo") as string,
    });
  });

  it("programa que não executa é falha", async () => {
    const { programa } = programaQue("");
    chmodSync(programa, 0o644);

    const resultado = await auxiliarDoWindows({ programa })?.imprimir("TERMICA", CUPOM);

    expect(resultado?.tipo).toBe("FALHOU");
  });

  it("instalação sem o programa diz o que falta", async () => {
    expect(await impressoraDoWindows("TERMICA", undefined).imprimir(CUPOM)).toEqual({
      tipo: "FALHOU",
      motivo: "Impressora TERMICA: falta o erp-impressora.exe.",
    });
  });
});
