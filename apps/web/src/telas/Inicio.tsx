import { mensagemDe, useSessao } from "@erp/cliente-api";
import {
  Botao,
  Carregando,
  ErroDeTela,
  formatarDinheiro,
  formatarQuantidade,
} from "@erp/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";

import {
  contarVendas,
  type DiaVendido,
  GraficoDeDias,
} from "../componentes/GraficoDeDias.js";
import type { Destino } from "../destino.js";
import { diaDaSemana, diaLocal, formatarDia, formatarDiaCurto } from "../periodo.js";

/**
 * Início — como está o dia, e o que não pode esperar.
 *
 * ### Todo aviso leva ao lugar de resolver
 *
 * Um painel que só informa deixa o dono procurando a tela certa. Cada linha tem
 * um botão que já abre a lista filtrada, com o mesmo número de itens do aviso.
 *
 * ### Atualiza quando alguém olha, e não sozinho
 *
 * Buscar de minuto em minuto renovaria a sessão para sempre: o computador do
 * escritório, abandonado, nunca pediria a senha de novo. Voltar para a janela
 * atualiza, o botão também, e a hora dos números está sempre à vista.
 */

interface Vendido {
  readonly quantidadeVendas: number;
  readonly total: string;
}

interface Aviso {
  readonly tipo: string;
  readonly quantidade: number;
  readonly total?: string;
}

interface CaixaAberto {
  readonly id: string;
  readonly operadorNome: string;
  readonly abertaEm: string;
  readonly quantidadeVendas: number;
  readonly totalVendido: string;
  readonly deOutroDia: boolean;
}

interface Painel {
  /** O dia **da loja**, que pode não ser o do computador de quem olha. */
  readonly hoje: string;
  readonly atualizadoEm: string;
  readonly vendas: {
    readonly hoje: Vendido;
    readonly semanaPassada: Vendido;
    readonly mes: Vendido;
    readonly mesPassado: Vendido;
    readonly porDia: readonly DiaVendido[];
    readonly maisVendidosHoje: readonly {
      readonly produtoId: string;
      readonly descricao: string;
      readonly unidade: string;
      readonly quantidade: string;
      readonly total: string;
    }[];
  };
  readonly lucroDeHoje?: { readonly lucro: string; readonly vendidoSemCusto: string };
  readonly caixasAbertos: readonly CaixaAberto[];
  readonly avisos: readonly Aviso[];
}

type AoIr = (destino: Destino) => void;

/** Menos que isso, alternar entre janelas não refaz a consulta. */
const IDADE_PARA_ATUALIZAR_MS = 60_000;

