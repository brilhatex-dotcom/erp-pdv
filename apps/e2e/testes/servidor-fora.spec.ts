import { criarPrismaClient } from "@erp/database";
import { expect, type Page, test } from "@playwright/test";

import { URL_BANCO } from "../scripts/bancos.js";
import { LOJA } from "../scripts/loja.js";
import { ENDERECO_DA_LOJA, montarLojaComAgente } from "../scripts/processos.js";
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
 * O servidor da loja cai no meio do expediente, e o caixa continua (ADR-0030).
 *
 * Os processos são os de verdade — servidor, Agente e navegador —, e o servidor
 * é morto sem aviso. É o único teste que prova as três peças juntas: cada uma
 * passava sozinha enquanto a venda offline se perdia no caminho entre elas.
 *
 * | Venda | Servidor | Gaveta |
 * |---|---|---|
 * | Fundo de troco | no ar | R$ 100,00 |
 * | Bolo | no ar | + R$ 12,50 |
 * | Bolo + cesta | **cai entre os dois itens** | + R$ 62,50 |
 * | Bolo, pago com R$ 20,00 | fora | + R$ 12,50 |
 * | **Esperado na gaveta** | de volta | **R$ 187,50** |
 */

test.describe.configure({ mode: "serial" });
test.use({ baseURL: ENDERECO_DA_LOJA });

const [OPERADORA] = LOJA.pessoas;
const BOLO = "7890000001014";
const CESTA = "7890000001021";

const loja = montarLojaComAgente();
const prisma = criarPrismaClient({ urlBanco: URL_BANCO });
const inicio = new Date();
let page: Page;

/** As vendas que este teste fez; o banco é o mesmo dos outros. */
async function vendasDoTeste() {
  return prisma.venda.findMany({
    where: { abertaEm: { gte: inicio } },
    include: {
      itens: true,
      pagamentos: true,
      sessao: { include: { operador: true } },
    },
    orderBy: { abertaEm: "asc" },
  });
}

test.beforeAll(async ({ browser }) => {
  await loja.servidor.ligar();
  await loja.agente.ligar();
  page = await browser.newPage({ baseURL: ENDERECO_DA_LOJA });
});

test.afterAll(async () => {
  await page.close();
  await loja.agente.derrubar();
  await loja.servidor.derrubar();
  await prisma.$disconnect();
  loja.apagarPasta();
});

test("com o servidor no ar, o caixa abre e vende", async () => {
  await page.goto("/");
  await entrar(page, OPERADORA.matricula, OPERADORA.pin);
  await abrirOCaixa(page, "10000");

  await bipar(page, BOLO);
  await totalDaVenda(page, "R$ 12,50");
  await receber(page);
  await receberEmDinheiro(page, "1250");
  await vendaConcluida(page);

  // O Agente baixa o catálogo sozinho, ao ligar. É dele que a venda sem servidor tira o preço.
  await expect.poll(async () => (await loja.estadoDoAgente())["tipo"]).toBe("CONECTADO");
});

test("🔑 o servidor cai no meio da venda, e ela termina", async () => {
  await bipar(page, BOLO);
  await totalDaVenda(page, "R$ 12,50");

  await loja.servidor.derrubar();

  await bipar(page, CESTA);
  await totalDaVenda(page, "R$ 62,50");
  await receber(page);
  await receberEmDinheiro(page, "6250");

  await expect(await vendaConcluida(page)).toContainText("Sem troco");
});

test("🔑 com o servidor fora, a próxima venda sai e o troco está certo", async () => {
  await bipar(page, BOLO);
  await totalDaVenda(page, "R$ 12,50");
  await receber(page);
  await receberEmDinheiro(page, "2000");

  const concluida = await vendaConcluida(page);
  await expect(concluida.getByLabel("Troco a devolver")).toHaveText(/R\$\s*7,50/);
  await expect(page.getByText("2 vendas aguardando envio")).toBeVisible();
});

test("🔑 o Agente também morre, e as duas vendas continuam guardadas", async () => {
  await loja.agente.derrubar();
  await loja.agente.ligar();

  await expect.poll(async () => (await loja.estadoDoAgente())["pendentes"]).toBe(2);
});

test("🔑 o servidor volta, e cada venda entra uma vez, no caixa certo", async () => {
  await loja.servidor.ligar();

  await expect
    .poll(
      async () => (await vendasDoTeste()).filter((v) => v.status === "FINALIZADA").length,
      {
        timeout: 40_000,
      },
    )
    .toBe(3);

  const todas = await vendasDoTeste();
  const vendas = todas.filter((venda) => venda.status === "FINALIZADA");

  // A que começou no servidor e terminou sem ele é encerrada lá, com o motivo.
  // Aberta, ela travaria o fechamento; finalizada, contaria duas vezes.
  expect(
    todas
      .filter((venda) => venda.status !== "FINALIZADA")
      .map((venda) => [venda.status, venda.motivoCancelamento]),
  ).toEqual([["CANCELADA", "Concluída na estação durante a queda do servidor"]]);

  expect(new Set(vendas.map((venda) => venda.sessaoCaixaId)).size).toBe(1);

  for (const venda of vendas) {
    expect(venda.sessao.operador.matricula).toBe(OPERADORA.matricula);
    expect(venda.operadorId).toBe(venda.sessao.operadorId);
  }

  expect(
    vendas.map((venda) =>
      venda.itens.reduce((soma, item) => soma + item.precoUnitario, 0n),
    ),
  ).toEqual([1_250n, 6_250n, 1_250n]);
  expect(vendas.map((venda) => venda.troco)).toEqual([0n, 0n, 750n]);

  await expect(page.getByText(/aguardando envio/)).toHaveCount(0, { timeout: 20_000 });
});

test("🔑 o fechamento bate com o que entrou antes, durante e depois da queda", async () => {
  await page.getByRole("button", { name: /Caixa: sangria/ }).click();
  await expect(page.getByRole("dialog", { name: "Caixa" })).toBeVisible();
  await page.keyboard.press("6");

  const contado = page.getByLabel("Total contado na gaveta");
  await expect(contado).toBeVisible();
  await digitarDinheiro(contado, "18750");
  await contado.press("Enter");

  await expect(page.getByRole("heading", { name: "Caixa fechado" })).toBeVisible();
  await expect(page.getByLabel("Diferença apurada")).toContainText("A gaveta bateu");
});
