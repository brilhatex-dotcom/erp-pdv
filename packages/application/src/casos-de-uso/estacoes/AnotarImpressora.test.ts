import { EstacaoDeCaixa, Identificador } from "@erp/domain";
import { describe, expect, it } from "vitest";

import { montarAmbiente } from "../../testes/dubles.js";
import { AnotarImpressora } from "./AnotarImpressora.js";

const AGORA = new Date("2026-12-26T12:00:00.000Z");
const ANA = Identificador.criar("018f3a2b-7c1d-7e4f-8a9b-000000000001").unwrap();
const CAIXA = Identificador.criar("018f3a2b-7c1d-7e4f-8a9b-000000000002").unwrap();

function montar() {
  const ambiente = montarAmbiente(AGORA);

  return {
    ...ambiente,
    anotar: new AnotarImpressora(
      ambiente.unitOfWork,
      ambiente.relogio,
      ambiente.geradorId,
    ),
  };
}

const BASE = { estacaoId: CAIXA, usuarioId: ANA, impressora: "TERMICA, no Windows" };

describe("anotar a impressora", () => {
  it("🔑 a gaveta aberta sem venda diz quem abriu e em que caixa", async () => {
    const sistema = montar();
    await sistema.estacoes.salvar(
      EstacaoDeCaixa.criar({ id: CAIXA, nome: "Caixa 2", criadaEm: AGORA }).unwrap(),
    );

    await sistema.anotar.executar({ ...BASE, ajuste: "TESTE_DA_GAVETA" });

    expect(sistema.auditoria.registros).toMatchObject([
      {
        acao: "GAVETA_ABERTA_NO_TESTE",
        usuarioId: ANA,
        entidadeId: CAIXA,
        ocorridoEm: AGORA,
        descricao: "Caixa 2: gaveta aberta no teste (TERMICA, no Windows)",
      },
    ]);
  });

  it("o caixa do próprio servidor não está na lista dos ligados", async () => {
    const sistema = montar();

    await sistema.anotar.executar({ ...BASE, ajuste: "ESCOLHA" });

    expect(sistema.auditoria.registros).toMatchObject([
      {
        acao: "IMPRESSORA_ESCOLHIDA",
        descricao: "Caixa do servidor: impressora trocada (TERMICA, no Windows)",
      },
    ]);
  });
});
