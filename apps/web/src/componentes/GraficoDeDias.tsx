import { formatarDinheiro } from "@erp/ui";
import { type KeyboardEvent, type ReactNode, useState } from "react";

import { diaDaSemana, formatarDiaCurto } from "../periodo.js";

export interface DiaVendido {
  /** `AAAA-MM-DD`. */
  readonly dia: string;
  readonly quantidadeVendas: number;
  readonly total: string;
}

/**
 * Vendas dia a dia, em colunas.
 *
 * ### O valor aparece numa linha fixa, não num balão
 *
 * Balão cobre a coluna vizinha e some do dedo em tela de toque. A linha em cima
 * do gráfico mostra o dia apontado — com o mouse, com as setas do teclado ou com
 * o toque — e, sem ninguém apontar, o melhor dia do período.
 *
 * ### O gráfico tem uma tabela gêmea
 *
 * Desenho não se copia para o caderno nem é lido por leitor de tela. "Ver em
 * números" traz os mesmos valores.
 */
export function GraficoDeDias({
  dias,
  hoje,
}: {
  readonly dias: readonly DiaVendido[];
  readonly hoje: string;
}): ReactNode {
  const [apontado, setApontado] = useState<number>();

  const maior = dias.reduce<DiaVendido | undefined>(
    (atual, dia) => (BigInt(dia.total) > BigInt(atual?.total ?? "0") ? dia : atual),
    undefined,
  );

  if (maior === undefined) {
    return (
      <p className="py-6 text-tinta-suave">
        Nenhuma venda nos últimos {dias.length} dias. Assim que o caixa vender, o
        movimento aparece aqui.
      </p>
    );
  }

  // Só para desenhar: a altura em pixels não precisa do centavo exato.
  const topo = topoDoEixo(Number(maior.total));
  const altura = (total: string): number => Math.max(0, (Number(total) / topo) * 100);
  const mostrado = apontado === undefined ? maior : (dias[apontado] ?? maior);

  function aoTeclar(evento: KeyboardEvent): void {
    const atual = apontado ?? dias.length - 1;
    const destino: Readonly<Record<string, number>> = {
      ArrowLeft: apontado === undefined ? atual : atual - 1,
      ArrowRight: atual + 1,
      Home: 0,
      End: dias.length - 1,
    };
    const proximo = destino[evento.key];
    if (proximo === undefined) return;

    evento.preventDefault();
    setApontado(Math.min(dias.length - 1, Math.max(0, proximo)));
  }

  return (
    <div>
      <p aria-live="polite" className="text-sm text-tinta-suave">
        {apontado === undefined ? "Melhor dia: " : ""}
        {rotuloDoDia(mostrado.dia, hoje)} ·{" "}
        <strong className="text-tinta">{formatarDinheiro(mostrado.total)}</strong> em{" "}
        {contarVendas(mostrado.quantidadeVendas)}
      </p>

      <div
        role="group"
        tabIndex={0}
        aria-label="Gráfico de vendas por dia. Use as setas para ver cada dia."
        className="mt-4 grid grid-cols-[auto_1fr] gap-x-2"
        onKeyDown={aoTeclar}
        onBlur={() => {
          setApontado(undefined);
        }}
        onPointerLeave={() => {
          setApontado(undefined);
        }}
      >
        <div
          aria-hidden="true"
          className="flex h-40 flex-col justify-between text-right text-xs text-tinta-suave tabular-nums"
        >
          {/* Altura zero: cada número fica centrado na linha dele, e não acima. */}
          {[valorDoEixo(topo), valorDoEixo(topo / 2), "0"].map((marca) => (
            <span key={marca} className="flex h-0 items-center justify-end">
              {marca}
            </span>
          ))}
        </div>

        <div aria-hidden="true" className="relative h-40">
          <div className="absolute inset-x-0 top-0 border-t border-borda" />
          <div className="absolute inset-x-0 top-1/2 border-t border-borda" />
          <div className="absolute inset-x-0 bottom-0 border-t border-borda" />
          <div className="absolute inset-0 flex">
            {dias.map((dia, indice) => (
              // A área sensível é a faixa inteira do dia: o dia fraco tem uma
              // coluna de três pixels, e ninguém acerta três pixels.
              <div
                key={dia.dia}
                data-dia={dia.dia}
                className={`flex h-full flex-1 items-end justify-center px-px ${
                  apontado === indice ? "bg-papel-fundo" : ""
                }`}
                onPointerEnter={() => {
                  setApontado(indice);
                }}
                onPointerDown={() => {
                  setApontado(indice);
                }}
              >
                <div
                  className={`w-full max-w-6 rounded-t-sm ${
                    dia.dia === hoje ? "bg-acao" : "bg-acao-media"
                  }`}
                  style={{ height: `${String(altura(dia.total))}%` }}
                />
              </div>
            ))}
          </div>
        </div>

        <span />
        <div aria-hidden="true" className="mt-1 flex text-xs text-tinta-suave">
          {dias.map((dia) => (
            <span
              key={dia.dia}
              className={`flex-1 text-center leading-tight ${
                dia.dia === hoje ? "font-semibold text-tinta" : ""
              }`}
            >
              <span className="hidden sm:block">{diaDaSemana(dia.dia, "short")}</span>
              {Number(dia.dia.slice(8))}
            </span>
          ))}
        </div>
      </div>

      <details className="mt-4">
        <summary className="flex min-h-alvo cursor-pointer items-center text-acao">
          Ver em números
        </summary>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-borda text-sm text-tinta-suave">
                <th className="py-2 font-medium">Dia</th>
                <th className="py-2 pl-4 text-right font-medium">Vendas</th>
                <th className="py-2 pl-4 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {[...dias].reverse().map((dia) => (
                <tr key={dia.dia} className="border-b border-borda last:border-0">
                  <td className="py-2 text-tinta">{rotuloDoDia(dia.dia, hoje)}</td>
                  <td className="py-2 pl-4 text-right font-numero">
                    {dia.quantidadeVendas}
                  </td>
                  <td className="py-2 pl-4 text-right font-numero whitespace-nowrap">
                    {formatarDinheiro(dia.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export function contarVendas(quantidade: number): string {
  return quantidade === 1 ? "1 venda" : `${String(quantidade)} vendas`;
}

function rotuloDoDia(dia: string, hoje: string): string {
  const data = `${diaDaSemana(dia, "long")}, ${formatarDiaCurto(dia)}`;

  return dia === hoje ? `hoje, ${data}` : data;
}

/** O primeiro número redondo (1, 2, 4, 5 ou 10 e seus décuplos) que cabe tudo. */
function topoDoEixo(centavos: number): number {
  const reais = Math.max(1, centavos / 100);
  const ordem = 10 ** Math.floor(Math.log10(reais));
  const passo = [1, 2, 4, 5, 10].find((atual) => atual * ordem >= reais) ?? 10;

  return passo * ordem * 100;
}

function valorDoEixo(centavos: number): string {
  const reais = centavos / 100;

  return reais >= 10_000
    ? `${(reais / 1000).toLocaleString("pt-BR")} mil`
    : reais.toLocaleString("pt-BR");
}