export function Inicio({ aoIr }: { readonly aoIr: AoIr }): ReactNode {
  const { cliente: api } = useSessao();
  const [painel, setPainel] = useState<Painel>();
  const [erro, setErro] = useState<string>();
  const [buscando, setBuscando] = useState(false);
  const ocupado = useRef(false);
  const buscadoEm = useRef(0);

  async function carregar(): Promise<void> {
    if (ocupado.current) return;
    ocupado.current = true;
    buscadoEm.current = Date.now();
    setBuscando(true);

    try {
      setPainel(await api.requisitar<Painel>("/api/painel"));
      setErro(undefined);
    } catch (causa) {
      setErro(mensagemDe(causa));
    } finally {
      ocupado.current = false;
      setBuscando(false);
    }
  }

  // Sempre a versão da última renderização, sem reinscrever o ouvinte a cada uma.
  const recarregar = useRef(carregar);
  recarregar.current = carregar;

  useEffect(() => {
    if (buscadoEm.current === 0) void recarregar.current();

    const aoVoltar = (): void => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - buscadoEm.current < IDADE_PARA_ATUALIZAR_MS) return;
      void recarregar.current();
    };

    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);

    return () => {
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
    };
  }, []);

  if (painel === undefined) {
    return erro === undefined ? (
      <Carregando oQue="o dia da loja" />
    ) : (
      <ErroDeTela mensagem={erro} aoTentarDeNovo={() => void carregar()} />
    );
  }

  return (
    <section className="flex flex-col gap-6" aria-busy={buscando}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-tinta">Início</h1>
          <p className="text-sm text-tinta-suave">
            {diaDaSemana(painel.hoje, "long")}, {formatarDia(painel.hoje)} · números das{" "}
            {hora(painel.atualizadoEm)}
          </p>
        </div>
        <Botao
          tom="secundario"
          ocupado={buscando}
          rotuloOcupado="Atualizando…"
          onClick={() => void carregar()}
        >
          Atualizar
        </Botao>
      </header>

      {erro !== undefined && (
        // Os números antigos continuam na tela, com a hora deles: apagá-los por
        // uma falha de rede tiraria do dono o que ele já sabia.
        <p
          role="alert"
          className="rounded-md border border-atencao bg-atencao-suave px-3 py-2 text-tinta"
        >
          Não deu para atualizar: {erro} Os números abaixo são das{" "}
          {hora(painel.atualizadoEm)}.
        </p>
      )}

      <Vendas painel={painel} aoIr={aoIr} />
      <Avisos avisos={painel.avisos} caixas={painel.caixasAbertos} aoIr={aoIr} />

      <Quadro titulo="Vendas dos últimos 14 dias">
        <GraficoDeDias dias={painel.vendas.porDia} hoje={painel.hoje} />
      </Quadro>

      <div className="grid items-start gap-6 md:grid-cols-2">
        <MaisVendidos itens={painel.vendas.maisVendidosHoje} />
        <CaixasAbertos caixas={painel.caixasAbertos} />
      </div>
    </section>
  );
}

function Quadro({
  titulo,
  children,
}: {
  readonly titulo: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section aria-label={titulo} className="rounded-lg border border-borda bg-papel p-5">
      <h2 className="mb-3 text-lg font-semibold text-tinta">{titulo}</h2>
      {children}
    </section>
  );
}

function Vendas({
  painel,
  aoIr,
}: {
  readonly painel: Painel;
  readonly aoIr: AoIr;
}): ReactNode {
  const { hoje, semanaPassada, mes, mesPassado } = painel.vendas;
  const lucro = painel.lucroDeHoje;
  const diaComparado = painel.vendas.porDia.at(-8)?.dia;

  return (
    <div className="grid gap-6 md:grid-cols-3">
      <section
        aria-label="Vendido hoje"
        className="rounded-lg border border-borda bg-papel p-5 md:col-span-2"
      >
        <h2 className="text-sm text-tinta-suave">Vendido hoje</h2>
        <p className="text-total leading-tight font-semibold text-tinta">
          {formatarDinheiro(hoje.total)}
        </p>
        {diaComparado !== undefined && (
          <Comparacao
            agora={hoje.total}
            antes={semanaPassada.total}
            comQue={`${diaDaSemana(diaComparado, "long")}, ${formatarDiaCurto(diaComparado)}, até esta hora`}
          />
        )}

        <dl className="mt-4 flex flex-wrap gap-x-10 gap-y-3">
          <div>
            <dt className="text-sm text-tinta-suave">Vendas</dt>
            <dd className="text-lg text-tinta">{hoje.quantidadeVendas}</dd>
          </div>
          {lucro !== undefined && (
            <div>
              <dt className="text-sm text-tinta-suave">Lucro sobre a mercadoria</dt>
              <dd className="text-lg text-tinta">{formatarDinheiro(lucro.lucro)}</dd>
              {BigInt(lucro.vendidoSemCusto) > 0n && (
                <dd className="text-sm text-tinta-suave">
                  Sem contar {formatarDinheiro(lucro.vendidoSemCusto)} em produtos sem
                  custo cadastrado.
                </dd>
              )}
            </div>
          )}
        </dl>
      </section>

      <section
        aria-label="Vendido neste mês"
        className="flex flex-col rounded-lg border border-borda bg-papel p-5"
      >
        <h2 className="text-sm text-tinta-suave">Vendido neste mês</h2>
        <p className="text-2xl font-semibold text-tinta">{formatarDinheiro(mes.total)}</p>
        <Comparacao
          agora={mes.total}
          antes={mesPassado.total}
          comQue="o mês passado, até o mesmo dia"
        />
        <Botao
          tom="secundario"
          className="mt-4 self-start"
          onClick={() => {
            aoIr({ secao: "RELATORIOS" });
          }}
        >
          Ver relatórios
        </Botao>
      </section>
    </div>
  );
}

