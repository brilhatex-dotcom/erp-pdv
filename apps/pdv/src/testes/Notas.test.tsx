import { act, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { definirAgenteParaTeste } from "../balcao.js";
import {
  bipar,
  BOLO,
  campoDeCodigo,
  ID,
  json,
  montar,
  notaDeTreino,
  OPERADOR,
  pularOrientacao,
  recusa,
  REFRI,
  type ServidorFalso,
  totalDaVenda,
} from "./servidorFalso.js";

/** A nota de treino na tela do caixa (ADR-0040). */

const GERENTE = {
  ...OPERADOR,
  permissoes: [...OPERADOR.permissoes, "produto:editar"],
};
const RECUSADA = notaDeTreino({
  situacao: "REJEITADO",
  serie: undefined,
  numero: undefined,
  chave: undefined,
  protocolo: undefined,
  mensagem: "Bolo de fubá: falta o NCM.",
});

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.sessionStorage.clear();
  pularOrientacao();
  definirAgenteParaTeste(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  definirAgenteParaTeste(undefined);
});

async function abrirNotas(usuario: UserEvent): Promise<HTMLElement> {
  await campoDeCodigo();
  await usuario.click(await screen.findByRole("button", { name: /Caixa: sangria/ }));
  await screen.findByRole("dialog", { name: "Caixa" });
  await usuario.keyboard("0");

  return screen.findByRole("dialog", { name: "Notas de treino" });
}

async function vender(usuario: UserEvent): Promise<void> {
  await bipar(usuario, REFRI.sku);
  await totalDaVenda("R$ 9,90");
  await usuario.keyboard("{F10}");
  await usuario.click(await screen.findByRole("button", { name: /Dinheiro/ }));
  await usuario.keyboard("{Enter}");
}

const treino = (preparar?: (servidor: ServidorFalso) => void, operador = OPERADOR) => {
  const montado = montar({ modo: "TREINAMENTO", operador });
  preparar?.(montado.servidor);

  return montado;
};

describe("a nota da venda que acabou de fechar", () => {
  it("🔑 aparece autorizada, assim que o servidor responde", async () => {
    const { usuario, servidor } = treino((falso) => {
      falso.responder("GET /api/fiscal/notas/da-venda/:id", () => json(200, {}));
    });
    await vender(usuario);

    expect(await screen.findByText("Emitindo a nota de treino…")).toBeVisible();
    expect(
      await screen.findByText(/Nota de treino 1 autorizada/, undefined, {
        timeout: 3000,
      }),
    ).toBeVisible();
    expect(servidor.chamadasA("GET /api/fiscal/notas/da-venda/:id")).toHaveLength(2);
  });

  it("🔑 recusada: diz o motivo, que a venda vale e onde corrigir", async () => {
    const { usuario } = treino((falso) => {
      falso.responder("GET /api/fiscal/notas/da-venda/:id", () =>
        json(200, { nota: RECUSADA }),
      );
    });
    await vender(usuario);

    const aviso = await screen.findByText(/foi recusada/);
    expect(aviso).toHaveTextContent("Bolo de fubá: falta o NCM.");
    expect(aviso).toHaveTextContent("A venda continua valendo");
    expect(screen.getByRole("region", { name: "Venda concluída" })).toBeVisible();
  });

  it("sem internet: explica que confirma depois", async () => {
    const { usuario } = treino((falso) => {
      falso.responder("GET /api/fiscal/notas/da-venda/:id", () =>
        json(200, { nota: notaDeTreino({ situacao: "CONTINGENCIA" }) }),
      );
    });
    await vender(usuario);

    expect(await screen.findByText(/emitida sem internet/)).toBeVisible();
  });

  it("servidor que não responde: para de perguntar, e diz onde acompanhar", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { usuario } = treino((falso) => {
      falso.responder(
        "GET /api/fiscal/notas/da-venda/:id",
        ...Array.from(
          { length: 11 },
          () => () => recusa(503, "FORA", "Servidor fora do ar."),
        ),
      );
    });
    await vender(usuario);
    await screen.findByText("Emitindo a nota de treino…");
    await act(() => vi.advanceTimersByTimeAsync(15_000));

    expect(screen.getByText(/A nota está demorando/)).toBeVisible();
  });

  it("🔑 na loja de verdade, a tela nem fala em nota", async () => {
    const { usuario, servidor } = montar();
    await vender(usuario);
    await screen.findByRole("region", { name: "Venda concluída" });
    await usuario.click(screen.getByRole("button", { name: /Caixa: sangria/ }));

    expect(screen.queryByText(/Notas fiscais/)).not.toBeInTheDocument();
    expect(screen.queryByText(/nota de treino/i)).not.toBeInTheDocument();
    expect(servidor.chamadas.some(({ caminho }) => caminho.includes("fiscal"))).toBe(
      false,
    );
  });
});

