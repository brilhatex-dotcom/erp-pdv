import type { ClienteAgente } from "@erp/agente-contrato";
import { ErroDaApi } from "@erp/cliente-api";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import type { ApiDoBalcao } from "./api/servidor.js";
import type { VendaNoFio } from "./api/tipos.js";
import { definirAgenteParaTeste } from "./balcao.js";
import {
  biparItem,
  type ContextoVenda,
  descartarNaFila,
  ehQuedaDeServidor,
  finalizar,
  pagar,
  VendaIndisponivel,
} from "./vendaComQueda.js";

/**
 * A decisão deste módulo é uma só: **isto é queda ou é recusa?**
 *
 * Errar para o lado permissivo enche a fila de vendas que o servidor vai
 * rejeitar na importação — e o operador descobre no dia seguinte, com o cliente
 * longe. Errar para o lado restritivo para a venda quando ela poderia
 * continuar, que é o princípio 1 sendo violado.
 */

const VENDA: VendaNoFio = {
  id: "venda-1",
  numero: 7,
  status: "ABERTA",
  estacaoId: "estacao-1",
  operadorId: "operador-1",
  abertaEm: "2026-10-17T12:00:00.000Z",
  subtotal: "0",
  descontoItens: "0",
  descontoVenda: "0",
  descontoTotal: "0",
  total: "0",
  totalPago: "0",
  faltaPagar: "0",
  troco: "0",
  itens: [],
  pagamentos: [],
};

const ITEM = {
  numero: 1,
  produtoId: "produto-1",
  descricao: "CAFE 500G",
  quantidade: { milesimos: "1000", unidade: "UN" },
  precoUnitario: "1990",
  totalBruto: "1990",
  desconto: "0",
  descontoRateado: "0",
  total: "1990",
};

function apiFalsa(metodos: Partial<Record<keyof ApiDoBalcao, unknown>>): ApiDoBalcao {
  return metodos as unknown as ApiDoBalcao;
}

function contexto(api: ApiDoBalcao): ContextoVenda {
  return { api, estacaoId: "estacao-1", operadorId: "operador-1" };
}

type PonteFalsa = Record<
  | "disponivel"
  | "iniciarVenda"
  | "assumirVenda"
  | "adicionarItem"
  | "registrarPagamento"
  | "finalizar"
  | "cancelar",
  Mock
>;

function instalar(ponte: PonteFalsa): void {
  definirAgenteParaTeste(ponte as unknown as ClienteAgente);
}

function ponteFalsa(sobrescritas: Partial<PonteFalsa> = {}): PonteFalsa {
  return {
    disponivel: vi.fn().mockResolvedValue(true),
    iniciarVenda: vi.fn().mockResolvedValue({
      id: "local-1",
      offline: true,
      total: "0",
      faltaPagar: "0",
      itens: [],
    }),
    assumirVenda: vi.fn().mockResolvedValue({
      tipo: "OK",
      venda: {
        id: "local-1",
        offline: true,
        total: "1990",
        faltaPagar: "1990",
        itens: [
          {
            numero: 1,
            codigo: "CAFE",
            descricao: "CAFE 500G",
            quantidade: { milesimos: "1000", unidade: "UN" },
            precoUnitario: "1990",
            total: "1990",
          },
        ],
      },
    }),
    adicionarItem: vi.fn().mockResolvedValue({
      tipo: "OK",
      venda: {
        id: "local-1",
        offline: true,
        total: "1990",
        faltaPagar: "1990",
        itens: [
          {
            numero: 1,
            codigo: "789",
            descricao: "CAFE 500G",
            quantidade: { milesimos: "1000", unidade: "UN" },
            precoUnitario: "1990",
            total: "1990",
          },
        ],
      },
    }),
    registrarPagamento: vi.fn().mockResolvedValue({ tipo: "OK", faltaPagar: "0" }),
    finalizar: vi.fn().mockResolvedValue({ tipo: "OK", troco: "10" }),
    cancelar: vi.fn().mockResolvedValue(undefined),
    ...sobrescritas,
  };
}

