import { beforeEach, describe, expect, it, vi } from "vitest";

import { AgenteIndisponivel, ClienteAgente } from "./cliente.js";
import { CABECALHO_SEGREDO, ROTAS } from "./rotas.js";

/**
 * A tela falando com o Agente Local.
 *
 * Duas promessas carregam este arquivo: **a venda nunca para por falta de
 * Agente**, e **a impressão nunca lança**. A segunda é consequência da primeira
 * — o cupom sai depois de a venda estar gravada, e transformar falha de
 * impressão em erro faria o operador refazer a venda, que é como se cobra o
 * cliente duas vezes.
 */

const CUPOM = {
  cupom: {
    loja: { nome: "Mercadinho" },
    numero: 7,
    emitidoEm: new Date("2026-08-01T12:00:00.000Z"),
    operador: "Maria",
    itens: [],
    subtotal: "0",
    descontoTotal: "0",
    total: "0",
    pagamentos: [],
    troco: "0",
    semValorFiscal: true,
  },
  houveDinheiro: true,
};

function json(status: number, corpo: unknown): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function montar(responder: (url: string, opcoes?: RequestInit) => Promise<Response>) {
  const buscar = vi.fn(responder);
  const cliente = new ClienteAgente({
    segredo: "segredo-de-teste-1234",
    buscar: buscar as unknown as typeof fetch,
  });

  return { cliente, buscar };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("descoberta", () => {
  it("🔑 agente ausente não é erro: devolve indisponível", async () => {
    // Em desenvolvimento, em tablet, ou antes de o serviço subir. A tela
    // continua vendendo contra o servidor da loja.
    const { cliente } = montar(() => Promise.reject(new TypeError("conexão recusada")));

    await expect(cliente.disponivel()).resolves.toBe(false);
  });

  it("agente respondendo é agente disponível", async () => {
    const { cliente, buscar } = montar(() =>
      Promise.resolve(json(200, { estado: "ok" })),
    );

    await expect(cliente.disponivel()).resolves.toBe(true);
    expect(buscar.mock.calls[0]?.[0]).toContain(ROTAS.saude);
  });

  it("agente que recusa o segredo não é agente disponível", async () => {
    const { cliente } = montar(() =>
      Promise.resolve(json(403, { erro: "Segredo inválido." })),
    );

    await expect(cliente.disponivel()).resolves.toBe(false);
  });

  it("🔑 manda o segredo em toda chamada", async () => {
    const { cliente, buscar } = montar(() =>
      Promise.resolve(json(200, { estado: "ok" })),
    );

    await cliente.disponivel();

    const cabecalhos = buscar.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(cabecalhos[CABECALHO_SEGREDO]).toBe("segredo-de-teste-1234");
  });
});

describe("impressão nunca lança", () => {
  it.each([
    { tipo: "IMPRESSO" },
    { tipo: "SEM_IMPRESSORA" },
    { tipo: "NAO_IMPRESSO", mensagem: "Sem papel." },
  ])("devolve o que o Agente disse: $tipo", async (aviso) => {
    const { cliente } = montar(() => Promise.resolve(json(200, aviso)));

    await expect(cliente.imprimirCupom(CUPOM)).resolves.toEqual(aviso);
  });

  it("🔑 agente fora do ar vira aviso, não exceção", async () => {
    // A venda já está gravada. O operador precisa saber do cupom, não de um
    // erro de rede local.
    const { cliente } = montar(() => Promise.reject(new TypeError("sem agente")));

    await expect(cliente.imprimirCupom(CUPOM)).resolves.toMatchObject({
      tipo: "NAO_IMPRESSO",
      mensagem: expect.stringContaining("venda foi registrada normalmente") as string,
    });
  });

  it("🔑 espera a impressora de rede responder, e não só um segundo", async () => {
    // Desistir antes dela diria "cupom não impresso" com o papel saindo, e o
    // operador imprimiria de novo.
    const limite = vi.spyOn(AbortSignal, "timeout");
    const { cliente } = montar(() => Promise.resolve(json(200, { tipo: "IMPRESSO" })));

    await cliente.imprimirCupom(CUPOM);
    await cliente.disponivel();

    expect(limite.mock.calls.map(([ms]) => ms)).toEqual([6000, 1000]);
  });

  it("gaveta que abriu, ou estação sem impressora: nada a avisar", async () => {
    // Repetido a cada venda em dinheiro, o aviso ensinaria a ignorar avisos.
    for (const tipo of ["IMPRESSO", "SEM_IMPRESSORA"]) {
      const { cliente } = montar(() => Promise.resolve(json(200, { tipo })));
      await expect(cliente.abrirGaveta()).resolves.toBeUndefined();
    }
  });

  it("gaveta com defeito devolve a mensagem", async () => {
    const { cliente } = montar(() =>
      Promise.resolve(json(200, { tipo: "NAO_IMPRESSO", mensagem: "Sem papel." })),
    );

    await expect(cliente.abrirGaveta()).resolves.toBe("Sem papel.");
  });

  it("gaveta que não abre também é só aviso", async () => {
    const { cliente } = montar(() => Promise.reject(new TypeError("sem agente")));

    await expect(cliente.abrirGaveta()).resolves.toBe("Gaveta não abriu.");
  });
});

describe("venda offline", () => {
  it("🔑 falha de transporte vira AgenteIndisponivel, não TypeError cru", async () => {
    // Quem chama precisa distinguir "não há agente" de qualquer outra coisa,
    // e `TypeError` vazando obrigaria cada tela a saber disso.
    const { cliente } = montar(() => Promise.reject(new TypeError("sem agente")));

    await expect(cliente.adicionarItem("789")).rejects.toBeInstanceOf(AgenteIndisponivel);
  });

  it("resposta de erro do agente também vira AgenteIndisponivel", async () => {
    const { cliente } = montar(() => Promise.resolve(json(500, { erro: "x" })));

    await expect(cliente.finalizar("v1")).rejects.toBeInstanceOf(AgenteIndisponivel);
  });

  it("o caminho feliz devolve o que o agente respondeu", async () => {
    const { cliente, buscar } = montar(() =>
      Promise.resolve(json(200, { tipo: "OK", faltaPagar: "0" })),
    );

    await expect(cliente.registrarPagamento("DINHEIRO", "1000")).resolves.toEqual({
      tipo: "OK",
      faltaPagar: "0",
    });
    expect(buscar.mock.calls[0]?.[0]).toContain(ROTAS.pagamento);
  });

  it("assumir e concluir levam o que o Agente precisa", async () => {
    const { cliente, buscar } = montar(() => Promise.resolve(json(200, {})));
    const venda = {
      estacaoId: "e",
      operadorId: "o",
      continuaDe: "v",
      itens: [],
      pagamentos: [],
    };

    await cliente.assumirVenda(venda);
    await cliente.finalizar("v1");

    const corpos = buscar.mock.calls.map(([, opcoes]) => opcoes?.body);
    expect(corpos).toEqual([JSON.stringify(venda), JSON.stringify({ vendaId: "v1" })]);
  });

  it("iniciar, cancelar e sincronizar batem nas rotas certas", async () => {
    const { cliente, buscar } = montar(() => Promise.resolve(json(200, {})));

    await cliente.iniciarVenda({ estacaoId: "e1", operadorId: "o1" });
    await cliente.cancelar();
    await cliente.sincronizar();
    await cliente.estado();

    const caminhos = buscar.mock.calls.map((chamada) => chamada[0]);
    expect(caminhos[0]).toContain(ROTAS.iniciarVenda);
    expect(caminhos[1]).toContain(ROTAS.cancelar);
    expect(caminhos[2]).toContain(ROTAS.sincronizar);
    expect(caminhos[3]).toContain(ROTAS.estado);
  });
});

describe("a impressora do caixa", () => {
  const ESCOLHA = {
    impressora: { tipo: "WINDOWS", nome: "TERMICA" },
    larguraPapel: 80,
    semAcentos: false,
  } as const;

  it("traz a de agora e as do Windows", async () => {
    const situacao = {
      impressora: { tipo: "NENHUMA" },
      semAcentos: false,
      instaladas: [],
    };
    const { cliente } = montar(() => Promise.resolve(json(200, situacao)));

    await expect(cliente.impressora()).resolves.toEqual(situacao);
  });

  it("🔑 o Agente da versão anterior não é erro: é ausência do recurso", async () => {
    const { cliente } = montar(() => Promise.resolve(json(404, { erro: "?" })));

    await expect(cliente.impressora()).resolves.toBeUndefined();
  });

  it("o Agente que falhou é indisponível", async () => {
    const { cliente } = montar(() => Promise.resolve(json(500, { erro: "?" })));

    await expect(cliente.impressora()).rejects.toBeInstanceOf(AgenteIndisponivel);
    await expect(cliente.escolherImpressora(ESCOLHA)).rejects.toBeInstanceOf(
      AgenteIndisponivel,
    );
  });

  it("testa e guarda, cada um na sua rota", async () => {
    const { cliente, buscar } = montar(() =>
      Promise.resolve(json(200, { tipo: "IMPRESSO" })),
    );

    expect(await cliente.testarImpressora(ESCOLHA, "GAVETA")).toEqual({
      tipo: "IMPRESSO",
    });
    await cliente.escolherImpressora(ESCOLHA);

    expect(
      buscar.mock.calls.map(([url, opcoes]) => [
        new URL(url).pathname,
        JSON.parse(opcoes?.body as string) as unknown,
      ]),
    ).toEqual([
      [ROTAS.testarImpressora, { escolha: ESCOLHA, alvo: "GAVETA" }],
      [ROTAS.escolherImpressora, ESCOLHA],
    ]);
  });
});
