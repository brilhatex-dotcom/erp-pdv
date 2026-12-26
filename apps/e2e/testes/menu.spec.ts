import { expect, test } from "@playwright/test";

import { LOJA } from "../scripts/loja.js";

/**
 * O menu na lateral. O que o jsdom não vê: o menu parado enquanto a página
 * rola, a última seção alcançável num monitor baixo, e nada passando da largura
 * em nenhuma tela.
 */
const DONA = LOJA.pessoas[3];

test("🔑 o menu fica na lateral, alcança tudo e nada passa da largura", async ({
  page: tela,
}) => {
  await tela.goto("/retaguarda/");
  await tela.getByLabel(/Matrícula/).fill(DONA.matricula);
  await tela.getByLabel(/Senha/).fill(DONA.senha);
  await tela.keyboard.press("Enter");

  const menu = tela.getByRole("navigation", { name: "Seções da retaguarda" });
  await expect(menu).toBeVisible();
  await expect(tela.getByRole("button", { name: "Menu" })).toBeHidden();

  for (const opcao of await menu.getByRole("button").all()) {
    await opcao.click();
    await expect(opcao).toHaveAttribute("aria-current", "page");
    await expect(tela.getByRole("main")).not.toHaveText(/^$|Carregando/);

    const [conteudo, largura] = await tela.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(conteudo, `largura em ${await opcao.innerText()}`).toBe(largura);
  }

  // Um monitor baixo, e a tela mais comprida de todas.
  await tela.setViewportSize({ width: 1280, height: 480 });
  await menu.getByRole("button", { name: "Configuração" }).click();
  await tela.mouse.move(800, 300);
  await tela.mouse.wheel(0, 5000);
  await expect.poll(() => tela.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  await expect(menu).toBeInViewport();

  await menu.getByRole("button", { name: "Início" }).click();
  await expect.poll(() => tela.evaluate(() => window.scrollY)).toBe(0);
  await expect(tela.getByRole("button", { name: "Sair" })).toBeInViewport();
});
