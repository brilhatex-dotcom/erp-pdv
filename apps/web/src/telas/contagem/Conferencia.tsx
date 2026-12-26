import { mensagemDe, useSessao } from "@erp/cliente-api";
import {
  Botao,
  Carregando,
  ErroDeTela,
  formatarDinheiro,
  formatarQuantidade,
} from "@erp/ui";
import { type ReactNode, useState } from "react";

import { haQuantoTempo } from "../CopiasDeSeguranca.js";
import { Aviso } from "../../componentes/Aviso.js";
import {
  CAMINHO_DAS_CONTAGENS,
  comUnidade,
  Pergunta,
  quando,
  type Situacao,
  useLeitura,
} from "./comum.js";

/**
 * A comparação do contado com o esperado, e a decisão de corrigir o estoque.
 *
 * O que impede de confirmar vem antes de tudo; depois o tamanho do prejuízo, e
 * só então a lista. Quem confere quer saber "quanto sumiu", e não ler tabela.
 */

interface Identificado {
  readonly produtoId: string;
  readonly sku: string;
  readonly descricao: string;
  readonly unidade: string;
}

interface Diferenca extends Identificado {
  readonly contado: string;
  readonly esperado: string;
  readonly diferenca: string;
  /** Centavos, com sinal. Ausente sem custo, ou sem permissão de vê-lo. */
  readonly valor?: string;
}

interface Comparacao {
  readonly nome: string;
  readonly situacao: Situacao;
  readonly conferidos: number;
  readonly comDiferenca: number;
  readonly valores?: {
    readonly falta: string;
    readonly sobra: string;
    readonly semCusto: number;
  };
  readonly diferencas: readonly Diferenca[];
}

interface EmConferencia extends Comparacao {
  readonly versao: number;
  readonly duvidas: readonly (Identificado & {
    readonly contado: string;
    readonly motivo: keyof typeof MOTIVOS;
  })[];
  readonly aRecontar: readonly string[];
  readonly naoContados: {
    readonly total: number;
    readonly itens: readonly (Identificado & { readonly saldo: string })[];
  };
  readonly caixasSemSinal: readonly {
    readonly nome: string;
    readonly vistaEm?: string;
  }[];
}

const MOTIVOS = {
  MEXEU_ENTRE_CONTAGENS:
    "vendeu ou entrou mercadoria entre a contagem de um lugar e a do outro",
  COMPRA_NO_DIA:
    "a nota de compra do mesmo dia foi lançada depois, e não dá para saber se a mercadoria já estava na prateleira",
} as const;

