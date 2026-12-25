import { createServer, request, type RequestListener, type Server } from "node:http";
import { type AddressInfo, createServer as criarTomada } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { montarEntregaDaTela, type TemposDaTela } from "./tela.js";

/**
 * A tela do segundo caixa, com servidor e sockets de verdade: o que importa aqui
 * é o que acontece quando o outro lado some, e isso não se imita com um dublê.
 */

const ESTACAO = { id: "018f3a2b-7c1d-7e4f-8a9b-000000000002", nome: "Caixa 2" };
const TEMPOS: TemposDaTela = {
  conexaoMs: 200,
  silencioMs: 100,
  procuraMs: 50,
  instanteMs: 20,
};

const abertos: { close: () => unknown }[] = [];

afterEach(() => {
  for (const aberto of abertos.splice(0)) aberto.close();
});

async function escutar(servidor: Server, porta = 0): Promise<string> {
  await new Promise<void>((pronto) => servidor.listen(porta, "127.0.0.1", pronto));
  abertos.push({
    close: () => {
      servidor.closeAllConnections();
      servidor.close();
    },
  });

  return `http://127.0.0.1:${String((servidor.address() as AddressInfo).port)}`;
}

async function loja(responder: RequestListener): Promise<string> {
  return escutar(createServer(responder));
}

async function caixa(
  api: string,
  tempos: TemposDaTela = TEMPOS,
): Promise<{ endereco: string; registros: string[] }> {
  const registros: string[] = [];
  const servidor = montarEntregaDaTela({
    api,
    estacao: ESTACAO,
    registrar: (mensagem) => registros.push(mensagem),
    tempos,
  });

  return { endereco: await escutar(servidor), registros };
}

describe("a tela do caixa", () => {
  it("🔑 repassa o pedido inteiro ao servidor e devolve a resposta como veio", async () => {
    const recebidos: unknown[] = [];
    const { endereco } = await caixa(
      await loja((pedido, resposta) => {
        let corpo = "";
        pedido.on("data", (parte: Buffer) => (corpo += parte.toString()));
        pedido.on("end", () => {
          recebidos.push([
            pedido.method,
            pedido.url,
            pedido.headers.authorization,
            corpo,
          ]);
          resposta.writeHead(201, { "set-cookie": ["a=1; HttpOnly", "b=2"] });
          resposta.end("criada");
        });
      }),
    );

    const resposta = await fetch(`${endereco}/api/vendas?x=1`, {
      method: "POST",
      headers: { authorization: "Bearer abc" },
      body: '{"item":1}',
    });

    expect(resposta.status).toBe(201);
    expect(await resposta.text()).toBe("criada");
    expect(resposta.headers.getSetCookie()).toEqual(["a=1; HttpOnly", "b=2"]);
    expect(recebidos).toEqual([["POST", "/api/vendas?x=1", "Bearer abc", '{"item":1}']]);
  });

  it("🔑 só fala com o servidor da loja, seja qual for o endereço pedido", async () => {
    const visitas: string[] = [];
    const deFora = await loja((_pedido, resposta) => {
      visitas.push("fora");
      resposta.end("página de fora");
    });
    const { endereco } = await caixa(
      await loja((pedido, resposta) => resposta.end(`loja ${pedido.url ?? ""}`)),
    );
    const { host } = new URL(deFora);

    // Um link para `localhost:3000//outro.site` abriria a página dele com a origem do
    // caixa. Texto cru: o `fetch` arrumaria o caminho antes de mandar.
    for (const caminho of [`//${host}/x`, `http://${host}/x`, `/\\${host}/x`]) {
      const corpo = await new Promise((resolver, recusar) => {
        request(endereco, { path: caminho }, (resposta) => {
          let lido = "";
          resposta.on("data", (parte: Buffer) => (lido += parte.toString()));
          resposta.on("end", () => {
            resolver(lido);
          });
        })
          .on("error", recusar)
          .end();
      });

      expect(corpo).toBe(`loja ${caminho}`);
    }
    expect(visitas).toEqual([]);
  });

  it("diz em que caixa a tela está, sem perguntar ao servidor", async () => {
    const { endereco } = await caixa("http://127.0.0.1:9");

    expect(await (await fetch(`${endereco}/agente/estacao`)).json()).toEqual(ESTACAO);
  });

  it("🔑 recusa quem chega por um nome que não é o desta máquina", async () => {
    const { endereco } = await caixa("http://127.0.0.1:9");

    const status = await new Promise((resolver, recusar) => {
      request(
        `${endereco}/agente/estacao`,
        { headers: { host: "mal.exemplo:3000" } },
        (resposta) => {
          resposta.resume();
          resolver(resposta.statusCode);
        },
      )
        .on("error", recusar)
        .end();
    });

    expect(status).toBe(403);
  });
});

