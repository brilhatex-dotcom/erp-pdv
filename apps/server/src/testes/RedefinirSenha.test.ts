import { PassThrough } from "node:stream";

import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Container } from "../composicao/container.js";
import { redefinirSenha } from "../terminal/redefinirSenha.js";
import { type EntradaDeTeclado, TerminalDoConsole } from "../terminal/Terminal.js";
import {
  cadastrarUsuario,
  limparBanco,
  montarServidorDeTeste,
  prepararBanco,
} from "./apoio.js";

const ANTIGA = "cavalo bateria grampo";
const NOVA = "girafa violino janela";

/** Um console de mentira: as teclas entram por um lado, a tela sai pelo outro. */
function consoleFalso(interativo = true) {
  const teclado = new PassThrough();
  const tela = new PassThrough();
  const modos: boolean[] = [];
  let texto = "";
  tela.on("data", (pedaco: Buffer) => (texto += pedaco.toString()));

  const entrada: EntradaDeTeclado = Object.assign(teclado, {
    isTTY: interativo,
    setRawMode: (ligado: boolean) => modos.push(ligado),
  });

  return {
    teclado,
    modos,
    terminal: new TerminalDoConsole(entrada, tela),
    texto: () => texto,
  };
}

describe("o terminal", () => {
  it("🔑 a senha aparece como asteriscos, e nunca em claro", async () => {
    const { teclado, terminal, texto, modos } = consoleFalso();

    teclado.write("abc\r");

    expect(await terminal.perguntar("Senha: ", { oculto: true })).toBe("abc");
    expect(texto()).toBe("Senha: ***\n");
    // Devolve o teclado ao Windows no fim.
    expect(modos).toEqual([true, false]);
  });

  it("apaga, ignora setas e aceita acento", async () => {
    const { teclado, terminal, texto } = consoleFalso();

    teclado.write("\bação\u001b[D\u001bOPx\u007f\t!\r");

    expect(await terminal.perguntar("? ")).toBe("ação!");
    expect(texto()).toBe("? açãox\b \b!\n");
  });

  it("espera a tecla que ainda não veio", async () => {
    const { teclado, terminal } = consoleFalso();
    const resposta = terminal.perguntar("? ");

    teclado.write("o");
    await new Promise((resolver) => setTimeout(resolver, 5));
    teclado.write("i\r");

    expect(await resposta).toBe("oi");
  });

  it("várias respostas de uma vez, com o Enter de dois caracteres do Windows", async () => {
    const { teclado, terminal, texto, modos } = consoleFalso(false);

    teclado.end("um\r\ndois\r\n\r\n");

    expect(await terminal.perguntar("1? ")).toBe("um");
    expect(await terminal.perguntar("2? ")).toBe("dois");
    expect(await terminal.perguntar("3? ")).toBe("");
    // A entrada acabou: é desistência, e não espera eterna.
    expect(await terminal.perguntar("4? ")).toBeUndefined();
    // Fora de um teclado não há o que repetir na tela.
    expect(texto()).toBe("1? \n2? \n3? \n4? \n");
    expect(modos).toEqual([]);
  });

  it("Ctrl+C é desistência", async () => {
    const { teclado, terminal } = consoleFalso();
    teclado.write("abc\u0003");

    expect(await terminal.perguntar("? ")).toBeUndefined();
  });
});

