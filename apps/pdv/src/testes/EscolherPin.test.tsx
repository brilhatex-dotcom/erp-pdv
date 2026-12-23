import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import {
  campoDeCodigo,
  json,
  montar,
  OPERADOR,
  pularOrientacao,
  recusa,
} from "./servidorFalso.js";

const ROTA = "PUT /api/acesso/minha-credencial";

beforeEach(() => {
  globalThis.localStorage.clear();
  pularOrientacao();
});

function comPinProvisorio() {
  return montar({ operador: { ...OPERADOR, precisaTrocarCredencial: true } });
}

describe("PIN provisório", () => {
  it("🔑 escolhe o dela só com o teclado, e cai no caixa", async () => {
    const { servidor, usuario } = comPinProvisorio();
    servidor.responder(ROTA, () => json(200, { token: "livre" }));

    expect(
      await screen.findByRole("heading", { name: "Escolha o seu PIN" }),
    ).toBeVisible();
    expect(screen.getByLabelText(/PIN novo/)).toHaveFocus();
    // Até escolher, o caixa nem é consultado: o servidor recusaria.
    expect(servidor.chamadasA("GET /api/pdv/contexto")).toHaveLength(0);

    // Enter no primeiro campo só passa ao segundo.
    await usuario.keyboard("860412{Enter}");
    expect(screen.getByLabelText(/Repita o PIN/)).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await usuario.keyboard("860412{Enter}");

    expect(await campoDeCodigo()).toBeVisible();
    expect(servidor.chamadasA(ROTA)[0]?.corpo).toEqual({ nova: "860412" });
  });

  it("PIN incompleto ou diferente não vai ao servidor", async () => {
    const { servidor, usuario } = comPinProvisorio();
    await screen.findByLabelText(/PIN novo/);

    await usuario.keyboard("8604{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("6 números");

    await usuario.keyboard("12{Enter}860413{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Os dois não são iguais");
    // Os dois somem: não dá para saber qual saiu errado.
    expect(screen.getByLabelText(/PIN novo/)).toHaveFocus();
    expect(screen.getByLabelText(/PIN novo/)).toHaveValue("");
    expect(servidor.chamadasA(ROTA)).toHaveLength(0);
  });

  it("mostra por que o servidor recusou, e deixa sair", async () => {
    const { servidor, usuario } = comPinProvisorio();
    servidor.responder(ROTA, () =>
      recusa(400, "PIN_PREVISIVEL", "Escolha um PIN menos óbvio."),
    );
    await screen.findByLabelText(/PIN novo/);

    await usuario.keyboard("123456{Enter}123456{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("menos óbvio");

    await usuario.click(screen.getByRole("button", { name: "Sair" }));
    expect(await screen.findByLabelText(/Matrícula/)).toBeVisible();
  });
});
