import { criarPrismaClient } from "@erp/database";
import { expect, type Page, test } from "@playwright/test";

import { URL_BANCO } from "../scripts/bancos.js";
import { LOJA } from "../scripts/loja.js";

/**
 * O cadastro fiscal no navegador (ADR-0039): a loja que já vendia liga o módulo,
 * cria as regras e preenche o que falta de uma vez.
 *
 * Deixa o módulo ligado de propósito: as suítes seguintes vendem com ele assim.
 */

test.describe.configure({ mode: "serial" });

const DONA = LOJA.pessoas[3];
const prisma = criarPrismaClient({ urlBanco: URL_BANCO });
let tela: Page;

test.beforeAll(async ({ browser }) => {
  tela = await browser.newPage();
});

test.afterAll(async () => {
  await tela.close();
  await prisma.$disconnect();
});

test("🔑 desligada, o cadastro de produto não fala de imposto", async () => {
  await tela.goto("/retaguarda/");
  await tela.getByLabel(/Matrícula/).fill(DONA.matricula);
  await tela.getByLabel(/Senha/).fill(DONA.senha);
  await tela.keyboard.press("Enter");

  await tela.getByRole("button", { name: "Produtos", exact: true }).click();
  await tela.getByRole("button", { name: "Editar" }).first().click();
  await expect(tela.getByRole("button", { name: "Salvar" })).toBeVisible();
  await expect(tela.getByLabel("NCM")).toHaveCount(0);

  await tela.getByRole("button", { name: "Nota fiscal", exact: true }).click();
  await expect(tela.getByText(/Cadastre os dados da empresa/)).toBeVisible();
  await expect(tela.getByRole("button", { name: "Ligar nota fiscal" })).toBeDisabled();
});

test("🔑 com a empresa cadastrada, liga, cria as regras e preenche tudo de uma vez", async () => {
  await tela.getByRole("button", { name: "Empresa", exact: true }).click();
  for (const [rotulo, valor] of [
    [/Razão social/, "Mercadinho Bom Preço Ltda"],
    [/CNPJ/, "11222333000181"],
    [/Inscrição estadual/, "110042490114"],
    [/Logradouro/, "Rua das Flores"],
    [/Número/, "120"],
    [/Bairro/, "Centro"],
    [/Município/, "Campinas"],
    [/CEP/, "13010000"],
  ] as const) {
    await tela.getByLabel(rotulo).fill(valor);
  }
  await tela.getByLabel(/UF|Estado/).selectOption("SP");
  await tela.getByRole("button", { name: "Salvar" }).click();
  await expect(tela.getByRole("status")).toBeVisible();

  await tela.getByRole("button", { name: "Nota fiscal", exact: true }).click();
  await tela.getByRole("button", { name: "Ligar nota fiscal" }).click();
  await tela.getByRole("button", { name: "Criar as mais usadas" }).click();
  await expect(tela.getByText("CSOSN 500 · CFOP 5405", { exact: false })).toBeVisible();

  await tela.getByRole("checkbox", { name: /Marcar os/ }).check();
  await tela.getByLabel("Regra de imposto").selectOption({ label: "Revenda comum" });
  await tela.getByRole("textbox", { name: "NCM" }).fill("2106.90.90");
  await tela.getByRole("button", { name: /^Preencher \d+ marcados$/ }).click();

  await expect(tela.getByText(/produtos preenchidos/)).toBeVisible();
  await expect(tela.getByText(/O cadastro está pronto para a nota/)).toBeVisible();
  expect(await prisma.produto.count({ where: { ncm: "21069090" } })).toBeGreaterThan(3);
});

test("🔑 salvar o produto mantém os dados fiscais, sem pedir de novo", async () => {
  await tela.getByRole("button", { name: "Produtos", exact: true }).click();
  await tela.getByRole("button", { name: "Editar" }).first().click();
  await expect(tela.getByLabel("NCM")).toHaveValue("21069090");
  await tela.getByRole("button", { name: "Salvar" }).click();
  await expect(tela.getByRole("button", { name: "Editar" }).first()).toBeVisible();
  expect(await prisma.produto.count({ where: { ncm: null, ativo: true } })).toBe(0);
});