/** Diz a diferença em palavras; a seta e a cor só a reforçam. */
function Comparacao({
  agora,
  antes,
  comQue,
}: {
  readonly agora: string;
  readonly antes: string;
  readonly comQue: string;
}): ReactNode {
  const base = BigInt(antes);
  const diferenca = BigInt(agora) - base;

  // Porcentagem sobre zero não existe, e sobre negativo sai com sinal trocado.
  if (base <= 0n) {
    return (
      <p className="mt-1 text-sm text-tinta-suave">
        Sem vendas para comparar com {comQue}.
      </p>
    );
  }

  const modulo = diferenca < 0n ? -diferenca : diferenca;
  const porcento = (modulo * 100n + base / 2n) / base;

  if (porcento === 0n) {
    return (
      <p className="mt-1 text-sm text-tinta-suave">
        Praticamente igual a {comQue} ({formatarDinheiro(base)}).
      </p>
    );
  }

  const subiu = diferenca > 0n;

  return (
    <p className="mt-1 text-sm text-tinta-suave">
      <span aria-hidden="true" className={subiu ? "text-ok" : "text-erro"}>
        {subiu ? "▲" : "▼"}
      </span>{" "}
      <strong className="text-tinta">
        {porcento.toString()}% {subiu ? "a mais" : "a menos"}
      </strong>{" "}
      que {comQue} ({formatarDinheiro(base)}).
    </p>
  );
}

interface AvisoEscrito {
  readonly texto: string;
  readonly botao: string;
  readonly destino: Destino;
}

function Avisos({
  avisos,
  caixas,
  aoIr,
}: {
  readonly avisos: readonly Aviso[];
  readonly caixas: readonly CaixaAberto[];
  readonly aoIr: AoIr;
}): ReactNode {
  // Um tipo que esta versão da tela não conhece é ignorado, e não quebra o resto.
  const escritos = avisos.flatMap((aviso) => {
    const escrito = escreverAviso(aviso, caixas);
    return escrito === undefined ? [] : [{ tipo: aviso.tipo, ...escrito }];
  });

  return (
    <Quadro titulo="Precisa de atenção">
      {escritos.length === 0 ? (
        <p className="text-tinta-suave">
          <span aria-hidden="true" className="text-ok">
            ✓
          </span>{" "}
          Nada pendente agora.
        </p>
      ) : (
        <ul className="flex flex-col">
          {escritos.map((aviso) => (
            <li
              key={aviso.tipo}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-borda py-2 last:border-0"
            >
              <span className="min-w-60 flex-1 text-tinta">{aviso.texto}</span>
              <Botao
                tom="secundario"
                onClick={() => {
                  aoIr(aviso.destino);
                }}
              >
                {aviso.botao}
              </Botao>
            </li>
          ))}
        </ul>
      )}
    </Quadro>
  );
}

