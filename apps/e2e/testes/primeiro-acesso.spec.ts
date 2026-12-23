import { expect, test } from "@playwright/test";

import { LOJA } from "../scripts/loja.js";
import { entrar } from "./balcao.js";

/**
 * O primeiro dia do operador: o PIN que ele recebeu só serve para escolher outro.
 *
 * No navegador de verdade porque a regra atravessa tudo — o token, o cookie que o
 * F5 renova, a recusa do servidor e a tela (ADR-0032).
 */

const [, , RECEM_CHEGADO] = LOJA.pessoas;
const PIN_DELE = "860317";

test("o PIN recebido leva à escolha do próprio, e o F5 não a contorna", async ({
  page,
}) => {
  await page.goto("/");
  await entrar(page, RECEM_CHEGADO.matricula, RECEM_CHEGADO.pin);

  const escolha = page.getByRole("heading", { name: "Escolha o seu PIN" });
  await expect(escolha).toBeVisible();

  await page.reload();
  await expect(escolha).toBeVisible();

  await expect(page.getByLabel(/PIN novo/)).toBeFocused();
  await page.keyboard.type(PIN_DELE);
  await page.keyboard.press("Enter");
  await page.keyboard.type(PIN_DELE);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Abrir o caixa" })).toBeVisible();

  await page.context().clearCookies();
  await page.goto("/");
  await entrar(page, RECEM_CHEGADO.matricula, RECEM_CHEGADO.pin);
  await expect(page.getByRole("alert")).toContainText("incorreta");

  await page.getByLabel(/PIN/).pressSequentially(PIN_DELE);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Abrir o caixa" })).toBeVisible();
});
