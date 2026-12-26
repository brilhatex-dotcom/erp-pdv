import type { Identificador } from "../../shared/Identificador.js";
import { Dinheiro } from "../../valores/Dinheiro.js";
import type { OrigemMovimento } from "../MovimentoEstoque.js";
import type { TipoMovimento } from "../TipoMovimento.js";

import type { LancamentoDeContagem } from "./LancamentoDeContagem.js";

/** O que a conferência precisa saber de um movimento de estoque. */
export interface MovimentoConferido {
  readonly tipo: TipoMovimento;
  /** Milésimos, com sinal. */
  readonly delta: bigint;
  readonly origem: OrigemMovimento;
  /** Quando a mercadoria se mexeu. */
  readonly ocorridoEm: Date;
  /** Quando o sistema soube. */
  readonly registradoEm: Date;
}

export type MotivoParaRecontar =
  /** O produto saiu ou entrou entre a contagem de um lugar e a do outro. */
  | "MEXEU_ENTRE_CONTAGENS"
  /** A nota é do dia da contagem, e nota não tem hora. */
  | "COMPRA_NO_DIA";

export type ResultadoDoProduto =
  | {
      readonly situacao: "CONFERIDO";
      /** Milésimos. */
      readonly contado: bigint;
      /** O saldo do sistema **na hora em que o produto foi contado**. */
      readonly esperado: bigint;
      /** `contado − esperado`: positivo é sobra, negativo é falta. */
      readonly diferenca: bigint;
    }
  | {
      readonly situacao: "RECONTAR";
      readonly contado: bigint;
      readonly motivo: MotivoParaRecontar;
    };

const HORA_MS = 60 * 60_000;

/**
 * Compara o que se contou com o que o sistema achava **naquela hora**.
 *
 * ### Por que não com o saldo de agora
 *
 * A loja vende enquanto conta. O sistema dizia 20, a prateleira tinha 18 às
 * 10h, e até o fim do dia saíram mais 3: o saldo de agora é 17, e comparar 18
 * com 17 daria uma sobra de 1 onde faltam 2. Desfazendo do saldo o que se mexeu
 * depois das 10h volta-se aos 20, a falta é 2, e o estoque fica em 15 — que é o
 * que está na prateleira.
 *
 * ### Ajuste não é mercadoria andando
 *
 * Se alguém já corrigiu o saldo depois da contagem — um ajuste à mão, outra
 * contagem, o cancelamento de uma nota lançada por engano —, a prateleira não
 * mudou. Desfazer a correção junto com as vendas a aplicaria duas vezes.
 *
 * ### Quando não dá para saber, conta-se de novo
 *
 * Contou 10 na prateleira, vendeu 1, contou 5 no depósito: a que saiu estava
 * nos 10 ou não? Nenhuma conta responde. Chutar gravaria um estoque errado com
 * cara de conferido.
 */
export function conferirProduto(posicao: {
  /** Ao menos um. */
  readonly lancamentos: readonly LancamentoDeContagem[];
  /** Milésimos, agora. */
  readonly saldo: bigint;
  /** Os movimentos do produto desde pouco antes do primeiro lançamento. */
  readonly movimentos: readonly MovimentoConferido[];
}): ResultadoDoProduto {
  const instantes = posicao.lancamentos.map((atual) => atual.contadoEm.getTime());
  const primeiro = Math.min(...instantes);
  const ultimo = Math.max(...instantes);
  const contado = posicao.lancamentos.reduce(
    (soma, atual) => soma + (atual.quantidade?.milesimos ?? 0n),
    0n,
  );

  let depois = 0n;

  for (const movimento of semAjustes(posicao.movimentos)) {
    const quando = quandoSeMexeu(movimento, primeiro, ultimo);

    if (quando === "DEPOIS") depois += movimento.delta;
    else if (quando !== "ANTES") return { situacao: "RECONTAR", contado, motivo: quando };
  }

  const esperado = posicao.saldo - depois;

  return {
    situacao: "CONFERIDO",
    contado,
    esperado,
    diferenca: contado - esperado,
  };
}

/** Só o que mexeu com mercadoria de verdade. */
function semAjustes(
  movimentos: readonly MovimentoConferido[],
): readonly MovimentoConferido[] {
  const ehAjuste = ({ tipo }: MovimentoConferido): boolean =>
    tipo === "AJUSTE_POSITIVO" || tipo === "AJUSTE_NEGATIVO";

  // Nota cancelada: nem a entrada nem o estorno dela aconteceram na prateleira.
  const canceladas = new Set(
    movimentos
      .filter((atual) => ehAjuste(atual) && atual.origem.tipo === "COMPRA")
      .map((atual) => atual.origem.documentoId?.valor),
  );

  return movimentos.filter(
    (atual) =>
      !ehAjuste(atual) &&
      !(ehDeNota(atual) && canceladas.has(atual.origem.documentoId?.valor)),
  );
}

function ehDeNota({ tipo, origem }: MovimentoConferido): boolean {
  return tipo === "ENTRADA" && origem.tipo === "COMPRA";
}

