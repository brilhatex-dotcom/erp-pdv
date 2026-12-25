import { CAMINHO_DA_ESTACAO, type EstacaoLigada } from "@erp/agente-contrato";

import { novoIdentificador } from "./identificadores.js";

const CHAVE_ESTACAO = "erp.estacao";
const CHAVE_NOME = "erp.estacao.nome";

/** Quem responde está nesta máquina; esperar mais só atrasaria a abertura. */
const TEMPO_LIMITE_MS = 1000;

/**
 * Pergunta ao Agente em que caixa a tela está (ADR-0036).
 *
 * Antes de montar a tela, porque a primeira coisa que ela pergunta ao servidor é
 * "este caixa está aberto?" — com o identificador errado, a resposta seria a de
 * outro.
 *
 * No computador do servidor não há a quem perguntar, e é o caso comum: o
 * caminho não existe e fica valendo o que já estava guardado. Sem resposta
 * também: o caixa que perguntou ontem é o mesmo hoje.
 */
export async function reconhecerEstacao(
  buscar: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<void> {
  try {
    const resposta = await buscar(CAMINHO_DA_ESTACAO, {
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    });
    if (!resposta.ok) return;

    const { id, nome } = (await resposta.json()) as Partial<EstacaoLigada>;
    if (typeof id !== "string" || typeof nome !== "string") return;

    globalThis.localStorage.setItem(CHAVE_ESTACAO, id);
    globalThis.localStorage.setItem(CHAVE_NOME, nome);
  } catch {
    // Nada a dizer ao operador: a tela abre do mesmo jeito.
  }
}

/** "Caixa 2". Ausente no computador do servidor. */
export function nomeDaEstacao(): string | undefined {
  return globalThis.localStorage.getItem(CHAVE_NOME) ?? undefined;
}

/**
 * Identificador desta estação de caixa.
 *
 * A estação importa por três motivos de negócio: só pode haver **um** caixa
 * aberto por estação, a numeração fiscal tem **uma série por estação**
 * (`docs/fiscal/ARQUITETURA-FISCAL.md` §8) e o fechamento do dia é por
 * estação. Errar isso não dá erro na tela — dá conferência de caixa que não
 * fecha e série fiscal duplicada.
 *
 * No segundo caixa, o valor é o que a retaguarda deu a ele ("Caixa 2"), e
 * sobrevive a limpar ou reinstalar o navegador (`reconhecerEstacao`). No
 * computador do servidor, que é um só, ele é sorteado na primeira abertura.
 */
export function identificadorDaEstacao(): string {
  const guardado = globalThis.localStorage.getItem(CHAVE_ESTACAO);

  if (guardado !== null && guardado !== "") return guardado;

  // Não `crypto.randomUUID()`: ele só existe em HTTPS ou localhost, e a estação
  // que abre o sistema por `http://NOME-DO-SERVIDOR:3000` quebrava aqui, ao
  // montar o caixa (ADR-0028).
  const novo = novoIdentificador();
  globalThis.localStorage.setItem(CHAVE_ESTACAO, novo);

  return novo;
}
