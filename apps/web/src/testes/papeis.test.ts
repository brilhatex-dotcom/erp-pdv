import { expect, it } from "vitest";

import { nomeDoPapel } from "../papeis.js";

it("mostra o nome que o lojista entende; papel novo do servidor sai como veio", () => {
  expect(nomeDoPapel("ADMIN")).toBe("Administrador");
  // A tela aberta pode ser mais antiga que o servidor recém-atualizado.
  expect(nomeDoPapel("PAPEL_NOVO")).toBe("PAPEL_NOVO");
});
