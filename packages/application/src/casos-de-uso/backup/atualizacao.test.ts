import { err, ErroRegraNegocio } from "@erp/domain";
import { beforeEach, describe, expect, it } from "vitest";

import { montarCopias, RESUMO } from "../../testes/backup.js";
import { CopiarAntesDeAtualizar, VoltarVersao } from "./atualizacao.js";

/**
 * A troca de versão, com o banco e o disco de mentira. O que se verifica é
 * quando a cópia é exigida, e que nada é trocado sem um caminho de volta.
 */

const VERSAO_NOVA = [...RESUMO.migracoes, "20261224_nova"];

let balcao: ReturnType<typeof montarCopias>;
let copiar: CopiarAntesDeAtualizar;
let voltar: VoltarVersao;

beforeEach(() => {
  balcao = montarCopias();
  const { ferramenta, pasta, ambiente } = balcao;
  copiar = new CopiarAntesDeAtualizar(ferramenta, pasta, ambiente.relogio);
  voltar = new VoltarVersao(ferramenta, pasta, ambiente.relogio);
});

describe("copiar antes de atualizar", () => {
  it("🔑 com migração a aplicar, copia e confere", async () => {
    const copia = (await copiar.executar(VERSAO_NOVA)).unwrap();

    expect(copia).toMatchObject({
      origem: "ANTES_DE_ATUALIZAR",
      prova: { restaurou: true },
    });
    expect(balcao.pasta.copias.size).toBe(1);
  });

  it("🔑 reinstalar a mesma versão não exige cópia: o banco não muda", async () => {
    balcao.ferramenta.falharAoGerar();

    expect((await copiar.executar(RESUMO.migracoes)).unwrap()).toBeUndefined();
  });

  it("o banco ainda vazio, de uma instalação que parou no começo, não tem o que copiar", async () => {
    balcao.ferramenta.aplicadas = [];

    expect((await copiar.executar(VERSAO_NOVA)).unwrap()).toBeUndefined();
    expect(balcao.ferramenta.geradas).toBe(0);
  });

  it("🔑 a cópia que não sai é falha: a atualização não pode seguir", async () => {
    balcao.ferramenta.falharAoGerar();

    const resultado = await copiar.executar(VERSAO_NOVA);

    expect(resultado.isErr() && resultado.error.codigo).toBe("BACKUP_FALHOU");
  });

  it("🔑 a cópia que não restaura também", async () => {
    balcao.ferramenta.provaPadrao = { restaurou: false, motivo: "truncada" };

    const resultado = await copiar.executar(VERSAO_NOVA);

    expect(resultado.isErr() && resultado.error.codigo).toBe("COPIA_NAO_RESTAURA");
  });
});

describe("voltar para a versão anterior", () => {
  async function atualizada(): Promise<string> {
    const copia = (await copiar.executar(VERSAO_NOVA)).unwrap();
    return copia?.nome ?? "";
  }

  it("🔑 oferece só as cópias de antes de atualizar que restauram, a mais nova primeiro", async () => {
    const primeira = await atualizada();
    balcao.ambiente.relogio.avancar(60_000);
    const segunda = await atualizada();
    balcao.ambiente.relogio.avancar(60_000);
    await balcao.fazer.executar({ origem: "AUTOMATICA" });
    balcao.ferramenta.provaPadrao = { restaurou: false, motivo: "truncada" };
    balcao.ambiente.relogio.avancar(60_000);
    await copiar.executar(VERSAO_NOVA);

    expect((await voltar.copias()).map((copia) => copia.nome)).toEqual([
      segunda,
      primeira,
    ]);
  });

  it("🔑 guarda o banco de agora, troca, e diz a que versão ele voltou", async () => {
    const nome = await atualizada();
    balcao.ambiente.relogio.avancar(60_000);

    const migracoes = (await voltar.executar(nome)).unwrap();

    expect(migracoes).toEqual(RESUMO.migracoes);
    expect(balcao.ferramenta.substituidas).toEqual([`/copias/${nome}`]);
    expect([...balcao.pasta.copias.values()].map((copia) => copia.origem)).toEqual([
      "ANTES_DE_ATUALIZAR",
      "ANTES_DE_RESTAURAR",
    ]);
  });

  it("🔑 com o sistema no ar, não troca nada", async () => {
    const nome = await atualizada();
    balcao.ferramenta.conexoes = 1;

    const resultado = await voltar.executar(nome);

    expect(resultado.isErr() && resultado.error.codigo).toBe("SISTEMA_NO_AR");
    expect(balcao.ferramenta.substituidas).toEqual([]);
  });

  it("a cópia que saiu da pasta é recusada", async () => {
    const resultado = await voltar.executar("sumiu.dump");

    expect(resultado.isErr() && resultado.error.codigo).toBe("COPIA_NAO_ENCONTRADA");
  });

  it("🔑 a cópia que estragou depois de guardada é recusada", async () => {
    const nome = await atualizada();
    balcao.ferramenta.provaPadrao = { restaurou: false, motivo: "truncada" };

    const resultado = await voltar.executar(nome);

    expect(resultado.isErr() && resultado.error.codigo).toBe("COPIA_NAO_RESTAURA");
    expect(balcao.ferramenta.substituidas).toEqual([]);
  });

  it("🔑 sem conseguir guardar o banco de agora, não troca", async () => {
    const nome = await atualizada();
    balcao.ferramenta.falharAoGerar();

    expect((await voltar.executar(nome)).isErr()).toBe(true);
    expect(balcao.ferramenta.substituidas).toEqual([]);
  });

  it("a troca que falha é dita como falha", async () => {
    const nome = await atualizada();
    balcao.ferramenta.resultadoDaSubstituicao = err(
      new ErroRegraNegocio("RESTAURACAO_FALHOU", "O banco continua como estava."),
    );

    const resultado = await voltar.executar(nome);

    expect(resultado.isErr() && resultado.error.codigo).toBe("RESTAURACAO_FALHOU");
  });
});
