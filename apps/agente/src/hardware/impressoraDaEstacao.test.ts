import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { EscolhaDeImpressora } from "@erp/agente-contrato";
import { comoTexto } from "@erp/printing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ImpressoraVirtual } from "../ferramentas/impressoraVirtual.js";
import { ImpressoraDaEstacao, type OpcoesDaImpressora } from "./impressoraDaEstacao.js";
import type { AuxiliarDoWindows } from "./impressoraWindows.js";

const USB: EscolhaDeImpressora = {
  impressora: { tipo: "WINDOWS", nome: "TERMICA DO BALCÃO" },
  larguraPapel: 58,
  semAcentos: true,
};

let arquivo: string;

beforeEach(() => {
  arquivo = join(mkdtempSync(join(tmpdir(), "erp-impressora-")), "impressora.json");
});

function windowsFalso() {
  const recebidos: { nome: string; bytes: Uint8Array }[] = [];
  const windows: AuxiliarDoWindows = {
    listar: () => Promise.resolve([{ nome: "TERMICA DO BALCÃO", desconectada: false }]),
    imprimir(nome, bytes) {
      recebidos.push({ nome, bytes });
      return Promise.resolve({ tipo: "IMPRESSO" });
    },
  };

  return { windows, recebidos };
}

const montar = (opcoes: Partial<OpcoesDaImpressora> = {}): ImpressoraDaEstacao =>
  new ImpressoraDaEstacao({ arquivo, apontadaAMao: { tipo: "NENHUMA" }, ...opcoes });

describe("antes de alguém escolher", () => {
  it("🔑 vale a apontada à mão no config.json", async () => {
    const estacao = montar({
      apontadaAMao: { tipo: "ARQUIVO", caminho: "\\\\localhost\\TERMICA" },
    });

    expect(await estacao.situacao()).toEqual({
      impressora: { tipo: "ARQUIVO", caminho: "\\\\localhost\\TERMICA" },
      larguraPapel: undefined,
      semAcentos: false,
      instaladas: [],
    });
  });

  it("sem nenhuma, o comprovante sai pelo navegador", async () => {
    expect(await montar().servico.abrirGaveta()).toEqual({ tipo: "SEM_IMPRESSORA" });
  });
});

describe("a escolha feita na tela", () => {
  it("🔑 vale no cupom seguinte, sem reiniciar, e sobrevive ao desligar", async () => {
    const { windows, recebidos } = windowsFalso();
    const estacao = montar({ windows });

    estacao.escolher(USB);
    await estacao.servico.imprimirTeste(new Date());
    const depoisDeReiniciar = montar({ windows });
    await depoisDeReiniciar.servico.imprimirTeste(new Date());

    expect(recebidos.map(({ nome }) => nome)).toEqual([
      "TERMICA DO BALCÃO",
      "TERMICA DO BALCÃO",
    ]);
    // A largura e o "sem acentos" são desta impressora.
    const texto = comoTexto(recebidos[1]!.bytes);
    expect(texto).toContain(`\n${"=".repeat(32)}\n`);
    expect(texto).toContain("acao, pao, cafe");
    expect(await depoisDeReiniciar.situacao()).toMatchObject({
      ...USB,
      instaladas: [{ nome: "TERMICA DO BALCÃO", desconectada: false }],
    });
  });

  it("testar não guarda", async () => {
    const { windows, recebidos } = windowsFalso();
    const estacao = montar({ windows });

    await estacao.servicoPara(USB).testarGaveta();

    expect(recebidos).toHaveLength(1);
    expect(existsSync(arquivo)).toBe(false);
    expect((await estacao.situacao()).impressora).toEqual({ tipo: "NENHUMA" });
  });

  it("🔑 arquivo estragado não derruba o Agente: volta ao config.json e avisa", async () => {
    writeFileSync(arquivo, '{"impressora":');
    const registrar = vi.fn();

    const estacao = montar({ registrar });

    expect((await estacao.situacao()).impressora).toEqual({ tipo: "NENHUMA" });
    expect(registrar).toHaveBeenCalledWith(expect.stringContaining("Escolha de novo"));

    estacao.escolher(USB);
    expect(JSON.parse(readFileSync(arquivo, "utf8"))).toEqual(USB);
  });
});

describe("numa impressora de rede", () => {
  const virtual = new ImpressoraVirtual({ porta: 0 });

  afterEach(() => virtual.desligar());

  it("🔑 o cupom da loja de 80 mm sai na largura do rolo deste caixa", async () => {
    const porta = await virtual.ligar();
    const estacao = montar();
    estacao.escolher({
      impressora: { tipo: "REDE", host: "127.0.0.1", porta },
      larguraPapel: 58,
      semAcentos: false,
    });

    await estacao.servico.imprimirCupom({
      cupom: {
        loja: { nome: "Padaria São João" },
        numero: 1,
        emitidoEm: new Date(),
        operador: "Maria",
        itens: [],
        subtotal: "990",
        descontoTotal: "0",
        total: "990",
        pagamentos: [],
        troco: "0",
        semValorFiscal: true,
      },
      houveDinheiro: true,
      colunas: 48,
    });

    await vi.waitFor(() => {
      expect(virtual.ultimo?.texto).toContain("Padaria São João");
    });
    expect(virtual.ultimo?.texto).toContain(`\n${"-".repeat(32)}\n`);
    expect(virtual.ultimo?.abriuGaveta).toBe(true);
  });
});
