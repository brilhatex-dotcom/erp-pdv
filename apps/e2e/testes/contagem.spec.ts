import { criarPrismaClient } from "@erp/database";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";

import { URL_BANCO } from "../scripts/bancos.js";
import { LOJA } from "../scripts/loja.js";
import { enderecoNaRede } from "../scripts/rede.js";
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
 * Contar com a loja aberta (ADR-0038), com o celular de verdade e o caixa ao
 * lado.
 *
 * O celular entra pelo IP da rede, em HTTP puro — onde o navegador esconde
 * metade das APIs (ADR-0028) — e numa tela de 390 pontos.
 *
 * | | Prateleira | Sistema |
 * |---|---|---|
 * | Antes | 18 | 20 |
 * | Contou 18, e o caixa vendeu 3 | 15 | 17 |
 * | **Confirmada a contagem** | 15 | **15** |
 */

const IP = enderecoNaRede();

test.skip(IP === undefined, "sem interface de rede além do loopback");
test.describe.configure({ mode: "serial" });

const SUPERVISOR = LOJA.pessoas[1];
const DONA = LOJA.pessoas[3];
const REFRIGERANTE = "7890000001038";

const prisma = criarPrismaClient({ urlBanco: URL_BANCO });
let aparelho: BrowserContext;
let celular: Page;

const saldo = async (): Promise<bigint | undefined> =>
  (await prisma.saldoEstoque.findFirst({ where: { produto: { sku: "REFRI" } } }))
    ?.milesimos;

/** Nada de rolar para o lado com uma mão só. */
async function cabeNaTela(): Promise<void> {
  const [conteudo, tela] = await celular.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  expect(conteudo).toBe(tela);
}

test.beforeAll(async ({ browser }) => {
  aparelho = await browser.newContext({
    baseURL: `http://${IP ?? "127.0.0.1"}:3999`,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  celular = await aparelho.newPage();
});

test.afterAll(async () => {
  await aparelho.close();
  await prisma.$disconnect();
});

test("🔑 conta 18 pelo celular, sem ver que o sistema espera 20", async () => {
  await celular.goto("/retaguarda/");
  expect(await celular.evaluate(() => window.isSecureContext)).toBe(false);
  await celular.getByLabel(/Matrícula/).fill(DONA.matricula);
  await celular.getByLabel(/Senha/).fill(DONA.senha);
  await celular.keyboard.press("Enter");

  await celular.getByRole("button", { name: "Menu" }).click();
  await celular.getByRole("button", { name: "Contagem", exact: true }).click();
  await celular.getByRole("button", { name: "Começar contagem" }).click();

  // O leitor manda o código e o Enter; a mão digita a quantidade e o Enter.
  const codigo = celular.getByLabel("Código ou nome do produto");
  await expect(codigo).toBeFocused();
  await codigo.pressSequentially(REFRIGERANTE);
  await celular.keyboard.press("Enter");
  await expect(celular.getByLabel("Quantos você contou")).toBeFocused();
  await expect(celular.getByRole("main")).not.toContainText("20");
  await celular.keyboard.type("18");
  await celular.keyboard.press("Enter");

  await expect(celular.getByText("Registrado: 18 un de Refrigerante.")).toBeVisible();
  await expect(codigo).toBeFocused();

  await cabeNaTela();
});

test("enquanto isso, o caixa vende 3 e fecha", async ({ page }) => {
  await page.goto("/");
  await entrar(page, SUPERVISOR.matricula, SUPERVISOR.pin);
  await abrirOCaixa(page, "0");
  for (let vez = 0; vez < 3; vez += 1) await bipar(page, REFRIGERANTE);
  await totalDaVenda(page, "R$ 27,00");
  await receber(page);
  await receberEmDinheiro(page, "2700");
  await vendaConcluida(page);

  await page.getByRole("button", { name: /Caixa: sangria/ }).click();
  await expect(page.getByRole("dialog", { name: "Caixa" })).toBeVisible();
  await page.keyboard.press("6");
  const contado = page.getByLabel("Total contado na gaveta");
  await digitarDinheiro(contado, "2700");
  await contado.press("Enter");
  await expect(page.getByLabel("Diferença apurada")).toContainText("A gaveta bateu");

  expect(await saldo()).toBe(17_000n);
});

test("🔑 a conferência acusa falta de 2, e o estoque fica com os 15 da prateleira", async () => {
  await celular.getByRole("button", { name: "Conferir" }).click();

  const linha = celular.getByRole("row", { name: /Refrigerante/ });
  await expect(linha).toContainText("falta 2");
  await expect(linha).toContainText("esperado 20 un");
  await expect(
    linha.getByRole("button", { name: "Contar de novo Refrigerante" }),
  ).toBeInViewport({ ratio: 1 });
  await cabeNaTela();

  await celular.getByRole("button", { name: "Confirmar contagem" }).click();
  await celular.getByRole("button", { name: "Corrigir o estoque" }).click();

  await expect(
    celular.getByRole("heading", { name: "Resultado: Loja inteira" }),
  ).toBeVisible();
  expect(await saldo()).toBe(15_000n);
});
