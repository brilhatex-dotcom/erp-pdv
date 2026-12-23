import { SessaoCaixa } from "@erp/domain";
import { beforeEach, describe, expect, it } from "vitest";

import {
  AGORA,
  type Balcao,
  ESTACAO,
  montarBalcao,
  OPERADOR,
  OUTRA_ESTACAO,
  quantidade,
  reais,
  REFRI,
} from "../../testes/balcao.js";
import {
  type EntradaImportarVendaOffline,
  ImportarVendaOffline,
} from "./ImportarVendaOffline.js";

/**
 * A venda sem conexão já aconteceu. O que se confere aqui é que ela entra como
 * foi — preço, hora e quem vendeu —, uma vez só, e que não deixa para trás a
 * metade que tinha ficado aberta no servidor.
 */

let balcao: Balcao;
let importar: ImportarVendaOffline;

const NA_HORA = new Date(AGORA.getTime() - 60 * 60_000);

beforeEach(() => {
  balcao = montarBalcao();
  importar = new ImportarVendaOffline(
    balcao.unitOfWork,
    balcao.geradorId,
    balcao.relogio,
    balcao.autorizar,
  );
});

function venda(
  extras: Partial<EntradaImportarVendaOffline> = {},
): EntradaImportarVendaOffline {
  return {
    chave: "estacao-1-venda-0001",
    estacaoId: ESTACAO,
    operadorId: OPERADOR,
    registradaEm: NA_HORA,
    itens: [{ codigo: "REF001" }],
    pagamentos: [{ forma: "DINHEIRO", valor: reais("9,90") }],
    ...extras,
  };
}

async function gravada(entrada: EntradaImportarVendaOffline) {
  const saida = (await importar.executar(entrada)).unwrap();
  const registrada = await balcao.vendas.porId(saida.vendaId);
  if (registrada === undefined) throw new Error("a venda não foi gravada");

  return { ...saida, registrada };
}

describe("Como a venda entra", () => {
  it("🔑 com o preço cobrado, na hora da venda", async () => {
    const { registrada, jaExistia } = await gravada(
      venda({
        itens: [{ codigo: "REF001", precoCobrado: reais("8,00") }],
        pagamentos: [{ forma: "DINHEIRO", valor: reais("8,00") }],
      }),
    );

    expect(jaExistia).toBe(false);
    expect(registrada.total.formatar()).toBe("R$ 8,00");
    expect(registrada.finalizadaEm).toEqual(NA_HORA);
    expect(registrada.operadorId.equals(OPERADOR)).toBe(true);
  });

  it("🔑 estação com o relógio adiantado não lança a venda no futuro", async () => {
    const { registrada } = await gravada(
      venda({ registradaEm: new Date(AGORA.getTime() + 86_400_000) }),
    );

    expect(registrada.finalizadaEm).toEqual(AGORA);
  });

  it("🔑 o produto é o que a estação vendeu, e não o que o código acha agora", async () => {
    const { registrada } = await gravada(
      venda({
        itens: [
          { codigo: "BOL001", produtoId: REFRI, quantidade: quantidade("2", "UN") },
        ],
        pagamentos: [{ forma: "DINHEIRO", valor: reais("19,80") }],
      }),
    );

    expect(registrada.itens[0]?.produtoId.equals(REFRI)).toBe(true);
  });

  it("produto apagado do cadastro volta a ser procurado pelo código", async () => {
    const { registrada } = await gravada(
      venda({
        itens: [
          { codigo: "REF001", produtoId: OPERADOR, quantidade: quantidade("1", "UN") },
        ],
      }),
    );

    expect(registrada.itens[0]?.produtoId.equals(REFRI)).toBe(true);
  });

  it("🔑 reenviar devolve a mesma venda", async () => {
    const primeira = await gravada(venda());
    const segunda = await gravada(venda());

    expect(segunda.jaExistia).toBe(true);
    expect(segunda.vendaId.equals(primeira.vendaId)).toBe(true);
  });
});

describe("Recusas", () => {
  it.each([
    ["CAIXA_FECHADO", { estacaoId: OUTRA_ESTACAO }],
    ["OPERADOR_NAO_ENCONTRADO", { operadorId: REFRI }],
    ["PRODUTO_NAO_ENCONTRADO", { itens: [{ codigo: "SUMIU" }] }],
    [
      "PAGAMENTO_ACIMA_DO_RESTANTE",
      { pagamentos: [{ forma: "PIX" as const, valor: reais("50,00") }] },
    ],
  ])("%s desfaz tudo e não marca como importada", async (codigo, extras) => {
    const recusada = await importar.executar(venda(extras));

    expect(recusada.isErr() && recusada.error.codigo).toBe(codigo);
    expect(balcao.unitOfWork.desfeitas).toBe(1);
    expect(balcao.vendasImportadas.itens.size).toBe(0);
  });

  it("paga a menos não conclui", async () => {
    const recusada = await importar.executar(
      venda({ pagamentos: [{ forma: "DINHEIRO", valor: reais("1,00") }] }),
    );

    expect(recusada.isErr()).toBe(true);
    expect(balcao.vendasImportadas.itens.size).toBe(0);
  });
});

describe("A venda que tinha começado no servidor", () => {
  it("🔑 a metade que ficou aberta sai de cena", async () => {
    // Aberta, ela voltaria sozinha para a tela do caixa e seria cobrada de novo.
    const aberta = await balcao.vendaCom("REF001");

    const { registrada } = await gravada(venda({ continuaDe: aberta.id }));

    expect(registrada.id.equals(aberta.id)).toBe(false);
    expect((await balcao.vendas.porId(aberta.id))?.status).toBe("CANCELADA");
    expect(balcao.auditoria.da("VENDA_DESCARTADA")).toHaveLength(1);
  });

  it("🔑 se ela já tinha sido concluída lá, não vira outra", async () => {
    // Só a resposta da conclusão se perdeu. Uma segunda venda cobraria o mesmo
    // cliente duas vezes.
    const concluida = await balcao.vendaConcluida(
      [{ forma: "DINHEIRO", valor: "9,90" }],
      "REF001",
    );

    const { vendaId, jaExistia } = await gravada(venda({ continuaDe: concluida.id }));

    expect(jaExistia).toBe(true);
    expect(vendaId.equals(concluida.id)).toBe(true);
    expect((await gravada(venda())).vendaId.equals(concluida.id)).toBe(true);
  });

  it("venda de outra estação não é tocada", async () => {
    const aberta = await balcao.vendaCom("REF001");
    balcao.caixas.adicionar(
      SessaoCaixa.abrir({
        id: balcao.geradorId.proximo(),
        estacaoId: OUTRA_ESTACAO,
        operadorId: OPERADOR,
        fundoTroco: reais("0,00"),
        abertaEm: AGORA,
      }).unwrap(),
    );

    await gravada(venda({ estacaoId: OUTRA_ESTACAO, continuaDe: aberta.id }));

    expect((await balcao.vendas.porId(aberta.id))?.status).toBe("ABERTA");
  });

  it("a que já foi cancelada, ou nunca chegou a existir, não impede", async () => {
    const { jaExistia } = await gravada(
      venda({ continuaDe: balcao.geradorId.proximo() }),
    );

    expect(jaExistia).toBe(false);
  });
});