const QUEDA = new TypeError("Failed to fetch");

beforeEach(() => {
  definirAgenteParaTeste(undefined);
});

afterEach(() => {
  definirAgenteParaTeste(undefined);
  vi.restoreAllMocks();
});

describe("ehQuedaDeServidor", () => {
  it("🔑 reconhece falha de transporte", () => {
    expect(ehQuedaDeServidor(QUEDA)).toBe(true);
    expect(ehQuedaDeServidor(new ErroDaApi("X", "x", 502))).toBe(true);
    expect(ehQuedaDeServidor(new ErroDaApi("X", "x", 503))).toBe(true);
    expect(ehQuedaDeServidor(new ErroDaApi("X", "x", 504))).toBe(true);
  });

  it("🔑 não confunde recusa de negócio, sessão expirada ou defeito com queda", () => {
    expect(ehQuedaDeServidor(new ErroDaApi("PRODUTO_NAO_ENCONTRADO", "x", 404))).toBe(
      false,
    );
    expect(ehQuedaDeServidor(new ErroDaApi("TOKEN_INVALIDO", "x", 401))).toBe(false);
    expect(ehQuedaDeServidor(new ErroDaApi("FALHA", "x", 500))).toBe(false);
    expect(ehQuedaDeServidor(new Error("qualquer"))).toBe(false);
  });
});

describe("bipar com o servidor no ar", () => {
  it("abre a venda, avisa antes do item e não toca na ponte", async () => {
    const ponte = ponteFalsa();
    instalar(ponte);
    const aberta = { ...VENDA };
    const api = apiFalsa({
      iniciarVenda: vi.fn().mockResolvedValue(aberta),
      adicionarItem: vi.fn().mockResolvedValue({
        item: ITEM,
        somado: false,
        venda: { ...aberta, itens: [ITEM] },
      }),
    });
    const aoAbrir = vi.fn();

    const bipado = await biparItem(
      contexto(api),
      "SERVIDOR",
      undefined,
      { codigo: "789" },
      aoAbrir,
    );

    expect(bipado).toMatchObject({ origem: "SERVIDOR", item: ITEM, somado: false });
    expect(aoAbrir).toHaveBeenCalledWith(aberta);
    expect(ponte.adicionarItem).not.toHaveBeenCalled();
  });

  it("🔑 o multiplicador vai sem unidade, e o peso vai com a dele", async () => {
    const adicionarItem = vi
      .fn()
      .mockResolvedValue({ item: ITEM, somado: true, venda: VENDA });
    const api = apiFalsa({ adicionarItem });

    await biparItem(contexto(api), "SERVIDOR", VENDA, {
      codigo: "789",
      multiplicador: "3000",
    });
    await biparItem(contexto(api), "SERVIDOR", VENDA, {
      codigo: "102",
      quantidade: { milesimos: "350000", unidade: "G" },
    });
    await biparItem(contexto(api), "SERVIDOR", VENDA, { codigo: "101" });

    expect(
      adicionarItem.mock.calls.map(
        ([, dados]) => (dados as { quantidade?: unknown }).quantidade,
      ),
    ).toEqual([{ milesimos: "3000" }, { milesimos: "350000", unidade: "G" }, undefined]);
  });

  it("🔑 propaga a recusa de negócio em vez de enfileirar", async () => {
    const ponte = ponteFalsa();
    instalar(ponte);
    const recusa = new ErroDaApi(
      "PRODUTO_NAO_ENCONTRADO",
      "Produto não encontrado.",
      404,
    );
    const api = apiFalsa({ adicionarItem: vi.fn().mockRejectedValue(recusa) });

    await expect(
      biparItem(contexto(api), "SERVIDOR", VENDA, { codigo: "999" }),
    ).rejects.toBe(recusa);
    expect(ponte.adicionarItem).not.toHaveBeenCalled();
  });
});

