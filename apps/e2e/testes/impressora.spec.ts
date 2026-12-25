import { createServer, type Server } from "node:net";

import { expect, type Page, test } from "@playwright/test";

import { LOJA } from "../scripts/loja.js";
import { ENDERECO_DA_LOJA, montarLojaComAgente } from "../scripts/processos.js";
import {
  abrirOCaixa,
  bipar,
  entrar,
  receber,
  receberEmDinheiro,
  totalDaVenda,
  vendaConcluida,
} from "./balcao.js";

/**
 * Da tela até a impressora, sem mexer em arquivo (ADR-0037).
 *
 * A impressora é de mentira: um programa que escuta como uma de rede e guarda os
 * bytes. Prova que eles saem certos e na hora certa; o papel, o corte e a gaveta
 * de verdade continuam pedindo a impressora na mesa.
 */

test.describe.configure({ mode: "serial" });
test.use({ baseURL: ENDERECO_DA_LOJA });

const QUEM_INSTALA = LOJA.pessoas[3];
const BOLO = "7890000001014";
/** `ESC p 0` — o pulso que abre a gaveta. */
const PULSO = Buffer.from([0x1b, 0x70, 0x00]);
/** `ESC t 3` — sem ele, os acentos saem trocados no papel. */
const EM_PORTUGUES = Buffer.from([0x1b, 0x74, 0x03]);

const loja = montarLojaComAgente();
let impressora: Server;
let porta: number;
let recebido = Buffer.alloc(0);
let page: Page;

test.beforeAll(async ({ browser }) => {
  impressora = createServer((conexao) => {
    conexao.on("data", (parte: Buffer) => {
      recebido = Buffer.concat([recebido, parte]);
    });
  });
  await new Promise<void>((pronta) => {
    impressora.listen(0, "127.0.0.1", pronta);
  });
  porta = (impressora.address() as { port: number }).port;

  await loja.servidor.ligar();
  await loja.agente.ligar();
  page = await browser.newPage({ baseURL: ENDERECO_DA_LOJA });
});

test.afterAll(async () => {
  await page.close();
  await loja.agente.derrubar();
  await loja.servidor.derrubar();
  impressora.close();
  loja.apagarPasta();
});

test("🔑 quem instala testa e salva a impressora antes de abrir o caixa", async () => {
  await page.goto("/");
  await entrar(page, QUEM_INSTALA.matricula, QUEM_INSTALA.pin);
  await page.getByRole("button", { name: "Impressora" }).click();

  const janela = page.getByRole("dialog", { name: "Impressora deste caixa" });
  await janela.getByRole("radio", { name: /Na rede da loja/ }).check();
  await janela.getByLabel("Endereço da impressora").fill("127.0.0.1");
  await janela.getByLabel("Porta").fill(String(porta));

  await janela.getByRole("button", { name: "Imprimir teste" }).click();
  await expect(janela.getByRole("status")).toContainText("Falta salvar");
  await expect.poll(() => recebido.includes("DOCUMENTO FISCAL")).toBe(true);
  expect(recebido.includes(EM_PORTUGUES)).toBe(true);
  expect(recebido.includes(PULSO)).toBe(false);

  await janela.getByRole("button", { name: "Abrir a gaveta" }).click();
  await expect.poll(() => recebido.includes(PULSO)).toBe(true);

  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela.getByRole("status")).toContainText("próximo comprovante");
  await page.keyboard.press("Escape");
  await expect(janela).toBeHidden();
});

test("🔑 a venda seguinte abre a gaveta nela, mesmo com o Agente reiniciado", async () => {
  await loja.agente.derrubar();
  await loja.agente.ligar();
  recebido = Buffer.alloc(0);

  await abrirOCaixa(page, "10000");
  await bipar(page, BOLO);
  await totalDaVenda(page, "R$ 12,50");
  await receber(page);
  await receberEmDinheiro(page, "1250");
  await vendaConcluida(page);

  await expect.poll(() => recebido.includes(PULSO)).toBe(true);
});