describe("as notas do caixa", () => {
  it("sem nota nenhuma, diz como aparece a primeira", async () => {
    const { usuario } = treino();
    const janela = await abrirNotas(usuario);

    expect(await within(janela).findByText(/Nenhuma nota ainda/)).toBeVisible();
    expect(within(janela).getByText(/Nenhuma vai para a Receita/)).toBeVisible();

    await usuario.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("mostra a situação de cada uma em português", async () => {
    const situacoes = [
      [{ situacao: "PENDENTE" }, "Enviando"],
      [{ situacao: "CONTINGENCIA" }, "esperando confirmação"],
      [{ situacao: "CANCELADO", vendaCancelada: true }, "Cancelada junto com a venda"],
      [
        { situacao: "AUTORIZADO", vendaCancelada: true, mensagem: "Passou o prazo." },
        "a nota ainda está valendo",
      ],
    ] as const;
    const { usuario } = treino((falso) => {
      falso.notas = situacoes.map(([dados], indice) =>
        notaDeTreino({ ...dados, id: ID(700 + indice) }),
      );
    });
    const janela = await abrirNotas(usuario);
    const linhas = await within(janela).findAllByRole("listitem");

    situacoes.forEach(([, texto], indice) => {
      expect(linhas[indice]).toHaveTextContent(texto);
    });
    expect(linhas[3]).toHaveTextContent("Passou o prazo.");
  });

  it("a lista se atualiza sozinha", async () => {
    const { usuario, servidor } = treino((falso) => {
      falso.notas = [notaDeTreino({ situacao: "PENDENTE" })];
    });
    const janela = await abrirNotas(usuario);
    await within(janela).findByText(/Enviando/);
    servidor.notas = [notaDeTreino()];

    expect(
      await within(janela).findByText(/Autorizada/, undefined, { timeout: 4000 }),
    ).toBeVisible();
  });

  it("servidor fora do ar: diz o que houve", async () => {
    const { usuario } = treino((falso) => {
      falso.responder("GET /api/fiscal/notas", () =>
        recusa(503, "FORA", "Servidor fora do ar."),
      );
    });
    const janela = await abrirNotas(usuario);

    expect(await within(janela).findByRole("alert")).toHaveTextContent(
      "Servidor fora do ar.",
    );
  });

  it("🔑 desligar a internet e ligar de novo", async () => {
    const { usuario, servidor } = treino();
    const janela = await abrirNotas(usuario);

    await usuario.click(
      await within(janela).findByRole("button", { name: "Desligar a internet" }),
    );
    expect(await within(janela).findByText(/desligada/)).toBeVisible();
    expect(servidor.internetLigada).toBe(false);

    await usuario.click(within(janela).getByRole("button", { name: "Ligar a internet" }));
    await within(janela).findByRole("button", { name: "Desligar a internet" });
    expect(servidor.internetLigada).toBe(true);
  });
});

describe("ver a nota", () => {
  async function abrirVenda(situacao: "AUTORIZADO" | "CONTINGENCIA" | "CANCELADO") {
    const montado = treino();
    await vender(montado.usuario);
    await screen.findByText(/Nota de treino 1 autorizada/);
    const { servidor, usuario } = montado;
    servidor.notas = servidor.notas.map((nota) => ({
      ...nota,
      situacao,
      protocolo: situacao === "CONTINGENCIA" ? undefined : nota.protocolo,
    }));
    const janela = await abrirNotas(usuario);
    await usuario.click(
      await within(janela).findByRole("button", { name: "Ver a nota" }),
    );

    return montado;
  }

  it("🔑 mostra itens, total, chave e protocolo — e que não vale", async () => {
    const { usuario } = await abrirVenda("AUTORIZADO");
    const nota = await screen.findByRole("article", { name: "Nota fiscal de treino" });

    expect(nota).toHaveTextContent("TREINAMENTO — SEM VALOR FISCAL");
    expect(nota).toHaveTextContent("12.345.678/0001-95");
    expect(nota).toHaveTextContent("R$ 9,90");
    expect(nota).toHaveTextContent("3526 1211 2223");
    expect(nota).toHaveTextContent("Protocolo: 135260000000001");

    await usuario.keyboard("{Escape}");
    expect(await screen.findByRole("dialog", { name: "Notas de treino" })).toBeVisible();
  });

  it("a emitida sem internet e a cancelada dizem isso no papel", async () => {
    await abrirVenda("CONTINGENCIA");

    expect(await screen.findByRole("article")).toHaveTextContent("Emitida sem internet");
    expect(screen.getByRole("article")).not.toHaveTextContent("Protocolo");
  });

  it("cancelada", async () => {
    await abrirVenda("CANCELADO");

    expect(await screen.findByRole("article")).toHaveTextContent("NOTA CANCELADA");
  });

  it("nota que não abre diz por quê", async () => {
    const { usuario } = treino((falso) => {
      falso.notas = [notaDeTreino()];
      falso.responder("GET /api/vendas/:id/comprovante", () =>
        recusa(503, "FORA", "Servidor fora do ar."),
      );
    });
    const janela = await abrirNotas(usuario);
    await usuario.click(
      await within(janela).findByRole("button", { name: "Ver a nota" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Servidor fora do ar.");
  });
});

describe("corrigir a nota recusada", () => {
  it("🔑 o gerente digita o NCM, e a nota vai de novo", async () => {
    const { usuario, servidor } = treino((falso) => {
      falso.notas = [RECUSADA];
    }, GERENTE);
    const janela = await abrirNotas(usuario);
    await usuario.click(await within(janela).findByRole("button", { name: "Corrigir" }));

    // Só o produto com falta, já com o foco no campo.
    const campo = await screen.findByLabelText(`NCM de ${BOLO.descricao}`);
    expect(campo).toHaveFocus();
    expect(screen.queryByLabelText(`NCM de ${REFRI.descricao}`)).not.toBeInTheDocument();

    await usuario.keyboard("19059090{Enter}");

    await waitFor(() => {
      expect(servidor.chamadasA("POST /api/fiscal/notas/:id/corrigir")[0]?.corpo).toEqual(
        {
          correcoes: [{ produtoId: BOLO.id, ncm: "19059090" }],
        },
      );
    });
    expect(await screen.findByText(/Autorizada/)).toBeVisible();
  });

  it("NCM que não existe: mostra todos os produtos, com o que têm", async () => {
    const { usuario, servidor } = treino((falso) => {
      falso.notas = [RECUSADA];
      falso.responder("GET /api/fiscal/notas/:id/produtos", () =>
        json(200, {
          itens: [
            {
              id: BOLO.id,
              descricao: BOLO.descricao,
              ncm: "9999.99.99",
              incompleto: false,
            },
            { id: REFRI.id, descricao: REFRI.descricao, incompleto: false },
          ],
        }),
      );
      falso.responder("POST /api/fiscal/notas/:id/corrigir", () =>
        recusa(400, "NCM_INVALIDO", "O NCM tem 8 números."),
      );
    }, GERENTE);
    const janela = await abrirNotas(usuario);
    await usuario.click(await within(janela).findByRole("button", { name: "Corrigir" }));

    expect(await screen.findByLabelText(`NCM de ${BOLO.descricao}`)).toHaveValue(
      "9999.99.99",
    );
    expect(screen.getByLabelText(`NCM de ${REFRI.descricao}`)).toHaveValue("");
    await usuario.click(
      screen.getByRole("button", { name: "Corrigir e enviar de novo" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("O NCM tem 8 números.");
    expect(servidor.chamadasA("POST /api/fiscal/notas/:id/corrigir")).toHaveLength(1);
  });

  it("produtos que não carregam: diz por quê, e não deixa enviar", async () => {
    const { usuario } = treino((falso) => {
      falso.notas = [RECUSADA];
      falso.responder("GET /api/fiscal/notas/:id/produtos", () =>
        recusa(503, "FORA", "Servidor fora do ar."),
      );
    }, GERENTE);
    const janela = await abrirNotas(usuario);
    await usuario.click(await within(janela).findByRole("button", { name: "Corrigir" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Servidor fora do ar.");
    expect(
      screen.getByRole("button", { name: "Corrigir e enviar de novo" }),
    ).toBeDisabled();
  });

  it("🔑 o operador não corrige: a tela diz quem chama, e ele pode reenviar", async () => {
    const { usuario, servidor } = treino((falso) => {
      falso.notas = [RECUSADA];
    });
    const janela = await abrirNotas(usuario);
    expect(await within(janela).findByText(/é o gerente/)).toBeVisible();
    expect(
      within(janela).queryByRole("button", { name: "Corrigir" }),
    ).not.toBeInTheDocument();

    servidor.responder("POST /api/fiscal/notas/:id/reenviar", () =>
      recusa(422, "NOTA_NAO_RECUSADA", "Só uma nota recusada pode ser enviada de novo."),
    );
    await usuario.click(within(janela).getByRole("button", { name: "Enviar de novo" }));

    expect(await within(janela).findByRole("alert")).toHaveTextContent(
      "Só uma nota recusada",
    );
  });
});
