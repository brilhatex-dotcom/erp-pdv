import { describe, expect, it } from "vitest";

import { type DadosEmpresa, Empresa } from "../cadastros/Empresa.js";
import { Identificador } from "../shared/Identificador.js";
import type { Result } from "../shared/Result.js";
import { CNPJ } from "../valores/CNPJ.js";
import { Endereco } from "../valores/Endereco.js";
import { InscricaoEstadual } from "../valores/InscricaoEstadual.js";
import { ConfiguracaoFiscal } from "./ConfiguracaoFiscal.js";

function erroDe<E>(resultado: Result<unknown, E>): E {
  if (resultado.isOk()) throw new Error("era para falhar");
  return resultado.error;
}

const ID = Identificador.criar("018f3a2b-7c1d-7e4f-8a9b-1c2d3ea00001").unwrap();

function empresa(sobrescritas: Partial<DadosEmpresa> = {}): Empresa {
  return Empresa.criar({
    id: ID,
    razaoSocial: "Mercadinho Bom Preço Ltda",
    cnpj: CNPJ.criar("11222333000181").unwrap(),
    inscricaoEstadual: InscricaoEstadual.criar("110042490114").unwrap(),
    regimeTributario: "SIMPLES_NACIONAL",
    endereco: Endereco.criar({
      logradouro: "Rua das Flores",
      numero: "120",
      bairro: "Centro",
      municipio: "Campinas",
      uf: "SP",
      cep: "13010-000",
    }).unwrap(),
    ...sobrescritas,
  }).unwrap();
}

describe("ConfiguracaoFiscal", () => {
  it("🔑 nasce desligada (ADR-0016)", () => {
    expect(ConfiguracaoFiscal.desligada(ID).ativo).toBe(false);
  });

  it("liga com a empresa pronta, e desliga sempre", () => {
    const configuracao = ConfiguracaoFiscal.desligada(ID);

    configuracao.ligar(empresa()).unwrap();
    expect(configuracao.ativo).toBe(true);

    configuracao.desligar();
    expect(configuracao.ativo).toBe(false);
  });

  it.each([
    ["FISCAL_SEM_EMPRESA", undefined],
    ["FISCAL_REGIME_NAO_ATENDIDO", empresa({ regimeTributario: "REGIME_NORMAL" })],
    ["FISCAL_SEM_INSCRICAO", empresa({ inscricaoEstadual: undefined })],
  ])("não liga: %s", (codigo, cadastro) => {
    const configuracao = ConfiguracaoFiscal.desligada(ID);

    expect(erroDe(configuracao.ligar(cadastro)).codigo).toBe(codigo);
    expect(configuracao.ativo).toBe(false);
  });

  it("MEI liga sem inscrição estadual", () => {
    const mei = empresa({ regimeTributario: "MEI", inscricaoEstadual: undefined });

    expect(ConfiguracaoFiscal.desligada(ID).ligar(mei).isOk()).toBe(true);
  });

  it("volta do banco como estava", () => {
    expect(ConfiguracaoFiscal.reconstituir(ID, true).ativo).toBe(true);
  });
});
