import type { PeriodosDoPainel } from "@erp/database";
import { z } from "zod";

/**
 * Período de relatório, do que o usuário digitou ao que o banco compara.
 *
 * ### O dia é o da loja, não o de Greenwich
 *
 * O banco guarda instantes em UTC, e Brasília está três horas atrás. Tomar
 * `toISOString().slice(0, 10)` como "hoje" acerta até as 21h — e a partir daí
 * responde **amanhã**. A loja que fecha às 22h via a última hora de movimento
 * cair no relatório do dia seguinte, todos os dias, sem erro nenhum na tela.
 *
 * O fuso vem de `FUSO_HORARIO`, e na falta dele o da própria máquina: o servidor
 * mora dentro da loja (ADR-0001), então o relógio dele é o relógio dela.
 */

const UM_DIA = 24 * 60 * 60 * 1000;

/** Um ano e o dia bissexto: teto que mantém a consulta limitada por construção. */
const MAXIMO_DE_DIAS = 366;

export const consultaPeriodo = z.object({
  de: z.iso.date().optional(),
  ate: z.iso.date().optional(),
});

export interface Periodo {
  /** Dias de calendário da loja, como o usuário os escreveu. */
  readonly primeiroDia: string;
  readonly ultimoDia: string;
  /** Início, inclusivo. */
  readonly de: Date;
  /** Fim, **exclusivo**: a meia-noite que encerra o último dia. */
  readonly ate: Date;
}

/** O dia de calendário, `AAAA-MM-DD`, em que o instante cai no fuso dado. */
export function diaCivil(instante: Date, fuso: string): string {
  // `en-CA` é o único idioma que o Intl formata em ordem ISO.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instante);
}

/**
 * Meio-dia UTC do dia de calendário da loja.
 *
 * É a convenção com que o vencimento é gravado, e o domínio compara os dois por
 * dia. Passar o instante cru faria a conta que vence hoje aparecer **vencida** a
 * partir das 21h — e a cobrança iria para quem está em dia.
 */
export function meioDiaCivil(instante: Date, fuso: string): Date {
  return new Date(`${diaCivil(instante, fuso)}T12:00:00.000Z`);
}

/** O instante em que o dia começa no fuso dado. */
export function inicioDoDia(dia: string, fuso: string): Date {
  const meiaNoiteUtc = new Date(`${dia}T00:00:00.000Z`);
  const palpite = new Date(meiaNoiteUtc.getTime() - deslocamento(meiaNoiteUtc, fuso));

  // O deslocamento foi medido na meia-noite UTC, que não é a da loja. Perto de
  // uma virada de horário de verão os dois diferem, e a segunda medida corrige.
  return new Date(meiaNoiteUtc.getTime() - deslocamento(palpite, fuso));
}

/**
 * Interpreta o período pedido. O padrão é o dia de hoje.
 *
 * Devolve `undefined` quando ele não faz sentido — invertido ou longo demais.
 * Período invertido devolveria lista vazia, que se lê como "não vendeu nada".
 */
export function interpretarPeriodo(
  pedido: z.infer<typeof consultaPeriodo>,
  agora: Date,
  fuso: string,
): Periodo | undefined {
  const primeiroDia = pedido.de ?? pedido.ate ?? diaCivil(agora, fuso);
  const ultimoDia = pedido.ate ?? primeiroDia;

  const dias = (Date.parse(ultimoDia) - Date.parse(primeiroDia)) / UM_DIA + 1;
  if (dias < 1 || dias > MAXIMO_DE_DIAS) return undefined;

  return {
    primeiroDia,
    ultimoDia,
    de: inicioDoDia(primeiroDia, fuso),
    ate: inicioDoDia(somarDias(ultimoDia, 1), fuso),
  };
}

/** Duas semanas: cada dia aparece ao lado do mesmo dia da semana anterior. */
const DIAS_NO_GRAFICO = 14;

/**
 * Os intervalos que o painel compara.
 *
 * ### Compara com a mesma hora, não com o dia inteiro
 *
 * Às 10h, "hoje contra a terça passada inteira" diria todo dia que a loja está
 * indo mal. E contra a **mesma** terça porque sábado não se compara com sexta.
 *
 * ### O mês passado para no mesmo dia
 *
 * Dia 31 de março contra fevereiro compara com fevereiro inteiro: não há dia 31.
 */
export function periodosDoPainel(agora: Date, fuso: string): PeriodosDoPainel {
  const hoje = diaCivil(agora, fuso);
  const inicioDeHoje = inicioDoDia(hoje, fuso);
  const decorrido = agora.getTime() - inicioDeHoje.getTime();
  const mesmaHora = (dia: string): Date =>
    new Date(inicioDoDia(dia, fuso).getTime() + decorrido);

  const ate = inicioDoDia(somarDias(hoje, 1), fuso);
  const semanaPassada = somarDias(hoje, -7);

  const primeiroDoMes = `${hoje.slice(0, 8)}01`;
  const inicioDoMes = inicioDoDia(primeiroDoMes, fuso);
  const primeiroDoMesPassado = `${somarDias(primeiroDoMes, -1).slice(0, 8)}01`;
  const mesmoDiaDoMesPassado = mesmaHora(
    somarDias(primeiroDoMesPassado, Number(hoje.slice(8)) - 1),
  );

  return {
    hoje: { de: inicioDeHoje, ate },
    semanaPassada: {
      de: inicioDoDia(semanaPassada, fuso),
      ate: mesmaHora(semanaPassada),
    },
    mes: { de: inicioDoMes, ate },
    mesPassado: {
      de: inicioDoDia(primeiroDoMesPassado, fuso),
      ate: mesmoDiaDoMesPassado < inicioDoMes ? mesmoDiaDoMesPassado : inicioDoMes,
    },
    dias: Array.from({ length: DIAS_NO_GRAFICO }, (_, indice) =>
      somarDias(hoje, indice + 1 - DIAS_NO_GRAFICO),
    ),
    inicioDoGrafico: inicioDoDia(somarDias(hoje, 1 - DIAS_NO_GRAFICO), fuso),
    fuso,
  };
}

/** Soma dias a uma data de calendário, sem hora e portanto sem fuso. */
function somarDias(dia: string, dias: number): string {
  return new Date(Date.parse(dia) + dias * UM_DIA).toISOString().slice(0, 10);
}

/** Quanto o relógio da loja está à frente do UTC, em milissegundos. */
function deslocamento(instante: Date, fuso: string): number {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: fuso,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(instante);

  const parte = (tipo: Intl.DateTimeFormatPartTypes): number =>
    Number(partes.find((atual) => atual.type === tipo)?.value);

  return (
    Date.UTC(
      parte("year"),
      parte("month") - 1,
      parte("day"),
      parte("hour"),
      parte("minute"),
      parte("second"),
    ) - instante.getTime()
  );
}
