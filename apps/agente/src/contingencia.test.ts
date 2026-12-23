import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { montarContingencia } from "./contingencia.js";

/**
 * A montagem é o que transformou três bibliotecas testadas em comportamento.
 * O que se verifica aqui é o que nenhuma delas via sozinha: a decisão entre
 * "tente de novo" e "desista", e a promessa de que nada disto impede o caixa de
 * abrir.
 */

let pasta: string;

beforeEach(() => {
  pasta = mkdtempSync(join(tmpdir(), "contingencia-"));
});

afterEach(() => {
  rmSync(pasta, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function resposta(corpo: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: (): Promise<unknown> => Promise.resolve(corpo),
  } as Response;
}

describe("catálogo replicado", () => {
  it("baixa e grava a réplica em disco", async () => {
    const buscar = vi.fn().mockResolvedValue(
      resposta({
        atualizadoEm: "2026-08-01T00:00:00.000Z",
        produtos: [
          {
            id: "1",
            sku: "CAFE",
            descricao: "Café",
            descricaoPdv: "CAFE",
            unidade: "UN",
            precoVenda: "1990",
            codigoBarras: "789",
            ativo: true,
          },
        ],
      }),
    );

    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar,
    });

    await expect(contingencia.atualizarCatalogo()).resolves.toBe(true);
    expect(contingencia.replica.porCodigo("789")?.descricaoPdv).toBe("CAFE");

    const emDisco = JSON.parse(readFileSync(join(pasta, "catalogo.json"), "utf8")) as {
      produtos: unknown[];
    };
    expect(emDisco.produtos).toHaveLength(1);
  });

  it("🔑 rede fora não impede o caixa de abrir", async () => {
    // Recusar-se a abrir por causa de catálogo velho deixaria a loja sem caixa
    // justamente no dia em que a rede está ruim (princípio 1).
    const buscar = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const registrar = vi.fn();

    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar,
      registrar,
    });

    await expect(contingencia.atualizarCatalogo()).resolves.toBe(false);
    expect(registrar).toHaveBeenCalledWith(expect.stringContaining("não atualizado"));
  });

  it("resposta em formato inesperado não corrompe a réplica existente", async () => {
    writeFileSync(
      join(pasta, "catalogo.json"),
      JSON.stringify({
        atualizadoEm: "2026-07-01T00:00:00.000Z",
        produtos: [
          {
            id: "1",
            sku: "ANTIGO",
            descricao: "Antigo",
            descricaoPdv: "ANTIGO",
            unidade: "UN",
            precoVenda: "100",
            codigoBarras: "111",
            ativo: true,
          },
        ],
      }),
      "utf8",
    );

    const buscar = vi.fn().mockResolvedValue(resposta({ produtos: "não é lista" }));
    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar,
    });

    await expect(contingencia.atualizarCatalogo()).resolves.toBe(false);
    expect(contingencia.replica.porCodigo("111")?.sku).toBe("ANTIGO");
  });

  it("servidor que recusa não vira réplica vazia", async () => {
    const buscar = vi.fn().mockResolvedValue(resposta({}, 401));
    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar,
    });

    await expect(contingencia.atualizarCatalogo()).resolves.toBe(false);
  });
});