describe("bipar com o servidor fora", () => {
  it("🔑 cai para a fila e continua vendendo, com a venda no formato da tela", async () => {
    const ponte = ponteFalsa();
    instalar(ponte);
    const api = apiFalsa({ iniciarVenda: vi.fn().mockRejectedValue(QUEDA) });

    const bipado = await biparItem(contexto(api), "SERVIDOR", undefined, {
      codigo: "789",
    });

    expect(bipado.origem).toBe("FILA");
    expect(bipado.venda).toMatchObject({
      numero: 0,
      total: "1990",
      faltaPagar: "1990",
      totalPago: "0",
      troco: "0",
      itens: [{ descricao: "CAFE 500G", total: "1990", desconto: "0" }],
    });
    expect(ponte.iniciarVenda).toHaveBeenCalledWith({
      estacaoId: "estacao-1",
      operadorId: "operador-1",
    });
  });

  it("🔑 uma vez na fila, não volta ao servidor no mesmo atendimento", async () => {
    const ponte = ponteFalsa();
    instalar(ponte);
    const adicionarItem = vi.fn();
    const api = apiFalsa({ adicionarItem });

    const bipado = await biparItem(contexto(api), "FILA", VENDA, { codigo: "789" });

    expect(bipado.origem).toBe("FILA");
    expect(adicionarItem).not.toHaveBeenCalled();
    // A venda já existia na fila: não se abre outra.
    expect(ponte.iniciarVenda).not.toHaveBeenCalled();
  });

  it("o multiplicador inteiro vira bipadas repetidas; o resto é recusado com orientação", async () => {
    const ponte = ponteFalsa();
    instalar(ponte);
    const api = apiFalsa({});

    await biparItem(contexto(api), "FILA", VENDA, {
      codigo: "789",
      multiplicador: "3000",
    });
    expect(ponte.adicionarItem).toHaveBeenCalledTimes(3);

    await expect(
      biparItem(contexto(api), "FILA", VENDA, { codigo: "789", multiplicador: "1500" }),
    ).rejects.toThrow("a quantidade precisa ser inteira e até 99");
    await expect(
      biparItem(contexto(api), "FILA", VENDA, { codigo: "789", multiplicador: "100000" }),
    ).rejects.toThrow("a quantidade precisa ser inteira e até 99");
    await expect(
      biparItem(contexto(api), "FILA", VENDA, {
        codigo: "102",
        quantidade: { milesimos: "350", unidade: "KG" },
      }),
    ).rejects.toThrow("o peso digitado não entra. Use a etiqueta da balança");
  });

  it("a repetição para no primeiro erro da fila", async () => {
    const adicionarItem = vi
      .fn()
      .mockResolvedValueOnce({
        tipo: "OK",
        venda: { id: "l", offline: true, total: "0", faltaPagar: "0", itens: [] },
      })
      .mockResolvedValueOnce({ tipo: "ERRO", mensagem: "Estoque local esgotado." });
    instalar(ponteFalsa({ adicionarItem }));

    await expect(
      biparItem(contexto(apiFalsa({})), "FILA", VENDA, {
        codigo: "789",
        multiplicador: "5000",
      }),
    ).rejects.toThrow("Estoque local esgotado.");
    expect(adicionarItem).toHaveBeenCalledTimes(2);
  });

  it("no navegador, sem ponte, a venda para com mensagem clara", async () => {
    const api = apiFalsa({ iniciarVenda: vi.fn().mockRejectedValue(QUEDA) });

    const falha = biparItem(contexto(api), "SERVIDOR", undefined, { codigo: "789" });

    await expect(falha).rejects.toBeInstanceOf(VendaIndisponivel);
    await expect(falha).rejects.toThrow("Sem conexão com o servidor da loja.");
  });
});

