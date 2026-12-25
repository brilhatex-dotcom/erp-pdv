import { Identificador } from "@erp/domain";
import { beforeEach, describe, expect, it } from "vitest";

import { montarAmbiente } from "../../testes/dubles.js";

import { LigarEstacao } from "./LigarEstacao.js";

const AGORA = new Date("2026-12-25T12:00:00.000Z");
const ANA = Identificador.criar("018f3a2b-7c1d-7e4f-8a9b-000000000001").unwrap();

function montar() {
  const ambiente = montarAmbiente(AGORA);
  let sorteio = 0;

  return {
    ...ambiente,
    ligar: new LigarEstacao(ambiente.unitOfWork, ambiente.relogio, ambiente.geradorId, {
      novoCodigo: () => `ABCD-000${String((sorteio += 1))}`,
      novaCredencial: () => `chave-${String((sorteio += 1))}`,
      resumo: (segredo) => `resumo de ${segredo}`,
    }),
  };
}

let sistema: ReturnType<typeof montar>;

beforeEach(() => {
  sistema = montar();
});

const adicionar = async (nome = "Caixa 2") =>
  sistema.ligar.adicionar({ nome, usuarioId: ANA });

describe("adicionar um caixa", () => {
  it("🔑 devolve o código em claro uma vez, e guarda só o resumo", async () => {
    const { codigo, estacao, expiraEm } = (await adicionar()).unwrap();

    expect(codigo).toBe("ABCD-0001");
    expect(expiraEm).toEqual(new Date("2026-12-25T12:10:00.000Z"));
    const guardada = await sistema.estacoes.porId(estacao.id);
    expect(guardada?.codigo?.resumo).toBe("resumo de ABCD0001");
    expect(sistema.auditoria.registros).toMatchObject([
      { acao: "CODIGO_DE_CAIXA_GERADO", usuarioId: ANA, entidadeId: estacao.id },
    ]);
    // O registro é lido por gerente: o código não pode estar nele.
    expect(JSON.stringify(sistema.auditoria.registros)).not.toContain("ABCD");
  });

  it("🔑 recusa o nome que já existe, sem ligar para maiúscula nem acento", async () => {
    (await adicionar("Balcão")).unwrap();

    const repetido = await adicionar("balcao");

    expect(repetido.isErr() && repetido.error.codigo).toBe("CAIXA_JA_EXISTE");
  });

  it("recusa nome em branco", async () => {
    const semNome = await adicionar("  ");

    expect(semNome.isErr() && semNome.error.codigo).toBe("NOME_DE_CAIXA_INVALIDO");
  });
});

describe("ligar o computador", () => {
  it("🔑 o código digitado em minúscula e sem o traço serve", async () => {
    const { estacao } = (await adicionar()).unwrap();

    const ligada = (await sistema.ligar.ligar(" abcd0001 ")).unwrap();

    expect(ligada.estacao.id.equals(estacao.id)).toBe(true);
    expect(ligada.credencial).toBe("chave-2");
    expect(await sistema.estacoes.reconhecer("resumo de chave-2")).toBe(true);
    expect(sistema.auditoria.registros.at(-1)).toMatchObject({
      acao: "COMPUTADOR_LIGADO",
      descricao: "Computador ligado como Caixa 2",
    });
  });

  it("🔑 código errado, usado e vencido têm a mesma resposta", async () => {
    const { codigo } = (await adicionar()).unwrap();
    (await sistema.ligar.ligar(codigo)).unwrap();
    const vencido = (await adicionar("Caixa 3")).unwrap();
    sistema.relogio.avancar(10 * 60_000);

    for (const tentativa of ["ZZZZ-9999", codigo, vencido.codigo, ""]) {
      const resultado = await sistema.ligar.ligar(tentativa);
      expect(resultado.isErr() && resultado.error.codigo).toBe(
        "CODIGO_DE_LIGACAO_INVALIDO",
      );
    }
  });
});

describe("trocar e desligar", () => {
  it("🔑 o código novo liga outro computador no mesmo caixa", async () => {
    const { codigo, estacao } = (await adicionar()).unwrap();
    const antiga = (await sistema.ligar.ligar(codigo)).unwrap();

    const novo = (
      await sistema.ligar.novoCodigo({ id: estacao.id, usuarioId: ANA })
    ).unwrap();
    const nova = (await sistema.ligar.ligar(novo.codigo)).unwrap();

    expect(nova.estacao.id.equals(estacao.id)).toBe(true);
    expect(await sistema.estacoes.reconhecer(`resumo de ${antiga.credencial}`)).toBe(
      false,
    );
    expect(await sistema.estacoes.reconhecer(`resumo de ${nova.credencial}`)).toBe(true);
  });

  it("🔑 desligar mata a chave na hora, e diz quem mandou", async () => {
    const { codigo, estacao } = (await adicionar()).unwrap();
    const { credencial } = (await sistema.ligar.ligar(codigo)).unwrap();

    const desligada = await sistema.ligar.desligar({ id: estacao.id, usuarioId: ANA });

    expect(desligada.unwrap().situacao).toBe("DESLIGADA");
    expect(await sistema.estacoes.reconhecer(`resumo de ${credencial}`)).toBe(false);
    expect(sistema.auditoria.registros.at(-1)).toMatchObject({
      acao: "COMPUTADOR_DESLIGADO",
      usuarioId: ANA,
    });
  });

  it("não faz nada com um caixa que não existe", async () => {
    const alvo = { id: ANA, usuarioId: ANA };

    for (const resultado of [
      await sistema.ligar.novoCodigo(alvo),
      await sistema.ligar.desligar(alvo),
    ]) {
      expect(resultado.isErr() && resultado.error.codigo).toBe("CAIXA_NAO_ENCONTRADO");
    }
  });
});