describe("envio das vendas da fila", () => {
  function comFila(buscar: typeof fetch): ReturnType<typeof montarContingencia> {
    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar,
      novoId: () => "venda-1",
    });

    contingencia.fila.enfileirar({
      id: "venda-1",
      estacaoId: "estacao-1",
      operadorId: "operador-1",
      registradaEm: "2026-08-01T12:00:00.000Z",
      itens: [{ codigo: "789" }],
      pagamentos: [{ forma: "DINHEIRO", valor: "1990" }],
      total: "1990",
    });

    return contingencia;
  }

  it("venda aceita sai da fila", async () => {
    const contingencia = comFila(vi.fn().mockResolvedValue(resposta({})) as typeof fetch);

    const resumo = await contingencia.sincronizar();

    expect(resumo.enviadas).toBe(1);
    expect(contingencia.fila.quantidadePendente()).toBe(0);
  });

  it("🔑 venda que o servidor já tinha conta como aceita", async () => {
    // A resposta pode ter se perdido depois de o servidor gravar. Tratar
    // `jaExistia` como falha manteria a venda na fila para sempre.
    const contingencia = comFila(
      vi.fn().mockResolvedValue(resposta({ jaExistia: true })) as typeof fetch,
    );

    const resumo = await contingencia.sincronizar();

    expect(resumo.enviadas).toBe(1);
    expect(contingencia.fila.quantidadePendente()).toBe(0);
  });

  it("🔑 rede fora mantém a venda na fila", async () => {
    const contingencia = comFila(
      vi.fn().mockRejectedValue(new TypeError("sem rede")) as typeof fetch,
    );

    const resumo = await contingencia.sincronizar();

    expect(resumo.interrompida).toBe(true);
    expect(contingencia.fila.quantidadePendente()).toBe(1);
  });

  it("🔑 5xx espera; recusa explicada para de tentar sozinha", async () => {
    // Insistir numa recusa é tentar para sempre o que não vai passar. Desistir
    // de um 503 tiraria do envio uma venda que só precisava de mais um minuto.
    const comCincoXX = comFila(
      vi.fn().mockResolvedValue(resposta({}, 503)) as typeof fetch,
    );
    expect((await comCincoXX.sincronizar()).interrompida).toBe(true);
    expect(comCincoXX.fila.quantidadePendente()).toBe(1);

    rmSync(pasta, { recursive: true, force: true });
    pasta = mkdtempSync(join(tmpdir(), "contingencia-"));

    const comQuatroXX = comFila(
      vi
        .fn()
        .mockResolvedValue(
          resposta({ erro: { codigo: "PRODUTO_X", mensagem: "Produto sumiu." } }, 422),
        ) as typeof fetch,
    );
    const resumo = await comQuatroXX.sincronizar();

    expect(resumo.recusadas).toBe(1);
    expect(comQuatroXX.fila.quantidadePendente()).toBe(0);
    expect(comQuatroXX.estado()).toMatchObject({
      recusadas: 1,
      motivoDaRecusa: "Produto sumiu.",
    });
  });

  it.each([
    [401, { erro: { codigo: "AGENTE_NAO_RECONHECIDO", mensagem: "x" } }, true],
    [429, {}, true],
    [409, { erro: { codigo: "BANCO_INDISPONIVEL", mensagem: "x" } }, true],
    [422, { erro: { codigo: "CAIXA_FECHADO", mensagem: "x" } }, false],
    [404, { erro: { codigo: "NAO_ENCONTRADO", mensagem: "x" } }, false],
    [404, {}, false],
    [409, { erro: { codigo: "CONFLITO", mensagem: "x" } }, false],
    [500, {}, false],
  ])(
    "🔑 %i com %j não é defeito da venda: ela continua na fila",
    async (status, corpo, interrompida) => {
      const contingencia = comFila(
        vi.fn().mockResolvedValue(resposta(corpo, status)) as typeof fetch,
      );

      expect(await contingencia.sincronizar()).toEqual({
        enviadas: 0,
        recusadas: 0,
        interrompida,
      });
      expect(contingencia.fila.quantidadePendente()).toBe(1);
    },
  );

  it("🔑 vai com a credencial da instalação, o operador e a hora da venda", async () => {
    // Era o que faltava: sem se apresentar, toda venda voltava recusada e saía
    // da fila.
    const buscar = vi.fn().mockResolvedValue(resposta({}, 201));
    await comFila(buscar as typeof fetch).sincronizar();

    const [url, opcoes] = buscar.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://loja/api/sincronizacao/vendas");
    expect(opcoes.headers).toMatchObject({ authorization: "Agente c" });
    expect(JSON.parse(opcoes.body as string)).toEqual({
      chave: "venda-1",
      estacaoId: "estacao-1",
      operadorId: "operador-1",
      registradaEm: "2026-08-01T12:00:00.000Z",
      itens: [{ codigo: "789" }],
      pagamentos: [{ forma: "DINHEIRO", valor: "1990" }],
    });
  });

  it("resposta sem corpo legível, mas aceita, é aceita", async () => {
    const contingencia = comFila(
      vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: () => Promise.reject(new SyntaxError("vazio")),
      }) as typeof fetch,
    );

    expect((await contingencia.sincronizar()).enviadas).toBe(1);
  });

  it("🔑 conectado também conta a fila, antes da primeira tentativa", async () => {
    // A estação abre com vendas de ontem na fila e nenhuma tentativa falhou
    // ainda. Se o estado omitisse o número aqui, o fechamento de caixa
    // acreditaria que não há nada pendente justamente quando há — e o bloqueio
    // que existe para isso passaria batido.
    const contingencia = comFila(
      vi.fn().mockRejectedValue(new TypeError("sem rede")) as typeof fetch,
    );

    expect(contingencia.estado()).toMatchObject({ tipo: "CONECTADO", pendentes: 1 });

    await contingencia.sincronizar();

    expect(contingencia.estado()).toMatchObject({ tipo: "OFFLINE", pendentes: 1 });
  });
});

