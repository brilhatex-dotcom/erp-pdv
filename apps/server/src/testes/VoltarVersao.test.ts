import type { CopiaGuardada } from "@erp/application";
import { err, ErroRegraNegocio, ok } from "@erp/domain";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  abrirInstalacao,
  migracoesDoPrograma,
  retirarMigracoesAlem,
} from "../atualizacao/instalacao.js";
import type { Terminal } from "../terminal/Terminal.js";
import { voltarVersao } from "../terminal/voltarVersao.js";

/** A pasta e a conversa de quem troca a versão. As regras têm teste na aplicação. */

let raiz: string;

beforeEach(async () => {
  raiz = await mkdtemp(join(tmpdir(), "erp-versao-"));
  await mkdir(join(raiz, "servidor"));
  return () => rm(raiz, { recursive: true, force: true });
});

describe("a instalação de qualquer versão", () => {
  const BANCO = "DATABASE_URL=postgresql://erp:x@127.0.0.1:1/erp_pdv\n";
  const gravar = (env: string) => writeFile(join(raiz, "servidor", ".env"), env);

  it("🔑 abre com o .env antigo, que não tem as variáveis de hoje", async () => {
    await gravar(BANCO);

    const { pasta } = await abrirInstalacao(raiz, join(raiz, "backup"));

    expect(await pasta.listar()).toEqual([]);
  });

  it("a pasta das cópias e as ferramentas configuradas valem mais", async () => {
    await gravar(
      `${BANCO}PASTA_COPIAS=${join(raiz, "minhas")}\nPASTA_BINARIOS_POSTGRES=${raiz}\n`,
    );

    const { banco } = await abrirInstalacao(raiz);
    const gerada = await banco.gerar();

    // As ferramentas não estão ali: o que se prova é onde foram procuradas.
    expect(gerada.isErr() && String(gerada.error.detalhes?.["causa"])).toContain(raiz);
    expect(await migracoesDoPrograma(join(raiz, "minhas"))).toEqual([".em-andamento"]);
  });

  it("🔑 sem dizer onde está o banco, não segue", async () => {
    await gravar(`PASTA_COPIAS=${raiz}\n`);
    await expect(abrirInstalacao(raiz)).rejects.toThrow("onde estão o banco");

    await gravar(BANCO);
    await expect(abrirInstalacao(raiz)).rejects.toThrow("onde estão o banco");
  });
});

it("🔑 só as migrações da versão nova saem do programa", async () => {
  for (const nome of ["20260801_inicial", "20261016_balcao", "20261224_nova"]) {
    await mkdir(join(raiz, "m", nome), { recursive: true });
  }
  await writeFile(join(raiz, "m", "migration_lock.toml"), "");
  const pasta = join(raiz, "m");

  await retirarMigracoesAlem(pasta, ["20260801_inicial", "20261016_balcao"]);

  expect(await migracoesDoPrograma(pasta)).toEqual([
    "20260801_inicial",
    "20261016_balcao",
  ]);
});

describe("a conversa", () => {
  const COPIAS: readonly CopiaGuardada[] = ["nova", "velha"].map((nome, posicao) => ({
    nome: `${nome}.dump`,
    criadaEm: new Date(2026, 11, 24 - posicao, 15, 30),
    origem: "ANTES_DE_ATUALIZAR",
    tamanhoBytes: 3 * 1024 * 1024,
    sha256: "a".repeat(64),
    prova: { restaurou: false, motivo: "não usada aqui" },
  }));

  function conversa(
    respostas: readonly (string | undefined)[],
    copias: readonly CopiaGuardada[] = COPIAS,
  ) {
    const fila = [...respostas];
    const linhas: string[] = [];
    const terminal: Terminal = {
      escrever: (texto) => linhas.push(texto),
      perguntar: (texto) => {
        linhas.push(texto);
        return Promise.resolve(fila.shift());
      },
    };
    const acao = {
      copias: () => Promise.resolve(copias),
      executar: vi.fn<(nome: string) => ReturnType<typeof trocar>>(trocar),
    };
    function trocar() {
      return Promise.resolve(
        falha === undefined ? ok<readonly string[]>(["20260801_inicial"]) : err(falha),
      );
    }
    let falha: ErroRegraNegocio | undefined;

    return {
      acao,
      falhar: (erro: ErroRegraNegocio) => (falha = erro),
      rodar: () => voltarVersao(terminal, acao),
      tela: () => linhas.join("\n"),
    };
  }

  it("🔑 mostra as cópias, confirma e manda executar o instalador anterior", async () => {
    const { acao, rodar, tela } = conversa(["2", "voltar"]);

    expect(await rodar()).toEqual(["20260801_inicial"]);

    expect(acao.executar).toHaveBeenCalledWith("velha.dump");
    expect(tela()).toContain("1 — 24/12/2026, 15:30, 3,0 MB");
    expect(tela()).toContain("O banco volta a ser o de 23/12/2026, 15:30");
    expect(tela()).toContain("execute agora o instalador da versão ANTERIOR");
  });

  it("o número fora da lista repete a pergunta", async () => {
    const { acao, rodar, tela } = conversa(["0", "x", "3", "1", "VOLTAR"]);

    await rodar();

    expect(acao.executar).toHaveBeenCalledWith("nova.dump");
    expect(tela().match(/não está na lista/g)).toHaveLength(3);
  });

  it.each([
    ["na lista", [undefined]],
    ["na confirmação", ["1", undefined]],
    ["com outra palavra", ["1", "sim"]],
  ])("🔑 desistir %s não altera nada", async (_onde, respostas) => {
    const { acao, rodar, tela } = conversa(respostas);

    expect(await rodar()).toBeUndefined();

    expect(acao.executar).not.toHaveBeenCalled();
    expect(tela()).toContain("Nada foi alterado.");
  });

  it("sem cópia de antes de atualizar, diz isso", async () => {
    const { rodar, tela } = conversa([], []);

    expect(await rodar()).toBeUndefined();
    expect(tela()).toContain("Não há cópia feita antes de uma atualização");
  });

  it("🔑 a recusa aparece com o motivo", async () => {
    const { falhar, rodar, tela } = conversa(["1", "VOLTAR"]);
    falhar(new ErroRegraNegocio("SISTEMA_NO_AR", "Pare o serviço."));

    expect(await rodar()).toBeUndefined();
    expect(tela()).toContain("Nada foi trocado. Pare o serviço.");
  });
});