describe("redefinir a senha no computador do servidor", () => {
  let servidor: FastifyInstance;
  let container: Container;

  beforeAll(async () => {
    prepararBanco();
    ({ servidor, container } = await montarServidorDeTeste());
  });

  afterAll(async () => {
    await servidor.close();
    await container.encerrar();
  });

  beforeEach(async () => {
    await limparBanco(container);
  });

  async function comAdministrador(): Promise<void> {
    await cadastrarUsuario(container, {
      matricula: "7",
      nome: "Ana Dona",
      papel: "ADMIN",
      pin: "419273",
      senha: ANTIGA,
    });
  }

  async function responder(...respostas: readonly string[]) {
    const { teclado, terminal, texto } = consoleFalso();
    teclado.end(respostas.map((resposta) => `${resposta}\r`).join(""));

    return {
      trocou: await redefinirSenha(terminal, container.redefinirSenhaDoAdministrador),
      tela: texto(),
    };
  }

  async function entrar(
    segredo: string,
    contexto: "PDV" | "RETAGUARDA" = "RETAGUARDA",
  ): Promise<number> {
    const resposta = await servidor.inject({
      method: "POST",
      url: "/api/acesso/login",
      payload: {
        matricula: "7",
        segredo,
        contexto,
        dispositivoId: "018f3a2b-7c1d-7e4f-8a9b-1c2d3e9000aa",
      },
    });
    return resposta.statusCode;
  }

  it("🔑 quem estava trancado fora entra com a senha nova", async () => {
    await comAdministrador();
    // Tentou até ser bloqueado, como todo mundo que esquece.
    for (let vez = 0; vez < 5; vez += 1) await entrar("não era essa senha");
    expect(await entrar(ANTIGA)).not.toBe(200);

    const { trocou, tela } = await responder("7", NOVA, NOVA, "");

    expect(trocou).toBe(true);
    expect(tela).toContain("Matrícula 7 — Ana Dona");
    expect(tela).toContain("entre com a matrícula 7 e a senha nova");
    expect(tela).not.toContain(NOVA);
    expect(await entrar(NOVA)).toBe(200);
    expect(await entrar(ANTIGA)).toBe(401);
    expect(await entrar("419273", "PDV")).toBe(200);
  });

  it("troca o PIN na mesma conversa, e registra na auditoria", async () => {
    await comAdministrador();
    await container.prisma.usuario.updateMany({ data: { hashPin: null } });

    const { trocou, tela } = await responder("7", NOVA, NOVA, "860412", "860412");

    expect(trocou).toBe(true);
    expect(tela).toContain("Se esta pessoa não usa o Caixa");
    expect(tela).toContain("o PIN novo");
    expect(await entrar("860412", "PDV")).toBe(200);
    expect(
      await container.prisma.registroAuditoria.findFirst({
        where: { acao: "SENHA_REDEFINIDA_NO_SERVIDOR" },
      }),
    ).toMatchObject({ usuarioId: null });
  });

  it("errar só repete a pergunta", async () => {
    await comAdministrador();

    const { trocou, tela } = await responder(
      "99",
      "7",
      "curta",
      NOVA,
      "outra coisa qualquer",
      NOVA,
      NOVA,
      "123456",
      "860412",
      "860413",
      "860412",
      "860412",
    );

    expect(trocou).toBe(true);
    expect(tela).toContain("não está na lista");
    expect(tela).toContain("pelo menos 12 caracteres");
    expect(tela).toContain("As duas não são iguais");
    expect(tela).toContain("menos óbvio");
    expect(tela).toContain("Os dois não são iguais");
  });

  it.each([
    ["na matrícula", []],
    ["na senha", ["7"]],
    ["na repetição", ["7", NOVA]],
    ["no PIN", ["7", NOVA, NOVA]],
    ["na repetição do PIN", ["7", NOVA, NOVA, "860412"]],
  ])("🔑 desistir %s não altera nada", async (_onde, respostas) => {
    await comAdministrador();

    const { trocou, tela } = await responder(...respostas);

    expect(trocou).toBe(false);
    expect(tela).toContain("Nada foi alterado.");
    expect(await entrar(ANTIGA)).toBe(200);
  });

  it("instalação sem ninguém aponta para a retaguarda", async () => {
    const { trocou, tela } = await responder();

    expect(trocou).toBe(false);
    expect(tela).toContain("Ninguém está cadastrado ainda");
  });

  it("recusa na hora de gravar é dita, e não vira sucesso", async () => {
    await comAdministrador();
    const { teclado, terminal, texto } = consoleFalso();
    teclado.end(["7", NOVA, NOVA, ""].map((linha) => `${linha}\r`).join(""));
    const caso = container.redefinirSenhaDoAdministrador;

    const trocou = await redefinirSenha(terminal, {
      administradores: () => caso.administradores(),
      // Desativada por outra pessoa enquanto a senha era digitada.
      executar: async (entrada) => {
        await container.prisma.usuario.updateMany({ data: { ativo: false } });
        return caso.executar(entrada);
      },
    });

    expect(trocou).toBe(false);
    expect(texto()).toContain("A senha NÃO foi trocada");
  });
});