function escreverAviso(
  aviso: Aviso,
  caixas: readonly CaixaAberto[],
): AvisoEscrito | undefined {
  const { quantidade } = aviso;
  const varios = quantidade > 1;
  const conta = `${String(quantidade)} ${varios ? "contas" : "conta"}`;
  const total = formatarDinheiro(aviso.total ?? "0");

  switch (aviso.tipo) {
    case "COPIA_DE_SEGURANCA":
      return {
        texto:
          "A cópia de segurança não está em dia. Se este computador falhar, a loja perde o que não foi copiado.",
        botao: "Ver cópias",
        destino: { secao: "COPIAS" },
      };
    case "PAGAR_VENCIDAS":
      return {
        texto: `${conta} a pagar ${varios ? "vencidas" : "vencida"}: ${total}.`,
        botao: "Ver vencidas a pagar",
        destino: { secao: "FINANCEIRO", aba: "PAGAR", apenasVencidos: true },
      };
    case "PAGAR_HOJE":
      return {
        texto: `${conta} a pagar ${varios ? "vencem" : "vence"} hoje: ${total}.`,
        botao: "Ver contas a pagar",
        destino: { secao: "FINANCEIRO", aba: "PAGAR", apenasVencidos: false },
      };
    case "RECEBER_VENCIDAS":
      return {
        texto: `${conta} a receber ${varios ? "vencidas" : "vencida"}: ${total}.`,
        botao: "Ver quem deve",
        destino: { secao: "FINANCEIRO", aba: "RECEBER", apenasVencidos: true },
      };
    case "CAIXA_DE_OUTRO_DIA": {
      const maisAntigo = caixas.find((caixa) => caixa.deOutroDia);

      return {
        texto: varios
          ? `${String(quantidade)} caixas ficaram abertos de um dia para o outro.`
          : "Um caixa ficou aberto de um dia para o outro.",
        botao: "Ver caixas",
        destino: {
          secao: "CAIXAS",
          ...(maisAntigo === undefined
            ? {}
            : { desde: diaLocal(new Date(maisAntigo.abertaEm)) }),
        },
      };
    }
    case "ESTOQUE_NEGATIVO":
      return {
        texto: varios
          ? `${String(quantidade)} produtos com estoque negativo: falta lançar a entrada.`
          : "1 produto com estoque negativo: falta lançar a entrada.",
        botao: "Ver negativos",
        destino: { secao: "ESTOQUE", situacao: "NEGATIVO" },
      };
    case "ESTOQUE_ABAIXO_DO_MINIMO":
      return {
        texto: varios
          ? `${String(quantidade)} produtos abaixo do estoque mínimo.`
          : "1 produto abaixo do estoque mínimo.",
        botao: "Ver o que repor",
        destino: { secao: "ESTOQUE", situacao: "ABAIXO_DO_MINIMO" },
      };
    default:
      return undefined;
  }
}

function MaisVendidos({
  itens,
}: {
  readonly itens: Painel["vendas"]["maisVendidosHoje"];
}): ReactNode {
  return (
    <Quadro titulo="Mais vendidos hoje">
      {itens.length === 0 ? (
        <p className="text-tinta-suave">Nenhuma venda hoje ainda.</p>
      ) : (
        <ol className="flex flex-col">
          {itens.map((item) => (
            <Linha
              key={item.produtoId}
              nome={item.descricao}
              detalhe={`${formatarQuantidade(item.quantidade)} ${item.unidade.toLowerCase()}`}
              valor={formatarDinheiro(item.total)}
            />
          ))}
        </ol>
      )}
    </Quadro>
  );
}

function CaixasAbertos({
  caixas,
}: {
  readonly caixas: readonly CaixaAberto[];
}): ReactNode {
  return (
    <Quadro titulo="Caixas abertos agora">
      {caixas.length === 0 ? (
        <p className="text-tinta-suave">Nenhum caixa aberto.</p>
      ) : (
        <ul className="flex flex-col">
          {caixas.map((caixa) => (
            <Linha
              key={caixa.id}
              nome={caixa.operadorNome}
              detalhe={`desde ${
                caixa.deOutroDia
                  ? `${formatarDiaCurto(diaLocal(new Date(caixa.abertaEm)))}, `
                  : ""
              }${hora(caixa.abertaEm)} · ${contarVendas(caixa.quantidadeVendas)}`}
              valor={formatarDinheiro(caixa.totalVendido)}
            />
          ))}
        </ul>
      )}
    </Quadro>
  );
}

function Linha(props: {
  readonly nome: string;
  readonly detalhe: string;
  readonly valor: string;
}): ReactNode {
  return (
    <li className="flex items-baseline justify-between gap-4 border-b border-borda py-2 last:border-0">
      <span className="min-w-0 text-tinta">
        {props.nome}
        <span className="block text-sm text-tinta-suave">{props.detalhe}</span>
      </span>
      <span className="font-numero whitespace-nowrap text-tinta">{props.valor}</span>
    </li>
  );
}

function hora(instante: string): string {
  return new Date(instante).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