describe("pagamento e fechamento seguem a origem da venda", () => {
  it("venda do servidor paga no servidor, com a chave e a confirmação", async () => {
    const registrarPagamento = vi
      .fn()
      .mockResolvedValue({ venda: { ...VENDA, totalPago: "1000" } });
    const api = apiFalsa({ registrarPagamento });

    const paga = await pagar(contexto(api), "SERVIDOR", VENDA, {
      forma: "PIX",
      descricao: "Pix",
      valor: "1000",
      chave: "chave-1",
      confirmacao: "MANUAL",
    });

    expect(paga.venda.totalPago).toBe("1000");
    expect(registrarPagamento).toHaveBeenCalledWith(
      "venda-1",
      expect.objectContaining({ chave: "chave-1", confirmacao: "MANUAL" }),
    );
  });

  it("🔑 venda da fila paga na fila, e a tela mostra o troco do que passou", async () => {
    const ponte = ponteFalsa({
      registrarPagamento: vi.fn().mockResolvedValue({ tipo: "OK", faltaPagar: "0" }),
    });
    instalar(ponte);
    const naFila = { ...VENDA, total: "1990", faltaPagar: "1990" };

    const paga = await pagar(contexto(apiFalsa({})), "FILA", naFila, {
      forma: "DINHEIRO",
      descricao: "Dinheiro",
      valor: "2000",
      chave: "chave-1",
    });

    expect(paga.origem).toBe("FILA");
    expect(paga.venda).toMatchObject({ faltaPagar: "0", totalPago: "2000", troco: "10" });
    expect(paga.venda.pagamentos).toEqual([
      expect.objectContaining({
        forma: "DINHEIRO",
        valor: "2000",
        parcelas: 1,
        confirmacao: "MANUAL",
      }),
    ]);
  });

  it("pagamento na fila sem ponte, ou recusado por ela, vira mensagem", async () => {
    await expect(
      pagar(contexto(apiFalsa({})), "FILA", VENDA, {
        forma: "DINHEIRO",
        descricao: "Dinheiro",
        valor: "100",
        chave: "c",
      }),
    ).rejects.toThrow("Sem conexão com o servidor da loja.");

    instalar(
      ponteFalsa({
        registrarPagamento: vi
          .fn()
          .mockResolvedValue({ tipo: "ERRO", mensagem: "Valor inválido." }),
      }),
    );
    await expect(
      pagar(contexto(apiFalsa({})), "FILA", VENDA, {
        forma: "DINHEIRO",
        descricao: "Dinheiro",
        valor: "100",
        chave: "c",
      }),
    ).rejects.toThrow("Valor inválido.");
  });

  it("fechar no servidor devolve a venda do servidor", async () => {
    const finalizada = { ...VENDA, status: "FINALIZADA" as const };
    const api = apiFalsa({ finalizar: vi.fn().mockResolvedValue(finalizada) });

    expect(await finalizar(contexto(api), "SERVIDOR", VENDA)).toEqual({
      venda: finalizada,
      origem: "SERVIDOR",
    });
  });

  it("🔑 fechar na fila devolve o troco calculado localmente", async () => {
    instalar(ponteFalsa());

    const { venda: finalizada } = await finalizar(contexto(apiFalsa({})), "FILA", VENDA);

    expect(finalizada).toMatchObject({
      status: "FINALIZADA",
      faltaPagar: "0",
      troco: "10",
    });
  });

  it("falha ao fechar na fila vira mensagem, e sem ponte também", async () => {
    await expect(finalizar(contexto(apiFalsa({})), "FILA", VENDA)).rejects.toThrow(
      "Sem conexão com o servidor da loja.",
    );

    instalar(
      ponteFalsa({
        finalizar: vi.fn().mockResolvedValue({ tipo: "ERRO", mensagem: "Disco cheio." }),
      }),
    );
    await expect(finalizar(contexto(apiFalsa({})), "FILA", VENDA)).rejects.toThrow(
      "Disco cheio.",
    );
  });

  it("desistir na fila descarta; sem ponte, não há o que descartar", async () => {
    await expect(descartarNaFila()).resolves.toBeUndefined();

    const ponte = ponteFalsa();
    instalar(ponte);
    await descartarNaFila();

    expect(ponte.cancelar).toHaveBeenCalledTimes(1);
  });
});

