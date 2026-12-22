// @vitest-environment node
import { fileURLToPath } from "node:url";
import { resolveConfig } from "vite";
import { expect, it } from "vitest";

const configFile = fileURLToPath(new URL("../../vite.config.ts", import.meta.url));

/**
 * O prefixo é um acordo entre dois pacotes que não se importam: a tela pede os
 * arquivos nele e o servidor os entrega nele. Quando só um lado muda, a
 * retaguarda abre **em branco** em todas as lojas — e nenhum outro teste vê,
 * porque os da tela não passam pelo servidor e os do servidor não usam a tela.
 */
it("🔑 a retaguarda construída pede os arquivos onde o servidor os entrega", async () => {
  const construida = await resolveConfig({ configFile }, "build");

  expect(construida.base).toBe("/retaguarda/");
});

it("em desenvolvimento continua na raiz, onde o Vite a serve", async () => {
  const emDesenvolvimento = await resolveConfig({ configFile }, "serve");

  expect(emDesenvolvimento.base).toBe("/");
});