function quandoSeMexeu(
  movimento: MovimentoConferido,
  primeiro: number,
  ultimo: number,
): "ANTES" | "DEPOIS" | MotivoParaRecontar {
  const ocorrido = movimento.ocorridoEm.getTime();

  if (ehDeNota(movimento) && ehDoMesmoDia(ocorrido, primeiro, ultimo)) {
    // Já lançada quando se contou: a mercadoria estava lá, e o sistema sabia.
    return movimento.registradoEm.getTime() <= primeiro ? "ANTES" : "COMPRA_NO_DIA";
  }

  if (ocorrido <= primeiro) return "ANTES";

  return ocorrido > ultimo ? "DEPOIS" : "MEXEU_ENTRE_CONTAGENS";
}

/**
 * A nota só tem data, gravada ao meio-dia de Greenwich — 9h em Brasília. O dia
 * dela na loja vai, então, de 9 horas antes a 15 horas depois. No resto do país
 * a borda desliza uma ou duas horas para dentro da madrugada, e o que se perde
 * ali é um pedido de recontagem a mais.
 */
function ehDoMesmoDia(nota: number, primeiro: number, ultimo: number): boolean {
  return ultimo >= nota - 9 * HORA_MS && primeiro < nota + 15 * HORA_MS;
}

/**
 * Até onde olhar para trás ao buscar os movimentos de um produto: o bastante
 * para achar a nota do mesmo dia, que tem hora de antes da contagem.
 *
 * `undefined` no produto mandado recontar: sem contagem não há o que comparar.
 */
export function inicioDaConferencia(
  lancamentos: readonly LancamentoDeContagem[],
): Date | undefined {
  if (lancamentos.length === 0) return undefined;

  const primeiro = Math.min(...lancamentos.map((atual) => atual.contadoEm.getTime()));

  return new Date(primeiro - 24 * HORA_MS);
}

/**
 * Quanto vale a diferença, com o sinal dela.
 *
 * `undefined` quando não se sabe o custo: falta de R$ 0,00 diria ao dono que
 * não perdeu nada (ADR-0029).
 */
export function valorDaDiferenca(
  diferenca: bigint,
  custo: Dinheiro | undefined,
): Dinheiro | undefined {
  return custo?.escalar(diferenca, 1000n);
}

/** Custo médio do estoque; sem ele, o do cadastro. Zero é "não informado". */
export function custoParaValorar(
  custoMedio: Dinheiro,
  custoDoCadastro: Dinheiro,
): Dinheiro | undefined {
  if (!custoMedio.ehZero()) return custoMedio;

  return custoDoCadastro.ehZero() ? undefined : custoDoCadastro;
}

/** Uma diferença já com o seu valor, na tela ou no resumo. */
export interface DiferencaValorada {
  /** Milésimos, com sinal. */
  readonly diferenca: bigint;
  readonly valor: Dinheiro | undefined;
}

export interface ResumoDasDiferencas {
  readonly comDiferenca: number;
  /** Zero ou negativo. */
  readonly falta: Dinheiro;
  readonly sobra: Dinheiro;
  /** Quantos têm diferença e não entraram nas somas, por não terem custo. */
  readonly semCusto: number;
}

/**
 * Falta e sobra separadas, e nunca o saldo das duas: R$ 500 de carne que sumiu
 * não se pagam com R$ 500 de arroz que apareceu, e "R$ 0,00" esconderia ambos.
 */
export function resumirDiferencas(
  itens: readonly DiferencaValorada[],
): ResumoDasDiferencas {
  const diferentes = itens.filter((item) => item.diferenca !== 0n);
  let falta = Dinheiro.zero();
  let sobra = Dinheiro.zero();

  for (const { valor } of diferentes) {
    if (valor === undefined) continue;
    if (valor.ehNegativo()) falta = falta.somar(valor);
    else sobra = sobra.somar(valor);
  }

  return {
    comDiferenca: diferentes.length,
    falta,
    sobra,
    semCusto: diferentes.filter((item) => item.valor === undefined).length,
  };
}

/**
 * O maior prejuízo em cima, que é por onde o dono começa a olhar. Sem custo não
 * há prejuízo conhecido: fica entre as faltas e as sobras.
 */
export function maioresPerdasPrimeiro(
  um: DiferencaValorada,
  outro: DiferencaValorada,
): number {
  const [aqui, la] = [um.valor?.centavos ?? 0n, outro.valor?.centavos ?? 0n];

  return aqui === la
    ? Number(um.diferenca > outro.diferenca) - Number(um.diferenca < outro.diferenca)
    : Number(aqui > la) - Number(aqui < la);
}

/** O resultado de um produto como fica guardado depois da confirmação. */
export interface ItemConfirmado {
  readonly produtoId: Identificador;
  readonly contado: bigint;
  readonly esperado: bigint;
  /** Congelado na confirmação, pelo mesmo motivo do custo da venda. */
  readonly custo: Dinheiro | undefined;
}
