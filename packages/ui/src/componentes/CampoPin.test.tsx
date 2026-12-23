import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CampoPin, somenteDigitos } from "./CampoPin.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

function comMascara(sabe: boolean): void {
  vi.stubGlobal("CSS", { supports: () => sabe });
}

describe("CampoPin", () => {
  it("🔑 não é campo de senha — o navegador guardaria o PIN no computador de todos", () => {
    comMascara(true);
    render(<CampoPin rotulo="PIN" valor="" aoMudar={() => undefined} />);

    expect(screen.getByLabelText("PIN")).toHaveAttribute("type", "text");
    expect(screen.getByLabelText("PIN")).toHaveClass("mascara-de-pin");
  });

  it("🔑 onde o navegador não sabe mascarar, o PIN nunca fica à mostra", () => {
    comMascara(false);
    render(<CampoPin rotulo="PIN" valor="" aoMudar={() => undefined} />);

    expect(screen.getByLabelText("PIN")).toHaveAttribute("type", "password");
  });

  it("não deixa copiar nem recortar o que está escondido", () => {
    comMascara(true);
    render(<CampoPin rotulo="PIN" valor="482913" aoMudar={() => undefined} />);
    const campo = screen.getByLabelText("PIN");

    // `fireEvent` devolve `false` quando o gesto foi impedido.
    expect(fireEvent.copy(campo)).toBe(false);
    expect(fireEvent.cut(campo)).toBe(false);
  });

  it("entrega só os números, até seis", () => {
    const aoMudar = vi.fn();
    render(<CampoPin rotulo="PIN" valor="" aoMudar={aoMudar} />);

    fireEvent.change(screen.getByLabelText("PIN"), { target: { value: "48-29 1377" } });

    expect(aoMudar).toHaveBeenCalledWith("482913");
    expect(somenteDigitos("alguem@exemplo.com")).toBe("");
  });
});
