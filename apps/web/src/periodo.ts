/**
 * Datas de calendário na tela, sempre no fuso de quem está olhando.
 *
 * `toISOString().slice(0, 10)` devolve o dia de Greenwich: em Brasília, a partir
 * das 21h ele já responde **amanhã**, e a tela abria num dia sem movimento bem
 * na hora do fechamento.
 */

export interface Periodo {
  /** `AAAA-MM-DD`, inclusivo. */
  readonly de: string;
  /** `AAAA-MM-DD`, inclusivo. */
  readonly ate: string;
}

export function diaLocal(data: Date = new Date()): string {
  const mes = String(data.getMonth() + 1).padStart(2, "0");
  const dia = String(data.getDate()).padStart(2, "0");

  return `${String(data.getFullYear())}-${mes}-${dia}`;
}

/** Os períodos que o lojista pede pelo nome, sem abrir calendário. */
export const ATALHOS: readonly {
  readonly rotulo: string;
  readonly periodo: (hoje: Date) => Periodo;
}[] = [
  { rotulo: "Hoje", periodo: (hoje) => entre(hoje, 0, 0) },
  { rotulo: "Ontem", periodo: (hoje) => entre(hoje, -1, -1) },
  { rotulo: "Últimos 7 dias", periodo: (hoje) => entre(hoje, -6, 0) },
  {
    rotulo: "Este mês",
    periodo: (hoje) => ({
      de: diaLocal(new Date(hoje.getFullYear(), hoje.getMonth(), 1)),
      ate: diaLocal(hoje),
    }),
  },
  {
    rotulo: "Mês passado",
    // Dia zero deste mês é o último do anterior, com 28, 30 ou 31 dias.
    periodo: (hoje) => ({
      de: diaLocal(new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1)),
      ate: diaLocal(new Date(hoje.getFullYear(), hoje.getMonth(), 0)),
    }),
  },
];

/** `2026-08-01` → `01/08/2026`, sem passar por `Date` nem por fuso. */
export function formatarDia(dia: string): string {
  return dia.split("-").reverse().join("/");
}

/** `2026-08-01` → `01/08`. */
export function formatarDiaCurto(dia: string): string {
  return dia.slice(5).split("-").reverse().join("/");
}

/** `2026-08-01` → "sábado" ou "sáb". A data é montada no fuso de quem olha. */
export function diaDaSemana(dia: string, tamanho: "long" | "short"): string {
  const [ano = 0, mes = 1, numero = 1] = dia.split("-").map(Number);

  return new Date(ano, mes - 1, numero)
    .toLocaleDateString("pt-BR", { weekday: tamanho })
    .replace(".", "");
}

function entre(hoje: Date, inicio: number, fim: number): Periodo {
  const somar = (dias: number): string =>
    diaLocal(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + dias));

  return { de: somar(inicio), ate: somar(fim) };
}