describe("o servidor cai no meio da venda", () => {
  const PELA_METADE: VendaNoFio = {
    ...VENDA,
    itens: [ITEM],
    subtotal: "1990",
    total: "1990",
    faltaPagar: "1990",
  };
  const COM_DESCONTO: VendaNoFio = {
    ...PELA_METADE,
    descontoVenda: "190",
    descontoTotal: "190",
    total: "1800",
    faltaPagar: "1800",
  };
  const DINHEIRO = {
    forma: "DINHEIRO",
    descricao: "Dinheiro",
    valor: "1990",
    chave: "c",
  };
  const FORA = {
    adicionarItem: () => Promise.reject(QUEDA),
    registrarPagamento: () => Promise.reject(new ErroDaApi("X", "x", 503)),
    finalizar: () => Promise.reject(QUEDA),
  };

  it("🔑 ao bipar, os itens já passados vão junto — ninguém passa a compra de novo", async () => {
    const ponte = ponteFalsa();
    instalar(ponte);

    const bipado = await biparItem(contexto(apiFalsa(FORA)), "SERVIDOR", PELA_METADE, {
      codigo: "789",
    });

    expect(bipado).toMatchObject({
      origem: "FILA",
      aviso: expect.stringContaining("continua nesta estação") as string,
    });
    expect(ponte.assumirVenda).toHaveBeenCalledWith({
      estacaoId: "estacao-1",
      operadorId: "operador-1",
      continuaDe: "venda-1",
      itens: [{ produtoId: "produto-1", quantidade: ITEM.quantidade }],
      pagamentos: [],
    });
    expect(ponte.adicionarItem).toHaveBeenCalledWith("789");
    expect(ponte.iniciarVenda).not.toHaveBeenCalled();
  });

  it("🔑 se o item novo não entra, a venda já é da estação e diz por quê", async () => {
    instalar(
      ponteFalsa({
        adicionarItem: vi.fn().mockResolvedValue({
          tipo: "ERRO",
          mensagem: "Produto não está no catálogo desta estação.",
        }),
      }),
    );

    expect(
      await biparItem(contexto(apiFalsa(FORA)), "SERVIDOR", PELA_METADE, {
        codigo: "999",
      }),
    ).toMatchObject({
      origem: "FILA",
      venda: { id: "local-1", total: "1990" },
      recusa: "Produto não está no catálogo desta estação.",
    });
  });

  it("Agente que some no meio da passagem é erro, e não item recusado", async () => {
    const falha = new Error("sem agente");
    instalar(ponteFalsa({ adicionarItem: vi.fn().mockRejectedValue(falha) }));

    await expect(
      biparItem(contexto(apiFalsa(FORA)), "SERVIDOR", PELA_METADE, { codigo: "789" }),
    ).rejects.toBe(falha);
  });

  it("🔑 ao receber, o pagamento segue na estação", async () => {
    const ponte = ponteFalsa();
    instalar(ponte);

    const paga = await pagar(contexto(apiFalsa(FORA)), "SERVIDOR", PELA_METADE, DINHEIRO);

    expect(paga).toMatchObject({ origem: "FILA", venda: { faltaPagar: "0" } });
    expect(ponte.registrarPagamento).toHaveBeenCalledWith("DINHEIRO", "1990");
  });

  it("🔑 com desconto, o total muda: avisa e não recebe pelo cliente", async () => {
    // O desconto é conferido pelo servidor, contra o limite do operador. Sem
    // ele o preço volta ao cheio, e o cliente tinha concordado com o outro.
    const ponte = ponteFalsa();
    instalar(ponte);

    const paga = await pagar(contexto(apiFalsa(FORA)), "SERVIDOR", COM_DESCONTO, {
      ...DINHEIRO,
      valor: "1800",
    });

    expect(paga).toMatchObject({
      origem: "FILA",
      venda: { total: "1990", faltaPagar: "1990", pagamentos: [] },
      aviso: expect.stringContaining("o desconto saiu da venda") as string,
    });
    expect(ponte.registrarPagamento).not.toHaveBeenCalled();
  });

  it("preço diferente no catálogo da estação também avisa", async () => {
    instalar(ponteFalsa());

    const paga = await pagar(
      contexto(apiFalsa(FORA)),
      "SERVIDOR",
      { ...PELA_METADE, total: "1890", faltaPagar: "1890" },
      DINHEIRO,
    );

    expect(paga.aviso).toContain("o total mudou");
  });

  it("🔑 ao concluir, a estação conclui; com o total diferente, a venda volta aberta", async () => {
    const ponte = ponteFalsa();
    instalar(ponte);
    const paga = {
      ...PELA_METADE,
      faltaPagar: "0",
      pagamentos: [
        {
          indice: 0,
          forma: "PIX",
          descricao: "Pix",
          valor: "1990",
          parcelas: 1,
          confirmacao: "MANUAL" as const,
        },
      ],
    };

    expect(await finalizar(contexto(apiFalsa(FORA)), "SERVIDOR", paga)).toMatchObject({
      origem: "FILA",
      venda: { status: "FINALIZADA" },
    });
    expect(ponte.assumirVenda).toHaveBeenCalledWith(
      expect.objectContaining({ pagamentos: [{ forma: "PIX", valor: "1990" }] }),
    );
    expect(ponte.finalizar).toHaveBeenCalledTimes(1);

    expect(
      await finalizar(contexto(apiFalsa(FORA)), "SERVIDOR", COM_DESCONTO),
    ).toMatchObject({ origem: "FILA", venda: { status: "ABERTA", total: "1990" } });
    expect(ponte.finalizar).toHaveBeenCalledTimes(1);
  });

  it("🔑 fiado não passa: a venda espera o servidor, e nada é gravado aqui", async () => {
    const ponte = ponteFalsa();
    instalar(ponte);
    const fiado = { ...DINHEIRO, forma: "CREDIARIO" };

    await expect(
      pagar(contexto(apiFalsa(FORA)), "SERVIDOR", PELA_METADE, fiado),
    ).rejects.toThrow("só ele registra o fiado");
    await expect(
      finalizar(contexto(apiFalsa(FORA)), "SERVIDOR", {
        ...PELA_METADE,
        pagamentos: [
          {
            indice: 0,
            forma: "CREDIARIO",
            descricao: "Fiado",
            valor: "1990",
            parcelas: 1,
            confirmacao: "MANUAL",
          },
        ],
      }),
    ).rejects.toThrow("só ele registra o fiado");
    expect(ponte.assumirVenda).not.toHaveBeenCalled();
  });

  it("estação que não pode assumir deixa a venda como estava", async () => {
    instalar(
      ponteFalsa({
        assumirVenda: vi
          .fn()
          .mockResolvedValue({ tipo: "ERRO", mensagem: "Item fora do catálogo." }),
      }),
    );
    await expect(
      finalizar(contexto(apiFalsa(FORA)), "SERVIDOR", PELA_METADE),
    ).rejects.toThrow("Item fora do catálogo.");

    definirAgenteParaTeste(undefined);
    await expect(
      finalizar(contexto(apiFalsa(FORA)), "SERVIDOR", PELA_METADE),
    ).rejects.toBe(QUEDA);
  });

  it("🔑 recusa de negócio não é queda, também ao receber e ao concluir", async () => {
    const recusa = new ErroDaApi("X", "x", 422);
    const api = apiFalsa({
      registrarPagamento: vi.fn().mockRejectedValue(recusa),
      finalizar: vi.fn().mockRejectedValue(recusa),
    });
    instalar(ponteFalsa());

    await expect(pagar(contexto(api), "SERVIDOR", PELA_METADE, DINHEIRO)).rejects.toBe(
      recusa,
    );
    await expect(finalizar(contexto(api), "SERVIDOR", PELA_METADE)).rejects.toBe(recusa);
  });
});
