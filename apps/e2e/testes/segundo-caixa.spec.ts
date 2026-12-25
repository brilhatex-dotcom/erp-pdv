import { criarPrismaClient } from "@erp/database";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { URL_BANCO } from "../scripts/bancos.js";
import { LOJA } from "../scripts/loja.js";
import {
  ENDERECO_DA_LOJA,
  ENDERECO_DO_SEGUNDO_CAIXA,
  montarSegundoCaixa,
} from "../scripts/processos.js";
import {
  abrirOCaixa,
  bipar,
  digitarDinheiro,
  entrar,
  receber,
  receberEmDinheiro,
  totalDaVenda,
  vendaConcluida,
} from "./balcao.js";

/**
 * O computador que não é o servidor, do código à gaveta (ADR-0036).
 *
 * O programa que troca o código pela chave é o que o instalador roda; o Agente
 * entrega a tela em `localhost`, e o servidor é morto sem aviso. Só com tudo de
 * verdade se prova que a tela aberta ali fala com o Agente dali: é o navegador
 * quem decide isso, e nenhum teste de unidade o conhece.
 *
 * | Venda | Servidor | Gaveta |
 * |---|---|---|
 * | Fundo de troco | no ar | R$ 50,00 |
 * | Bolo | no ar | + R$ 12,50 |
 * | Cesta | **fora** | + R$ 50,00 |
 * | **Esperado na gaveta** | de volta | **R$ 112,50** |
 */

test.describe.configure({ mode: "serial" });

const OPERADORA = LOJA.pessoas[0];
const ADMINISTRADORA = LOJA.pessoas[3];
const BOLO = "7890000001014";
const CESTA = "7890000001021";

const caixa = montarSegundoCaixa();
const prisma = criarPrismaClient({ urlBanco: URL_BANCO });
const inicio = new Date();
let contexto: BrowserContext;
let page: Page;
let token: string;
let estacaoId: string;

/** O que a administradora faz na retaguarda. */
async function pedir(caminho: string, corpo: Record<string, string> = {}) {
  const resposta = await fetch(`${ENDERECO_DA_LOJA}/api/${caminho}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(corpo),
  });
  expect(resposta.ok, caminho).toBe(true);

  return (await resposta.json()) as Record<string, unknown>;
}

const vendasDoTeste = () =>
  prisma.venda.findMany({
    where: { abertaEm: { gte: inicio }, status: "FINALIZADA" },
    include: { sessao: true },
    orderBy: { abertaEm: "asc" },
  });

test.beforeAll(async ({ browser }) => {
  await caixa.servidor.ligar();
  contexto = await browser.newContext({ baseURL: ENDERECO_DO_SEGUNDO_CAIXA });
  page = await contexto.newPage();
});

test.afterAll(async () => {
  await contexto.close();
  await caixa.agente.derrubar();
  await caixa.servidor.derrubar();
  await prisma.$disconnect();
  caixa.apagarPasta();
});

test("🔑 o código da retaguarda liga o computador", async () => {
  token = "";
  const entrada = await pedir("acesso/login", {
    matricula: ADMINISTRADORA.matricula,
    segredo: ADMINISTRADORA.pin,
    contexto: "PDV",
    dispositivoId: randomUUID(),
  });
  token = String(entrada["token"]);

  const oferta = await pedir("estacoes", { nome: "Caixa 2" });
  estacaoId = (oferta["estacao"] as { id: string }).id;

  expect(caixa.ligarComCodigo(String(oferta["codigo"]))).toContain("Caixa 2");
  // Rodar de novo sem código, como numa atualização, mantém a ligação.
  expect(caixa.ligarComCodigo("")).toContain("Caixa 2");

  await caixa.agente.ligar();
});

test("🔑 a tela abre em localhost e reabre sem servidor já na primeira visita", async () => {
  await page.goto("/");
  expect(await page.evaluate(() => window.isSecureContext)).toBe(true);
  await page.evaluate(async () => navigator.serviceWorker.ready);

  await caixa.servidor.derrubar();
  await page.reload();
  await expect(page.getByLabel(/Matrícula/)).toBeVisible();

  await caixa.servidor.ligar();
});

test("com o servidor no ar, vende como qualquer caixa, com o nome dele no topo", async () => {
  await expect(async () => {
    expect((await fetch(ENDERECO_DO_SEGUNDO_CAIXA)).ok).toBe(true);
  }).toPass();
  await page.reload();
  await entrar(page, OPERADORA.matricula, OPERADORA.pin);
  await abrirOCaixa(page, "5000");
  await expect(page.getByText(/· Caixa 2/)).toBeVisible();

  await bipar(page, BOLO);
  await totalDaVenda(page, "R$ 12,50");
  await receber(page);
  await receberEmDinheiro(page, "1250");
  await vendaConcluida(page);

  await expect.poll(async () => (await caixa.estadoDoAgente())["tipo"]).toBe("CONECTADO");
});

test("🔑 o servidor desliga, e o segundo caixa continua vendendo", async () => {
  await caixa.servidor.derrubar();

  await bipar(page, CESTA);
  await totalDaVenda(page, "R$ 50,00");
  await receber(page);
  await receberEmDinheiro(page, "5000");
  await vendaConcluida(page);

  await expect.poll(async () => (await caixa.estadoDoAgente())["pendentes"]).toBe(1);
});

test("🔑 o servidor volta, a venda entra no caixa 2 e a gaveta bate", async () => {
  await caixa.servidor.ligar();
  await expect
    .poll(async () => (await vendasDoTeste()).length, { timeout: 40_000 })
    .toBe(2);

  const vendas = await vendasDoTeste();
  expect(vendas.map((venda) => venda.sessao.estacaoId)).toEqual([estacaoId, estacaoId]);
  expect(new Set(vendas.map((venda) => venda.sessaoCaixaId)).size).toBe(1);
  await expect(page.getByText(/aguardando envio/)).toHaveCount(0, { timeout: 20_000 });

  await page.getByRole("button", { name: /Caixa: sangria/ }).click();
  await expect(page.getByRole("dialog", { name: "Caixa" })).toBeVisible();
  await page.keyboard.press("6");
  const contado = page.getByLabel("Total contado na gaveta");
  await digitarDinheiro(contado, "11250");
  await contado.press("Enter");
  await expect(page.getByLabel("Diferença apurada")).toContainText("A gaveta bateu");
});
