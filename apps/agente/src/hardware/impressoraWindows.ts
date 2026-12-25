import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { ImpressoraInstalada } from "@erp/agente-contrato";

import type { Impressora, ResultadoImpressao } from "./contrato.js";

/**
 * A impressora instalada no Windows deste computador — o cabo USB.
 *
 * ### Por que um programa à parte
 *
 * O Node não fala com a fila de impressão do Windows, e as bibliotecas que falam
 * compilam na máquina de quem instala. O `erp-impressora.exe` faz só isso: lista
 * as impressoras e entrega bytes crus a uma delas (`windows/Impressora.cs`,
 * ADR-0037). Fora do Windows ele não existe, e a lista vem vazia.
 */

const PROGRAMA = fileURLToPath(new URL("../erp-impressora.exe", import.meta.url));
/** Menor que os seis segundos que a tela espera pela impressão. */
const TEMPO_LIMITE_MS = 5000;

export interface AuxiliarDoWindows {
  /** Nunca rejeita: sem resposta, a lista vem vazia e o motivo vai para o log. */
  listar(): Promise<readonly ImpressoraInstalada[]>;
  imprimir(nome: string, bytes: Uint8Array): Promise<ResultadoImpressao>;
}

export interface OpcoesDoAuxiliar {
  readonly programa?: string;
  readonly tempoLimiteMs?: number;
  readonly registrar?: (mensagem: string) => void;
}

/** `undefined` onde o programa não foi instalado: Linux, ou um Agente sem ele. */
export function auxiliarDoWindows(
  opcoes: OpcoesDoAuxiliar = {},
): AuxiliarDoWindows | undefined {
  const programa = opcoes.programa ?? PROGRAMA;
  if (!existsSync(programa)) return undefined;

  const limite = opcoes.tempoLimiteMs ?? TEMPO_LIMITE_MS;

  return {
    async listar() {
      const { codigo, saida, erro } = await executar(programa, ["listar"], limite);

      if (codigo !== 0) {
        opcoes.registrar?.(`As impressoras do Windows não foram listadas: ${erro}`);
        return [];
      }

      return saida.split(/\r?\n/).flatMap(lerLinha);
    },

    async imprimir(nome, bytes) {
      const { codigo, erro } = await executar(
        programa,
        ["imprimir", nome],
        limite,
        bytes,
      );

      return codigo === 0
        ? { tipo: "IMPRESSO" }
        : { tipo: "FALHOU", motivo: `Impressora ${nome}: ${erro}` };
    },
  };
}

export function impressoraDoWindows(
  nome: string,
  auxiliar: AuxiliarDoWindows | undefined,
): Impressora {
  return {
    imprimir(bytes) {
      return auxiliar === undefined
        ? Promise.resolve({
            tipo: "FALHOU",
            motivo: `Impressora ${nome}: falta o erp-impressora.exe.`,
          })
        : auxiliar.imprimir(nome, bytes);
    },
  };
}

/** `C<tab>nome` para a conectada, `D<tab>nome` para a que não responde. */
function lerLinha(linha: string): readonly ImpressoraInstalada[] {
  const [situacao, nome] = linha.split("\t");

  return nome === undefined || nome === ""
    ? []
    : [{ nome, desconectada: situacao === "D" }];
}

interface Resposta {
  readonly codigo: number;
  readonly saida: string;
  readonly erro: string;
}

/**
 * Roda o programa sem passar por um interpretador de comandos: o nome da
 * impressora vem da tela, e num `cmd` ele poderia virar outro comando.
 */
function executar(
  programa: string,
  argumentos: readonly string[],
  limiteMs: number,
  entrada?: Uint8Array,
): Promise<Resposta> {
  return new Promise((resolver) => {
    const processo = spawn(programa, argumentos, {
      windowsHide: true,
      timeout: limiteMs,
      killSignal: "SIGKILL",
    });
    const saida: Buffer[] = [];
    const erro: Buffer[] = [];

    processo.stdout.on("data", (parte: Buffer) => saida.push(parte));
    processo.stderr.on("data", (parte: Buffer) => erro.push(parte));
    // O programa que desiste antes de ler o cupom fecha a entrada no meio da
    // escrita. O motivo está no que ele escreveu; este erro não diz nada.
    processo.stdin.on("error", () => undefined);

    processo.on("error", (causa) => {
      resolver({ codigo: -1, saida: "", erro: causa.message });
    });

    processo.on("close", (codigo) => {
      const motivo = Buffer.concat(erro).toString("utf8").trim();

      resolver({
        // Sem código, foi morto por passar do tempo.
        codigo: codigo ?? -1,
        saida: Buffer.concat(saida).toString("utf8"),
        erro: motivo === "" ? "o Windows não respondeu a tempo" : motivo,
      });
    });

    processo.stdin.end(entrada);
  });
}