describe("o servidor da loja some", () => {
  it("🔑 serviço parado é falha de rede para a tela, e não uma página de erro", async () => {
    const { endereco, registros } = await caixa("http://127.0.0.1:9");

    await expect(fetch(endereco)).rejects.toThrow(TypeError);
    expect(registros).toHaveLength(1);
  });

  it("🔑 caiu e voltou: a tela volta sozinha, sem ninguém reiniciar nada", async () => {
    const primeira = createServer((_pedido, resposta) => resposta.end("no ar"));
    const api = await escutar(primeira);
    const { endereco, registros } = await caixa(api);
    expect(await (await fetch(endereco)).text()).toBe("no ar");

    primeira.closeAllConnections();
    await new Promise((pronto) => primeira.close(pronto));
    await expect(fetch(endereco)).rejects.toThrow(TypeError);
    // Uma manhã fora do ar são muitas procuras, e não uma só.
    await new Promise((passar) => setTimeout(passar, TEMPOS.procuraMs * 4));

    await escutar(
      createServer((_pedido, resposta) => resposta.end("de volta")),
      Number(new URL(api).port),
    );
    await vi.waitFor(async () => {
      expect(await (await fetch(endereco)).text()).toBe("de volta");
    });
    expect(registros.at(-1)).toContain("voltou");
  });

  it("🔑 o primeiro pedido depois da volta já passa, com o que ele levava", async () => {
    const primeira = createServer((_pedido, resposta) => resposta.end());
    const api = await escutar(primeira);
    // Sem procura nenhuma no caminho: quem descobre a volta é o próprio pedido.
    const { endereco } = await caixa(api, {
      ...TEMPOS,
      procuraMs: 60_000,
      instanteMs: 1000,
    });
    primeira.closeAllConnections();
    await new Promise((pronto) => primeira.close(pronto));
    await expect(fetch(endereco)).rejects.toThrow(TypeError);

    await escutar(
      createServer((pedido, resposta) => pedido.pipe(resposta)),
      Number(new URL(api).port),
    );

    const fechamento = await fetch(endereco, { method: "POST", body: "fecha o caixa" });
    expect(await fechamento.text()).toBe("fecha o caixa");
  });

  it("🔑 travado: aceita a conexão e nunca responde. A tela não fica esperando", async () => {
    // Uma tomada aberta sem programa atrás: é o servidor congelado.
    const congelado = criarTomada(() => undefined);
    await new Promise<void>((pronto) => congelado.listen(0, "127.0.0.1", pronto));
    abertos.push(congelado);
    const { port } = congelado.address() as AddressInfo;
    const { endereco } = await caixa(`http://127.0.0.1:${String(port)}`);

    const comeco = Date.now();
    await expect(fetch(endereco)).rejects.toThrow(TypeError);
    expect(Date.now() - comeco).toBeLessThan(2000);

    // Sabida a queda, o pedido seguinte não espera prazo nenhum.
    const depois = Date.now();
    await expect(fetch(endereco)).rejects.toThrow(TypeError);
    expect(Date.now() - depois).toBeLessThan(TEMPOS.silencioMs);
  });

  it("🔑 demorado não é morto: o relatório pesado chega, com o servidor vivo", async () => {
    const { endereco } = await caixa(
      await loja((pedido, resposta) => {
        if (pedido.url === "/saude") resposta.end();
        else setTimeout(() => resposta.end("relatório"), TEMPOS.silencioMs * 5);
      }),
    );

    expect(await (await fetch(`${endereco}/api/relatorio`)).text()).toBe("relatório");
  });

  it("🔑 cai no meio da resposta: a tela sabe que ela veio pela metade", async () => {
    const { endereco } = await caixa(
      await loja((_pedido, resposta) => {
        resposta.writeHead(200, { "content-length": "100" });
        resposta.write("metade");
        setTimeout(() => resposta.destroy(), 20);
      }),
    );

    await expect(fetch(endereco).then((r) => r.text())).rejects.toThrow(TypeError);
  });

  it("quem fecha a aba libera o servidor do que ainda preparava", async () => {
    let largado = false;
    const { endereco } = await caixa(
      await loja((_pedido, resposta) => {
        resposta.on("close", () => (largado = true));
      }),
    );

    await expect(fetch(endereco, { signal: AbortSignal.timeout(30) })).rejects.toThrow();
    await vi.waitFor(() => {
      expect(largado).toBe(true);
    });
  });
});
