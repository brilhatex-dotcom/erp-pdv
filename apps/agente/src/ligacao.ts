import {
  CAMINHO_DA_ESTACAO,
  conteudoDaConfiguracao,
  lerObjeto,
} from "@erp/agente-contrato";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { esquemaConfiguracao, TAMANHO_MINIMO_SEGREDO } from "./configuracao.js";

/**
 * Liga este computador ao servidor da loja, na instalação do caixa (ADR-0036).
 *
 * ### Reinstalar não pede código de novo
 *
 * O técnico roda o mesmo instalador para atualizar e para consertar, e não
 * haveria código à mão — às vezes nem servidor no ar. Sem código, vale a ligação
 * que este computador já tem; só o endereço do servidor pode mudar.
 *
 * ### Nada muda se der errado
 *
 * O arquivo só é trocado depois que o servidor respondeu, e de uma vez: metade
 * de uma configuração deixaria o caixa sem abrir.
 */

export type FalhaDeLigacao =
  | "SEM_SERVIDOR"
  | "CODIGO_RECUSADO"
  | "SEM_LIGACAO"
  | "SERVIDOR_ANTIGO"
  | "TENTATIVAS_DEMAIS"
  | "ENDERECO_INVALIDO";

export type ResultadoDaLigacao =
  { readonly ligado: string } | { readonly falha: FalhaDeLigacao };

/** O que o `erp-pdv-caixa.nsi` reconhece para explicar cada caso ao técnico. */
export const CODIGOS_DE_SAIDA: Readonly<Record<FalhaDeLigacao, number>> = {
  SEM_SERVIDOR: 10,
  CODIGO_RECUSADO: 11,
  SEM_LIGACAO: 12,
  SERVIDOR_ANTIGO: 13,
  TENTATIVAS_DEMAIS: 14,
  ENDERECO_INVALIDO: 15,
};

export interface PedidoDeLigacao {
  /** O que o técnico digitou: nome, IP, com porta ou o endereço inteiro. */
  readonly servidor: string;
  readonly codigo: string;
  /** Onde fica o `config.json` do Agente. */
  readonly pasta: string;
  /** Em que porta deste computador a tela é entregue. */
  readonly porta: number;
  readonly buscar?: typeof fetch;
}

const PORTA_DO_SERVIDOR = "3000";
const TEMPO_LIMITE_MS = 15_000;

const respostaDaLigacao = z.object({
  estacaoId: z.uuid(),
  nome: z.string().min(1),
  credencial: z.string().min(TAMANHO_MINIMO_SEGREDO),
  segredo: z.string().min(TAMANHO_MINIMO_SEGREDO),
});

interface Ligacao extends z.infer<typeof respostaDaLigacao> {
  readonly api: string;
}

export async function ligarCaixa(pedido: PedidoDeLigacao): Promise<ResultadoDaLigacao> {
  const arquivo = join(pedido.pasta, "config.json");
  const anterior = existsSync(arquivo) ? readFileSync(arquivo, "utf8") : undefined;
  const atual = ligacaoGravada(anterior);

  const informado = pedido.servidor.trim();
  const api = informado === "" ? atual?.api : enderecoDoServidor(informado);
  if (api === undefined) {
    return { falha: informado === "" ? "SEM_LIGACAO" : "ENDERECO_INVALIDO" };
  }

  const ligacao =
    pedido.codigo.trim() === ""
      ? atual
      : await pedirLigacao(api, pedido.codigo, pedido.buscar ?? globalThis.fetch);
  if (ligacao === undefined) return { falha: "SEM_LIGACAO" };
  if (typeof ligacao === "string") return { falha: ligacao };

  gravar({ ...ligacao, api }, pedido, arquivo, anterior);

  return { ligado: ligacao.nome };
}

/** "BALCAO-PC", "192.168.0.10:3001", "http://balcao-pc:3000/caixa": tudo serve. */
export function enderecoDoServidor(texto: string): string | undefined {
  // `\\BALCAO-PC` é como o Windows mostra o nome na rede.
  const semProtocolo = texto.trim().replace(/^(https?:)?[/\\]+/i, "");
  const maquina = /^[^/\\\s]+/.exec(semProtocolo)?.[0];
  if (maquina === undefined) return undefined;

  const comPorta = /:\d+$/.test(maquina) ? maquina : `${maquina}:${PORTA_DO_SERVIDOR}`;
  // `new URL` tira a porta 80 e recusa o que não é nome de máquina.
  return URL.canParse(`http://${comPorta}`)
    ? new URL(`http://${comPorta}`).origin
    : undefined;
}

