import { criarPrismaClient } from "@erp/database";
import { expect, test } from "@playwright/test";

import { URL_BANCO, URL_BANCO_TREINO } from "../scripts/bancos.js";
import {
  abrirOCaixa,
  bipar,
  entrar,
  receber,
  totalDaVenda,
  vendaConcluida,
} from "./balcao.js";

/**
 * O treino no navegador (ADR-0026): da entrada da loja ao treino, uma venda
 * com Pix simulado, e de volta — sem que nada chegue ao banco da loja.
 */

async function vendasNoBanco(url: string): Promise<number> {
  const prisma = criarPrismaClient({ urlBanco: url });

  try {
    return await prisma.venda.count();
  } finally {
    await prisma.$disconnect();
  }
}

test("🔑 treinar uma venda inteira não deixa rastro na loja", async ({ page }) => {
  const daLojaAntes = await vendasNoBanco(URL_BANCO);

  await page.goto("/");
  await page.getByRole("button", { name: "Treinar, sem valer de verdade" }).click();

  await expect(page.getByRole("heading", { name: "Treinamento" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("MODO TREINAMENTO");
  const pessoas = page.getByRole("region", { name: "Pessoas de treino" });
  await expect(pessoas.getByText("121212")).toBeVisible();

  await entrar(page, "901", "121212");
  await expect(page.getByRole("note")).toContainText("MODO TREINAMENTO");
  await abrirOCaixa(page, "0");

  await bipar(page, "7890000000017");
  await totalDaVenda(page, "R$ 9,90");
  await receber(page);
  // Pix: no treino, sai simulado — ninguém precisa conferir banco nenhum.
  await page.keyboard.press("2");
  await page.keyboard.press("Enter");
  await expect(await vendaConcluida(page)).toContainText("Sem troco");
  await expect(page.getByText(/Nota de treino 1 autorizada/)).toBeVisible();

  expect(await vendasNoBanco(URL_BANCO_TREINO)).toBe(1);
  expect(await vendasNoBanco(URL_BANCO)).toBe(daLojaAntes);

  // Sair do treino pelo menu do caixa: de volta à entrada da loja.
  await page.getByRole("button", { name: /Caixa: sangria/ }).click();
  await expect(page.getByRole("dialog", { name: "Caixa" })).toBeVisible();
  await page.keyboard.press("9");

  await expect(page.getByRole("heading", { name: "Caixa" })).toBeVisible();
  await expect(page.getByRole("note")).toHaveCount(0);
});

test("🔑 a nota de treino: sem internet, recusada, corrigida e na tela", async ({
  page,
}) => {
  const venderEmDinheiro = async (codigo: string, total: string): Promise<void> => {
    await bipar(page, codigo);
    await totalDaVenda(page, total);
    await receber(page);
    await page.keyboard.press("2");
    await page.keyboard.press("Enter");
    await vendaConcluida(page);
  };
  const abrirNotas = async () => {
    await page.getByRole("button", { name: /Caixa: sangria/ }).click();
    await expect(page.getByRole("dialog", { name: "Caixa" })).toBeVisible();
    await page.keyboard.press("0");
    const janela = page.getByRole("dialog", { name: "Notas de treino" });
    await expect(janela).toBeVisible();

    return janela;
  };

  await page.goto("/");
  await page.getByRole("button", { name: "Treinar, sem valer de verdade" }).click();
  await expect(page.getByRole("heading", { name: "Treinamento" })).toBeVisible();
  await entrar(page, "903", "343434");
  await abrirOCaixa(page, "0");

  const janela = await abrirNotas();
  await janela.getByRole("button", { name: "Desligar a internet" }).click();
  await expect(janela.getByText(/desligada/)).toBeVisible();
  await page.keyboard.press("Escape");

  await venderEmDinheiro("7890000000017", "R$ 9,90");
  await expect(page.getByText(/emitida sem internet/)).toBeVisible();

  await abrirNotas();
  await expect(janela.getByText(/esperando confirmação/)).toBeVisible();
  await janela.getByRole("button", { name: "Ligar a internet" }).click();
  await expect(janela.getByText(/Autorizada/)).toBeVisible();
  await page.keyboard.press("Escape");

  await venderEmDinheiro("T-BOLO", "R$ 22,00");
  await expect(page.getByText(/foi recusada/)).toContainText("falta o NCM");

  await abrirNotas();
  await janela.getByRole("button", { name: "Corrigir" }).click();
  await expect(page.getByLabel("NCM de Bolo de fubá")).toBeFocused();
  await page.keyboard.type("19059090");
  await page.keyboard.press("Enter");
  await expect(janela.getByText(/Recusada/)).toHaveCount(0);
  await expect(janela.getByText(/Autorizada/)).toHaveCount(2);

  await janela.getByRole("button", { name: "Ver a nota" }).first().click();
  const nota = page.getByRole("article", { name: "Nota fiscal de treino" });
  await expect(nota).toContainText("SEM VALOR FISCAL");
  await expect(nota).toContainText("Bolo de fubá");
  await expect(nota).toContainText("R$ 22,00");
});