export function Conferencia({
  id,
  aoContar,
  aoVoltar,
  aoConfirmar,
}: {
  readonly id: string;
  readonly aoContar: () => void;
  readonly aoVoltar: () => void;
  readonly aoConfirmar: () => void;
}): ReactNode {
  const { cliente: api } = useSessao();
  const caminho = `${CAMINHO_DAS_CONTAGENS}/${id}`;
  const [leitura, recarregar] = useLeitura<EmConferencia>(`${caminho}/conferencia`);
  const [erro, setErro] = useState<string>();
  const [confirmando, setConfirmando] = useState(false);

  if (leitura.fase === "CARREGANDO") return <Carregando oQue="a conferência" />;
  if (leitura.fase === "FALHOU") {
    return (
      <ErroDeTela mensagem={leitura.mensagem} aoTentarDeNovo={() => void recarregar()} />
    );
  }

  const { dados } = leitura;

  async function pedir(acao: string, corpo: object): Promise<boolean> {
    setErro(undefined);
    try {
      await api.requisitar(`${caminho}/${acao}`, { metodo: "POST", corpo });
      return true;
    } catch (causa) {
      setErro(mensagemDe(causa));
      return false;
    }
  }

  async function recontar(produtoId: string): Promise<void> {
    await pedir("recontagens", { produtoId });
    await recarregar();
  }

  const nadaAConfirmar = dados.conferidos === 0 || dados.duvidas.length > 0;

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-tinta">Conferir: {dados.nome}</h1>
          <p className="text-sm text-tinta-suave">
            O estoque só muda quando você confirmar. O que ninguém contou fica como está.
          </p>
        </div>
        <span className="flex flex-wrap gap-2">
          <Botao tom="secundario" onClick={() => void recarregar()}>
            Atualizar
          </Botao>
          <Botao tom="secundario" onClick={aoContar}>
            Contar
          </Botao>
          <Botao tom="secundario" onClick={aoVoltar}>
            Voltar
          </Botao>
        </span>
      </header>

      {erro !== undefined && <Aviso tom="erro">{erro}</Aviso>}

      {dados.caixasSemSinal.map((caixa) => (
        <Aviso key={caixa.nome} tom="atencao">
          <strong>{caixa.nome} está sem falar com o servidor</strong>
          {caixa.vistaEm === undefined ? "" : ` (${haQuantoTempo(caixa.vistaEm)})`}. Se
          ele vendeu nesse tempo, as vendas ainda não estão aqui, e a conta sai errada.
          Ligue o caixa e toque em Atualizar antes de confirmar.
        </Aviso>
      ))}

      {dados.duvidas.length > 0 && (
        <section
          aria-label="Precisam ser contados de novo"
          className="flex flex-col gap-2 rounded-md border border-erro bg-erro-suave p-4 text-tinta"
        >
          <h2 className="font-semibold">Precisam ser contados de novo</h2>
          <ul className="flex flex-col gap-2">
            {dados.duvidas.map((item) => (
              <li
                key={item.produtoId}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  <strong>{item.descricao}</strong>: {MOTIVOS[item.motivo]}.
                </span>
                <BotaoRecontar item={item} aoRecontar={recontar} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {dados.aRecontar.length > 0 && (
        <Aviso tom="atencao">
          <strong>Esperando nova contagem:</strong> {dados.aRecontar.join(", ")}. Sem ela,
          o estoque deles não muda.
        </Aviso>
      )}

      <Resumo dados={dados} />
      <Diferencas itens={dados.diferencas} aoRecontar={recontar} />

      <NaoContados
        // Zerar tira o produto da lista: a seleção recomeça com a lista nova.
        key={dados.versao}
        naoContados={dados.naoContados}
        aoZerar={async (produtoIds) => {
          await pedir("ausentes", { produtoIds });
          await recarregar();
        }}
      />

      {confirmando ? (
        <Pergunta
          titulo="Corrigir o estoque?"
          fazer="Corrigir o estoque"
          tom="primario"
          aoFazer={async () => {
            if (await pedir("confirmacao", { versao: dados.versao })) {
              aoConfirmar();
              return;
            }
            setConfirmando(false);
            await recarregar();
          }}
          aoVoltar={() => {
            setConfirmando(false);
          }}
        >
          {dados.comDiferenca === 0
            ? "Nada vai mudar: tudo o que foi contado bateu. A contagem fica guardada."
            : `${produtos(dados.comDiferenca)} ${dados.comDiferenca === 1 ? "vai" : "vão"} ter a quantidade corrigida, com o seu nome. Isso não se desfaz: para mudar depois, só contando de novo.`}
        </Pergunta>
      ) : (
        <div className="flex flex-col gap-2">
          <div>
            <Botao
              tamanho="grande"
              disabled={nadaAConfirmar}
              onClick={() => {
                setConfirmando(true);
              }}
            >
              Confirmar contagem
            </Botao>
          </div>
          {nadaAConfirmar && (
            <p className="text-sm text-tinta-suave">
              {dados.duvidas.length > 0
                ? "Resolva antes os produtos que precisam ser contados de novo."
                : "Ainda não há nada contado."}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export function Resultado({
  id,
  aoVoltar,
}: {
  readonly id: string;
  readonly aoVoltar: () => void;
}): ReactNode {
  const [leitura, recarregar] = useLeitura<
    Comparacao & { readonly encerradaEm?: string }
  >(`${CAMINHO_DAS_CONTAGENS}/${id}/resultado`);

  if (leitura.fase === "CARREGANDO") return <Carregando oQue="o resultado" />;
  if (leitura.fase === "FALHOU") {
    return (
      <ErroDeTela mensagem={leitura.mensagem} aoTentarDeNovo={() => void recarregar()} />
    );
  }

  const { dados } = leitura;

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-tinta">Resultado: {dados.nome}</h1>
          {dados.encerradaEm !== undefined && (
            <p className="text-sm text-tinta-suave">
              Estoque corrigido em {quando(dados.encerradaEm)}.
            </p>
          )}
        </div>
        <Botao tom="secundario" autoFocus onClick={aoVoltar}>
          Voltar
        </Botao>
      </header>
      <Resumo dados={dados} />
      <Diferencas itens={dados.diferencas} />
    </section>
  );
}

const produtos = (quantos: number): string =>
  quantos === 1 ? "1 produto" : `${String(quantos)} produtos`;

function Resumo({ dados }: { readonly dados: Comparacao }): ReactNode {
  const { valores } = dados;
  const numeros = [
    { rotulo: "Contados", valor: String(dados.conferidos) },
    { rotulo: "Com diferença", valor: String(dados.comDiferenca) },
    ...(valores === undefined
      ? []
      : [
          { rotulo: "Falta, a preço de custo", valor: formatarDinheiro(valores.falta) },
          { rotulo: "Sobra, a preço de custo", valor: formatarDinheiro(valores.sobra) },
        ]),
  ];

  return (
    <div className="flex flex-col gap-2">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {numeros.map(({ rotulo, valor }) => (
          <div key={rotulo} className="rounded-md border border-borda bg-papel p-3">
            <dt className="text-sm text-tinta-suave">{rotulo}</dt>
            <dd className="font-numero text-xl font-semibold text-tinta">{valor}</dd>
          </div>
        ))}
      </dl>
      {valores !== undefined && valores.semCusto > 0 && (
        <p className="text-sm text-tinta-suave">
          {produtos(valores.semCusto)} com diferença e sem custo no cadastro: não entraram
          nos valores.
        </p>
      )}
    </div>
  );
}

function Diferencas({
  itens,
  aoRecontar,
}: {
  readonly itens: readonly Diferenca[];
  /** Ausente no resultado: já não há o que recontar. */
  readonly aoRecontar?: (produtoId: string) => Promise<void>;
}): ReactNode {
  if (itens.length === 0) return null;
  const comValor = itens.some((item) => item.valor !== undefined);

  // No celular, o contado, o esperado e o valor descem para baixo do nome: a
  // diferença e o botão precisam caber sem rolar para o lado.
  const soNoComputador = "hidden py-2 pr-4 text-right sm:table-cell";

  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-left text-tinta">
        <caption className="pb-2 text-left font-semibold">Diferenças</caption>
        <thead className="border-b border-borda text-sm text-tinta-suave">
          <tr>
            <th className="py-2 pr-4 font-medium">Produto</th>
            <th className={`${soNoComputador} font-medium`}>Contado</th>
            <th className={`${soNoComputador} font-medium`}>Esperado</th>
            <th className="py-2 pr-4 text-right font-medium">Diferença</th>
            {comValor && <th className={`${soNoComputador} font-medium`}>Valor</th>}
            {aoRecontar !== undefined && (
              <th className="py-2">
                <span className="sr-only">Ações</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {itens.map((item) => (
            <tr key={item.produtoId} className="border-b border-borda">
              <td className="py-2 pr-4">
                {item.descricao}
                <span className="block text-xs text-tinta-suave">{item.sku}</span>
                <span className="block text-sm text-tinta-suave sm:hidden">
                  contado {comUnidade(item.contado, item.unidade)}, esperado{" "}
                  {comUnidade(item.esperado, item.unidade)}
                  {item.valor !== undefined && (
                    <span className="whitespace-nowrap">
                      {" "}
                      · {formatarDinheiro(item.valor)}
                    </span>
                  )}
                </span>
              </td>
              <td className={`${soNoComputador} font-numero`}>
                {comUnidade(item.contado, item.unidade)}
              </td>
              <td className={`${soNoComputador} font-numero`}>
                {comUnidade(item.esperado, item.unidade)}
              </td>
              <td className="py-2 pr-4 text-right font-numero font-semibold">
                {item.diferenca.startsWith("-")
                  ? `falta ${formatarQuantidade(item.diferenca.slice(1))}`
                  : `sobra ${formatarQuantidade(item.diferenca)}`}
              </td>
              {comValor && (
                <td className={`${soNoComputador} font-numero`}>
                  {item.valor === undefined ? "sem custo" : formatarDinheiro(item.valor)}
                </td>
              )}
              {aoRecontar !== undefined && (
                <td className="py-2 text-right">
                  <BotaoRecontar item={item} aoRecontar={aoRecontar} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BotaoRecontar({
  item,
  aoRecontar,
}: {
  readonly item: Identificado;
  readonly aoRecontar: (produtoId: string) => Promise<void>;
}): ReactNode {
  const [ocupado, setOcupado] = useState(false);

  return (
    <Botao
      tom="secundario"
      ocupado={ocupado}
      aria-label={`Contar de novo ${item.descricao}`}
      onClick={() => {
        setOcupado(true);
        void aoRecontar(item.produtoId).finally(() => {
          setOcupado(false);
        });
      }}
    >
      Contar de novo
    </Botao>
  );
}

function NaoContados({
  naoContados: { total, itens },
  aoZerar,
}: {
  readonly naoContados: EmConferencia["naoContados"];
  readonly aoZerar: (produtoIds: readonly string[]) => Promise<void>;
}): ReactNode {
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(new Set());
  const [ocupado, setOcupado] = useState(false);

  if (total === 0) return null;

  return (
    <details className="rounded-md border border-borda bg-papel p-3 text-tinta">
      <summary className="min-h-alvo cursor-pointer py-2 font-semibold">
        {total === 1
          ? "1 produto com estoque não foi contado"
          : `${String(total)} produtos com estoque não foram contados`}
      </summary>
      <p className="py-2 text-sm text-tinta-suave">
        Eles ficam como estão. Se algum acabou mesmo, marque e zere: ele entra na contagem
        com quantidade zero, com o seu nome.
        {total > itens.length && ` Aqui estão os ${String(itens.length)} maiores.`}
      </p>
      <ul className="flex flex-col divide-y divide-borda">
        {itens.map((item) => (
          <li key={item.produtoId}>
            <label className="flex min-h-alvo items-center gap-3 py-1">
              <input
                type="checkbox"
                className="size-5"
                checked={marcados.has(item.produtoId)}
                onChange={(evento) => {
                  const novos = new Set(marcados);
                  if (evento.target.checked) novos.add(item.produtoId);
                  else novos.delete(item.produtoId);
                  setMarcados(novos);
                }}
              />
              <span className="grow">{item.descricao}</span>
              <span className="font-numero text-tinta-suave">
                {comUnidade(item.saldo, item.unidade)}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="pt-3">
        <Botao
          tom="secundario"
          disabled={marcados.size === 0}
          ocupado={ocupado}
          onClick={() => {
            setOcupado(true);
            void aoZerar([...marcados]).finally(() => {
              setOcupado(false);
            });
          }}
        >
          {marcados.size === 0 ? "Zerar marcados" : `Zerar ${produtos(marcados.size)}`}
        </Botao>
      </div>
    </details>
  );
}
