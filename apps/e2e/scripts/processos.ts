import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { URL_BANCO } from "./bancos.js";

/**
 * Um servidor e um Agente que o teste derruba e levanta.
 *
 * O servidor do `playwright.config.ts` é um só para todos os testes e não pode
 * cair no meio deles. Este é outro processo, noutra porta, com o mesmo banco.
 *
 * `SIGKILL` de propósito: é queda de energia e processo travado que derrubam o
 * servidor de uma loja, e nenhum dos dois pede licença.
 */

const PORTA = 3998;
const SEGREDO = "segredo-da-tela-com-o-agente-no-teste";
const CREDENCIAL = "credencial-do-agente-no-teste-com-mais-de-32";

/** Fixa no produto: a tela procura o Agente sempre aqui (`agente-contrato`). */
const ENDERECO_DO_AGENTE = "http://127.0.0.1:9787";

export const ENDERECO_DA_LOJA = `http://127.0.0.1:${String(PORTA)}`;

export class Processo {
  #filho: ChildProcess | undefined;

  constructor(
    private readonly pasta: string,
    private readonly ambiente: Record<string, string>,
    private readonly saude: () => Promise<Response>,
  ) {}

  async ligar(): Promise<void> {
    const filho = spawn(process.execPath, ["dist/index.js"], {
      cwd: fileURLToPath(new URL(`../../${this.pasta}`, import.meta.url)),
      env: { ...process.env, ...this.ambiente },
      stdio: ["ignore", "ignore", "inherit"],
    });
    this.#filho = filho;

    const limite = Date.now() + 30_000;

    while (Date.now() < limite) {
      // Sem isto, um processo que morreu na partida pareceria "ainda subindo" —
      // ou, pior, outro programa na mesma porta responderia por ele.
      if (filho.exitCode !== null) break;
      if (
        await this.saude().then(
          (resposta) => resposta.ok,
          () => false,
        )
      )
        return;
      await new Promise((pronto) => setTimeout(pronto, 200));
    }

    throw new Error(`O processo de ${this.pasta} não respondeu.`);
  }

  async derrubar(): Promise<void> {
    const filho = this.#filho;
    if (filho === undefined || filho.exitCode !== null || filho.signalCode !== null)
      return;

    const morreu = new Promise((pronto) => filho.once("exit", pronto));
    filho.kill("SIGKILL");
    await morreu;
  }
}

function montarServidor(): Processo {
  return new Processo(
    "server",
    {
      NODE_ENV: "test",
      PORTA: String(PORTA),
      ENDERECO: "127.0.0.1",
      DATABASE_URL: URL_BANCO,
      SEGREDO_TOKEN: "segredo-do-teste-no-navegador-com-mais-de-32",
      SEGREDO_AGENTE: SEGREDO,
      CREDENCIAL_AGENTE: CREDENCIAL,
      PASTA_PDV: fileURLToPath(new URL("../../pdv/dist", import.meta.url)),
      PASTA_RETAGUARDA: "",
      LIMITE_LOGIN_MINUTO: "100",
    },
    () => fetch(`${ENDERECO_DA_LOJA}/saude`),
  );
}

const perguntarAoAgente = (): Promise<Response> =>
  fetch(`${ENDERECO_DO_AGENTE}/estado`, { headers: { "x-erp-agente": SEGREDO } });

const estadoDoAgente = async (): Promise<Record<string, unknown>> =>
  (await (await perguntarAoAgente()).json()) as Record<string, unknown>;

function montarAgente(config: string): Processo {
  return new Processo("agente", { ERP_AGENTE_CONFIG: config }, perguntarAoAgente);
}

export interface LojaComAgente {
  readonly servidor: Processo;
  readonly agente: Processo;
  /** O que o Agente responde em `/estado`. */
  readonly estadoDoAgente: () => Promise<Record<string, unknown>>;
  readonly apagarPasta: () => void;
}

export function montarLojaComAgente(): LojaComAgente {
  const pasta = mkdtempSync(join(tmpdir(), "erp-agente-"));
  const config = join(pasta, "config.json");

  // A mesma forma que o instalador grava (`apps/instalador/src/configuracao.ts`).
  writeFileSync(
    config,
    JSON.stringify({
      api: ENDERECO_DA_LOJA,
      segredo: SEGREDO,
      credencial: CREDENCIAL,
      pastaDados: pasta,
      origensPermitidas: [ENDERECO_DA_LOJA],
      impressora: { tipo: "NENHUMA" },
    }),
  );

  return {
    servidor: montarServidor(),
    agente: montarAgente(config),
    estadoDoAgente,
    apagarPasta: () => {
      rmSync(pasta, { recursive: true, force: true });
    },
  };
}

/** A porta em que o Agente do segundo caixa entrega a tela. */
const PORTA_DO_CAIXA = 3997;

export const ENDERECO_DO_SEGUNDO_CAIXA = `http://localhost:${String(PORTA_DO_CAIXA)}`;

export interface SegundoCaixa extends LojaComAgente {
  /** Roda o programa que o instalador do caixa roda, com o código da retaguarda. */
  readonly ligarComCodigo: (codigo: string) => string;
}

/** O computador que não é o servidor (ADR-0036). */
export function montarSegundoCaixa(): SegundoCaixa {
  const pasta = mkdtempSync(join(tmpdir(), "erp-caixa-"));

  return {
    servidor: montarServidor(),
    agente: montarAgente(join(pasta, "config.json")),
    estadoDoAgente,
    ligarComCodigo: (codigo) =>
      execFileSync(
        process.execPath,
        [
          fileURLToPath(new URL("../../agente/dist/ligar.js", import.meta.url)),
          ...["--servidor", ENDERECO_DA_LOJA],
          ...["--codigo", codigo],
          ...["--pasta", pasta],
          ...["--porta", String(PORTA_DO_CAIXA)],
        ],
        { encoding: "utf8" },
      ),
    apagarPasta: () => {
      rmSync(pasta, { recursive: true, force: true });
    },
  };
}