describe("a montagem entrega a venda offline inteira", () => {
  it("🔑 cria a pasta de dados: sem ela, a primeira venda não teria onde ficar", () => {
    const nova = join(pasta, "dados", "agente");
    const contingencia = montarContingencia({
      pasta: nova,
      api: "http://loja",
      credencial: "c",
      buscar: vi.fn(),
    });

    expect(contingencia.fila.compactar()).toBe(0);
    expect(contingencia.fila.quantidadePendente()).toBe(0);
    expect(existsSync(nova)).toBe(true);
  });

  it("assume a venda do servidor pelo catálogo da estação", () => {
    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar: vi.fn(),
    });

    expect(
      contingencia.assumir({
        estacaoId: "e",
        operadorId: "o",
        continuaDe: "v",
        itens: [{ produtoId: "1", quantidade: { milesimos: "1000", unidade: "UN" } }],
        pagamentos: [],
      }).tipo,
    ).toBe("ERRO");
  });

  it("do primeiro item ao troco, passando pela fila", async () => {
    const buscar = vi.fn().mockResolvedValue(
      resposta({
        atualizadoEm: "2026-08-01T00:00:00.000Z",
        produtos: [
          {
            id: "1",
            sku: "CAFE",
            descricao: "Café",
            descricaoPdv: "CAFE 500G",
            unidade: "UN",
            precoVenda: "1990",
            codigoBarras: "789",
            ativo: true,
          },
        ],
      }),
    );

    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar,
      novoId: () => "venda-1",
    });

    await contingencia.atualizarCatalogo();

    contingencia.iniciar("estacao-1", "operador-1");
    const item = contingencia.adicionarItem("789");

    expect(item.tipo).toBe("OK");

    const pagamento = contingencia.registrarPagamento("DINHEIRO", "2000");
    expect(pagamento.tipo).toBe("OK");

    const fechada = contingencia.finalizar();

    expect(fechada.tipo).toBe("OK");
    if (fechada.tipo !== "OK") return;
    expect(fechada.troco).toBe("10");
    expect(contingencia.fila.quantidadePendente()).toBe(1);
  });

  it("cancelar desfaz a venda em aberto", () => {
    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar: vi.fn(),
    });

    contingencia.iniciar("estacao-1", "operador-1");
    contingencia.cancelar();

    expect(contingencia.adicionarItem("789").tipo).toBe("ERRO");
    expect(contingencia.fila.quantidadePendente()).toBe(0);
  });
});

describe("relógio de sincronização", () => {
  const CATALOGO = { atualizadoEm: "2026-08-01T00:00:00.000Z", produtos: [] };

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Quantas vezes o catálogo foi pedido. */
  const downloads = (buscar: ReturnType<typeof vi.fn>): number =>
    buscar.mock.calls.filter(([url]) => String(url).endsWith("/api/catalogo/replica"))
      .length;

  it("🔑 o catálogo é renovado sozinho, e não só na partida", async () => {
    // Era a idade do preço cobrado na queda: a loja que não desliga o
    // computador venderia na sexta com os preços de segunda.
    vi.useFakeTimers();
    const buscar = vi.fn().mockResolvedValue(resposta(CATALOGO));
    const parar = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar,
    }).iniciarRelogio();

    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(downloads(buscar)).toBe(1);

    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(downloads(buscar)).toBe(2);
    parar();
  });

  it("🔑 baixa assim que o servidor aparece, e não insiste a cada volta se ele falhar", async () => {
    vi.useFakeTimers();
    let noAr = false;
    const buscar = vi.fn((url: string) => {
      if (!noAr) return Promise.reject(new TypeError("sem rede"));
      return Promise.resolve(
        url.endsWith("/saude/pronto") ? resposta({}) : resposta({}, 500),
      );
    });
    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar: buscar as unknown as typeof fetch,
    });
    const parar = contingencia.iniciarRelogio();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(contingencia.estado().tipo).toBe("OFFLINE");
    expect(downloads(buscar)).toBe(0);

    noAr = true;
    await vi.advanceTimersByTimeAsync(16_000);
    expect(contingencia.estado().tipo).toBe("CONECTADO");
    expect(downloads(buscar)).toBe(1);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(downloads(buscar)).toBe(1);
    parar();
  });

  it("servidor de pé com o banco fora também é queda", async () => {
    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar: vi.fn().mockResolvedValue(resposta({}, 503)),
    });

    await contingencia.sincronizar();

    expect(contingencia.estado().tipo).toBe("OFFLINE");
  });

  it("🔑 fila ilegível não derruba o relógio", async () => {
    // Instalação corrompida — o caminho da fila virou pasta. Sem o `catch`, a
    // rejeição sobe para o processo principal e derruba o PDV inteiro.
    mkdirSync(join(pasta, "vendas-pendentes.jsonl"));

    const registrar = vi.fn();
    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar: vi.fn().mockResolvedValue(resposta({})),
      registrar,
    });

    const parar = contingencia.iniciarRelogio();
    await vi.waitFor(() => {
      expect(registrar).toHaveBeenCalledWith(
        expect.stringContaining("Sincronização falhou"),
      );
    });

    parar();
  });

  it("🔑 desligar de verdade para o PDV não demorar a fechar", async () => {
    vi.useFakeTimers();

    const buscar = vi.fn().mockResolvedValue(resposta({}));
    const contingencia = montarContingencia({
      pasta,
      api: "http://loja",
      credencial: "c",
      buscar,
    });

    const parar = contingencia.iniciarRelogio();
    await vi.advanceTimersByTimeAsync(10);

    parar();

    const antes = buscar.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);

    expect(buscar.mock.calls.length).toBe(antes);

    vi.useRealTimers();
  });
});