async function pedirLigacao(
  api: string,
  codigo: string,
  buscar: typeof fetch,
): Promise<Ligacao | FalhaDeLigacao> {
  let resposta: Response;

  try {
    resposta = await buscar(`${api}/api/estacoes/ligacao`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ codigo }),
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    });
  } catch {
    return "SEM_SERVIDOR";
  }

  const corpo: unknown = await resposta.json().catch(() => undefined);
  if (resposta.status === 429) return "TENTATIVAS_DEMAIS";

  if (!resposta.ok) {
    const recusa = z.object({ erro: z.object({ codigo: z.string() }) }).safeParse(corpo);

    return recusa.data?.erro.codigo === "CODIGO_DE_LIGACAO_INVALIDO"
      ? "CODIGO_RECUSADO"
      : "SERVIDOR_ANTIGO";
  }

  const lida = respostaDaLigacao.safeParse(corpo);

  return lida.success ? { api, ...lida.data } : "SERVIDOR_ANTIGO";
}

/**
 * Espera a tela aparecer em `localhost`, como a pessoa vai abri-la.
 *
 * Confere quem respondeu, e não só se alguém respondeu: outro programa na mesma
 * porta também atende, e o técnico iria embora com o atalho abrindo a tela dele.
 */
export async function conferirTela(opcoes: {
  readonly pasta: string;
  readonly tentativas: number;
  readonly intervaloMs: number;
}): Promise<boolean> {
  const { tela } = esquemaConfiguracao.parse(
    lerObjeto(readFileSync(join(opcoes.pasta, "config.json"), "utf8")),
  );
  if (tela === undefined) return false;

  for (let tentativa = 0; tentativa < opcoes.tentativas; tentativa += 1) {
    const id = await fetch(
      `http://localhost:${String(tela.porta)}${CAMINHO_DA_ESTACAO}`,
      { signal: AbortSignal.timeout(TEMPO_LIMITE_MS) },
    )
      .then(async (resposta) => (await resposta.json()) as { readonly id?: unknown })
      .then(
        (corpo) => corpo.id,
        () => undefined,
      );
    if (id === tela.estacaoId) return true;

    await new Promise((passar) => setTimeout(passar, opcoes.intervaloMs));
  }

  return false;
}

/** A ligação que este computador já tem, se ela está inteira. */
function ligacaoGravada(texto: string | undefined): Ligacao | undefined {
  const lida = esquemaConfiguracao.safeParse(lerObjeto(texto));
  const { api, segredo, credencial, tela } = lida.data ?? {};

  if (api === undefined || tela === undefined) return undefined;
  const ligacao = respostaDaLigacao.safeParse({ ...tela, segredo, credencial });

  return ligacao.success ? { api, ...ligacao.data } : undefined;
}

function gravar(
  ligacao: Ligacao,
  pedido: PedidoDeLigacao,
  arquivo: string,
  anterior: string | undefined,
): void {
  const { conteudo, anteriorIlegivel } = conteudoDaConfiguracao({
    api: ligacao.api,
    segredo: ligacao.segredo,
    credencial: ligacao.credencial,
    pasta: pedido.pasta,
    origens: ["localhost", "127.0.0.1"].map(
      (maquina) => `http://${maquina}:${String(pedido.porta)}`,
    ),
    tela: { porta: pedido.porta, estacaoId: ligacao.estacaoId, nome: ligacao.nome },
    anterior,
  });

  mkdirSync(pedido.pasta, { recursive: true });
  // Pode ser só uma vírgula a mais, com o endereço da impressora ali dentro.
  if (anteriorIlegivel) copyFileSync(arquivo, join(pedido.pasta, "config-anterior.json"));

  const provisorio = `${arquivo}.novo`;
  writeFileSync(provisorio, conteudo, { mode: 0o600 });
  renameSync(provisorio, arquivo);
}
