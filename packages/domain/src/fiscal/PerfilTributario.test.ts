import { describe, expect, it } from "vitest";

import { Identificador } from "../shared/Identificador.js";
import type { Result } from "../shared/Result.js";
import { CEST, NCM } from "./codigos.js";
import { pendenciasFiscais } from "./DadosFiscaisDoProduto.js";
import {
  type ContextoFiscal,
  type DadosPerfilTributario,
  PerfilTributario,
} from "./PerfilTributario.js";

function erroDe<E>(resultado: Result<unknown, E>): E {
  if (resultado.isOk()) throw new Error("era para falhar");
  return resultado.error;
}

const ID = Identificador.criar("018f3a2b-7c1d-7e4f-8a9b-1c2d3e4f5a6b").unwrap();
const SIMPLES: ContextoFiscal = { regime: "SIMPLES_NACIONAL", dia: "2026-12-26" };
const MEI: ContextoFiscal = { regime: "MEI", dia: "2026-12-26" };

const REVENDA: DadosPerfilTributario = {
  nome: "Revenda comum",
  situacaoIcms: "102",
  natureza: "5102",
};
const SUBSTITUICAO: DadosPerfilTributario = {
  nome: "Imposto já pago",
  situacaoIcms: "500",
  natureza: "5405",
};

function perfil(dados = REVENDA): PerfilTributario {
  return PerfilTributario.criar(ID, dados, SIMPLES).unwrap();
}

function codigos(dados: Partial<DadosPerfilTributario>, contexto = SIMPLES): string[] {
  return erroDe(PerfilTributario.criar(ID, { ...REVENDA, ...dados }, contexto)).map(
    (erro) => erro.codigo,
  );
}

describe("PerfilTributario", () => {
  it("guarda a regra com o nome limpo", () => {
    const criado = perfil({
      ...REVENDA,
      nome: "  Água e Refrigerante ",
      classificacaoReforma: "000.001",
    });

    expect(criado.nome).toBe("Água e Refrigerante");
    expect(criado.nomeBusca).toBe("agua e refrigerante");
    expect(criado.classificacaoReforma).toBe("000001");
    expect(criado.ativo).toBe(true);
  });

  it("🔑 recusa a combinação que faria a nota voltar", () => {
    expect(codigos({ natureza: "5405" })).toEqual(["PERFIL_COMBINACAO_RECUSADA"]);
    expect(codigos({ situacaoIcms: "500" }, MEI)).toEqual(["PERFIL_COMBINACAO_RECUSADA"]);
  });

  it("devolve todos os erros de uma vez", () => {
    expect(codigos({ nome: " ", natureza: "5405", classificacaoReforma: "12" })).toEqual([
      "PERFIL_NOME_VAZIO",
      "PERFIL_COMBINACAO_RECUSADA",
      "PERFIL_CLASSIFICACAO_INVALIDA",
    ]);
    expect(codigos({ nome: "x".repeat(61) })).toEqual(["PERFIL_NOME_LONGO"]);
  });

  it("altera por inteiro, e a alteração recusada não muda nada", () => {
    const atual = perfil();

    expect(atual.alterar({ ...REVENDA, natureza: "5405" }, SIMPLES).isErr()).toBe(true);
    expect(atual.natureza).toBe("5102");

    atual.alterar({ ...SUBSTITUICAO, ativo: false }, SIMPLES).unwrap();
    expect(atual.situacaoIcms).toBe("500");
    expect(atual.ativo).toBe(false);

    atual.alterar(REVENDA, SIMPLES).unwrap();
    expect(atual.ativo).toBe(true);
  });

  it("🔑 a loja que virou MEI fica sabendo que a regra antiga não serve mais", () => {
    const antigo = PerfilTributario.reconstituir(ID, SUBSTITUICAO);

    expect(antigo.serveEm(SIMPLES)).toBe(true);
    expect(antigo.serveEm(MEI)).toBe(false);
  });
});

describe("o que falta no produto", () => {
  const ncm = NCM.criar("22021000").unwrap();
  const cest = CEST.criar("0301100").unwrap();

  it("nada, quando está completo", () => {
    expect(pendenciasFiscais({ ncm }, perfil(), SIMPLES)).toEqual([]);
    expect(pendenciasFiscais({ ncm, cest }, perfil(SUBSTITUICAO), SIMPLES)).toEqual([]);
  });

  it("produto recém-cadastrado não tem NCM nem regra", () => {
    expect(pendenciasFiscais({}, undefined, SIMPLES)).toEqual(["SEM_NCM", "SEM_REGRA"]);
  });

  it("substituição tributária sem CEST é apontada", () => {
    expect(pendenciasFiscais({ ncm }, perfil(SUBSTITUICAO), SIMPLES)).toEqual([
      "SEM_CEST",
    ]);
  });

  it("regra desativada ou fora do regime conta como falta", () => {
    const desativado = PerfilTributario.reconstituir(ID, { ...REVENDA, ativo: false });

    expect(pendenciasFiscais({ ncm }, desativado, SIMPLES)).toEqual(["REGRA_NAO_SERVE"]);
    expect(pendenciasFiscais({ ncm, cest }, perfil(SUBSTITUICAO), MEI)).toEqual([
      "REGRA_NAO_SERVE",
    ]);
  });
});
