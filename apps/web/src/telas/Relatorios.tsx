import { mensagemDe, useSessao } from "@erp/cliente-api";
import {
  Botao,
  CampoTexto,
  Carregando,
  centavosParaReais,
  ErroDeTela,
  formatarDinheiro,
  formatarQuantidade,
  Vazio,
} from "@erp/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { ATALHOS, diaLocal, formatarDia, type Periodo } from "../periodo.js";
import { baixarCsv, type Celula } from "../planilha.js";

/**
 * Relatórios — quanto vendeu, como recebeu, o que saiu e quanto sobrou.
 *
 * ### Responde na ordem em que o dono pergunta
 *
 * O total vem primeiro e grande. As quebras vêm depois, e todas somam aquele
 * mesmo número: quem confere uma delas na calculadora precisa chegar nele.
 *
 * ### A margem só aparece para quem pode ver custo
 *
 * E é pedida em **outra rota**: a tela não esconde um dado que recebeu, ela não
 * o recebe.
 *
 * ### Baixar sai do que está na tela
 *
 * O arquivo é montado com os números já exibidos. Uma segunda consulta traria a
 * venda fechada nesse meio-tempo, e a planilha não bateria com a tela.
 */

interface Vendas extends Periodo {
  readonly resumo: {
    readonly quantidadeVendas: number;
    readonly totalBruto: string;
    readonly descontos: string;
    readonly devolvido: string;
    readonly totalVendido: string;
    readonly ticketMedio: string;
    readonly produtosDistintos: number;
  };
  readonly porDia: readonly {
    readonly dia: string;
    readonly quantidadeVendas: number;
    readonly total: string;
  }[];
  readonly porForma: readonly { readonly forma: string; readonly total: string }[];
  readonly porOperador: readonly {
    readonly operadorId: string;
    readonly nome: string;
    readonly quantidadeVendas: number;
    readonly total: string;
  }[];
  readonly porCategoria: readonly {
    readonly categoriaId?: string;
    readonly nome: string;
    readonly total: string;
  }[];
  readonly porProduto: readonly {
    readonly produtoId: string;
    readonly sku: string;
    readonly descricao: string;
    readonly unidade: string;
    readonly quantidade: string;
    readonly total: string;
  }[];
}

interface Margem {
  readonly resumo: {
    readonly vendidoComCusto: string;
    readonly custo: string;
    readonly lucro: string;
    readonly margemBps?: number;
    readonly vendidoSemCusto: string;
  };
  readonly porProduto: readonly {
    readonly produtoId: string;
    readonly sku: string;
    readonly descricao: string;
    readonly vendido: string;
    readonly custo: string;
    readonly lucro: string;
    readonly margemBps?: number;
  }[];
}

type Estado =
  | { readonly fase: "CARREGANDO" }
  | { readonly fase: "PRONTO"; readonly vendas: Vendas; readonly margem?: Margem }
  | { readonly fase: "FALHOU"; readonly mensagem: string };

const NOMES_DAS_FORMAS: Readonly<Record<string, string>> = {
  DINHEIRO: "Dinheiro",
  PIX: "PIX",
  CARTAO_DEBITO: "Cartão de débito",
  CARTAO_CREDITO: "Cartão de crédito",
  CARTAO: "Cartão (estornos de devolução)",
  VALE_ALIMENTACAO: "Vale-alimentação",
  VALE_REFEICAO: "Vale-refeição",
  CREDIARIO: "Crediário (a receber)",
  CHEQUE: "Cheque",
  OUTRO: "Outro",
};

/** O bastante para decidir de relance; o resto está a um clique. */
const LINHAS_VISIVEIS = 15;

export function Relatorios(): ReactNode {
  const { cliente: api, pode } = useSessao();
  const [estado, setEstado] = useState<Estado>({ fase: "CARREGANDO" });
  const [de, setDe] = useState(() => diaLocal());
  const [ate, setAte] = useState(() => diaLocal());
  const jaCarregou = useRef(false);
  const ultimoPedido = useRef(0);

  async function carregar(periodo: Periodo): Promise<void> {
    ultimoPedido.current += 1;
    const pedido = ultimoPedido.current;

    setDe(periodo.de);
    setAte(periodo.ate);
    setEstado({ fase: "CARREGANDO" });

    const consulta = `de=${periodo.de}&ate=${periodo.ate}`;
    let proximo: Estado;

    try {
      const [vendas, margem] = await Promise.all([
        api.requisitar<Vendas>(`/api/relatorios/vendas?${consulta}`),
        pode("relatorio:margem")
          ? api.requisitar<Margem>(`/api/relatorios/margem?${consulta}`)
          : undefined,
      ]);

      proximo = { fase: "PRONTO", vendas, ...(margem === undefined ? {} : { margem }) };
    } catch (causa) {
      proximo = { fase: "FALHOU", mensagem: mensagemDe(causa) };
    }

    // "Mês passado" demora mais que "Hoje". Sem isto, clicar nos dois em
    // sequência deixaria os números do mês sob a data de hoje.
    if (pedido === ultimoPedido.current) setEstado(proximo);
  }

  useEffect(() => {
    if (jaCarregou.current) return;
    jaCarregou.current = true;
    void carregar({ de, ate });
  });

  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold text-tinta">Relatórios</h1>
      <form
        className="flex flex-col gap-3"
        onSubmit={(evento) => {
          evento.preventDefault();
          void carregar({ de, ate });
        }}
      >
        <div className="flex flex-wrap gap-2" role="group" aria-label="Períodos prontos">
          {ATALHOS.map((atalho) => {
            const periodo = atalho.periodo(new Date());
            const escolhido = periodo.de === de && periodo.ate === ate;

            return (
              <Botao
                key={atalho.rotulo}
                tom={escolhido ? "primario" : "secundario"}
                aria-pressed={escolhido}
                onClick={() => void carregar(periodo)}
              >
                {atalho.rotulo}
              </Botao>
            );
          })}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <CampoTexto
            rotulo="De"
            type="date"
            value={de}
            onChange={(evento) => {
              setDe(evento.target.value);
            }}
          />
          <CampoTexto
            rotulo="Até"
            type="date"
            value={ate}
            onChange={(evento) => {
              setAte(evento.target.value);
            }}
          />
          <Botao type="submit" tom="secundario">
            Buscar
          </Botao>
        </div>
      </form>

      {estado.fase === "CARREGANDO" && <Carregando oQue="o relatório" />}

      {estado.fase === "FALHOU" && (
        <ErroDeTela
          mensagem={estado.mensagem}
          aoTentarDeNovo={() => void carregar({ de, ate })}
        />
      )}

      {estado.fase === "PRONTO" &&
        (estado.vendas.resumo.quantidadeVendas === 0 &&
        estado.vendas.resumo.devolvido === "0" ? (
          <Vazio
            titulo="Nenhuma venda no período"
            descricao="Escolha outro período. Vendas feitas sem conexão aparecem depois que o caixa sincroniza."
          />
        ) : (
          <Conteudo
            vendas={estado.vendas}
            {...(estado.margem === undefined ? {} : { margem: estado.margem })}
          />
        ))}
    </section>
  );
}

function Conteudo({
  vendas,
  margem,
}: {
  readonly vendas: Vendas;
  readonly margem?: Margem;
}): ReactNode {
  const { resumo } = vendas;
  const periodo =
    vendas.de === vendas.ate
      ? formatarDia(vendas.de)
      : `${formatarDia(vendas.de)} a ${formatarDia(vendas.ate)}`;
  const arquivo = (nome: string): string => `${nome}-${vendas.de}-a-${vendas.ate}.csv`;

  return (
    <>
      <div className="rounded-lg border border-borda bg-papel p-5">
        <p className="text-sm text-tinta-suave">Total vendido · {periodo}</p>
        <p className="font-numero text-2xl font-semibold text-tinta">
          {formatarDinheiro(resumo.totalVendido)}
        </p>

        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-5">
          <Indicador rotulo="Vendas" valor={String(resumo.quantidadeVendas)} />
          <Indicador
            rotulo="Média por venda"
            valor={formatarDinheiro(resumo.ticketMedio)}
          />
          <Indicador
            rotulo="Descontos dados"
            valor={formatarDinheiro(resumo.descontos)}
          />
          <Indicador
            rotulo="Devoluções (já descontadas)"
            valor={formatarDinheiro(resumo.devolvido)}
          />
          <Indicador
            rotulo="Produtos diferentes"
            valor={String(resumo.produtosDistintos)}
          />
        </dl>
      </div>

      {margem !== undefined && <Lucro margem={margem} arquivo={arquivo("margem")} />}

      <Tabela
        titulo="Como os clientes pagaram"
        colunas={["Forma", "Total"]}
        arquivo={arquivo("formas-de-pagamento")}
        linhas={vendas.porForma.map((linha) => ({
          chave: linha.forma,
          celulas: [
            NOMES_DAS_FORMAS[linha.forma] ?? linha.forma,
            formatarDinheiro(linha.total),
          ],
          planilha: [
            NOMES_DAS_FORMAS[linha.forma] ?? linha.forma,
            centavosParaReais(linha.total),
          ],
        }))}
      />

      {vendas.porDia.length > 1 && (
        <Tabela
          titulo="Dia a dia"
          colunas={["Dia", "Vendas", "Total"]}
          arquivo={arquivo("vendas-por-dia")}
          linhas={vendas.porDia.map((linha) => ({
            chave: linha.dia,
            celulas: [
              formatarDia(linha.dia),
              String(linha.quantidadeVendas),
              formatarDinheiro(linha.total),
            ],
            planilha: [
              formatarDia(linha.dia),
              linha.quantidadeVendas,
              centavosParaReais(linha.total),
            ],
          }))}
        />
      )}

      <Tabela
        titulo="Produtos mais vendidos"
        colunas={["Produto", "Quantidade", "Total"]}
        colunasDaPlanilha={["Código", "Produto", "Quantidade", "Unidade", "Total"]}
        arquivo={arquivo("produtos-vendidos")}
        linhas={vendas.porProduto.map((linha) => ({
          chave: linha.produtoId,
          celulas: [
            linha.descricao,
            `${formatarQuantidade(linha.quantidade)} ${linha.unidade.toLowerCase()}`,
            formatarDinheiro(linha.total),
          ],
          planilha: [
            linha.sku,
            linha.descricao,
            formatarQuantidade(linha.quantidade),
            linha.unidade,
            centavosParaReais(linha.total),
          ],
        }))}
      />

      <Tabela
        titulo="Por categoria"
        colunas={["Categoria", "Total"]}
        arquivo={arquivo("vendas-por-categoria")}
        linhas={vendas.porCategoria.map((linha) => ({
          chave: linha.categoriaId ?? "SEM_CATEGORIA",
          celulas: [linha.nome, formatarDinheiro(linha.total)],
          planilha: [linha.nome, centavosParaReais(linha.total)],
        }))}
      />

      <Tabela
        titulo="Por operador"
        colunas={["Operador", "Vendas", "Total"]}
        arquivo={arquivo("vendas-por-operador")}
        linhas={vendas.porOperador.map((linha) => ({
          chave: linha.operadorId,
          celulas: [
            linha.nome,
            String(linha.quantidadeVendas),
            formatarDinheiro(linha.total),
          ],
          planilha: [linha.nome, linha.quantidadeVendas, centavosParaReais(linha.total)],
        }))}
      />
    </>
  );
}

function Lucro({
  margem,
  arquivo,
}: {
  readonly margem: Margem;
  readonly arquivo: string;
}): ReactNode {
  const { resumo } = margem;

  return (
    <>
      <div className="rounded-lg border border-borda bg-papel p-5">
        <h2 className="text-lg font-semibold text-tinta">Lucro sobre a mercadoria</h2>
        <p className="mt-1 text-sm text-tinta-suave">
          Venda menos o que a mercadoria custou. Não desconta aluguel, salários, taxa de
          cartão nem impostos.
        </p>

        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Indicador
            rotulo="Vendido (com custo)"
            valor={formatarDinheiro(resumo.vendidoComCusto)}
          />
          <Indicador
            rotulo="Custo da mercadoria"
            valor={formatarDinheiro(resumo.custo)}
          />
          <Indicador rotulo="Lucro bruto" valor={formatarDinheiro(resumo.lucro)} />
          <Indicador rotulo="Margem" valor={formatarMargem(resumo.margemBps)} />
        </dl>

        {BigInt(resumo.vendidoSemCusto) > 0n && (
          <p
            role="note"
            className="mt-4 rounded-md border border-atencao bg-atencao-suave p-3 text-sm text-tinta"
          >
            {formatarDinheiro(resumo.vendidoSemCusto)} em vendas ficaram fora desta conta,
            porque o custo não era conhecido quando a venda foi feita. Informe o custo no
            cadastro do produto ou lance a nota de compra: as próximas vendas já entram.
          </p>
        )}
      </div>

      {margem.porProduto.length > 0 && (
        <Tabela
          titulo="Lucro por produto, do menor para o maior"
          colunas={["Produto", "Vendido", "Lucro", "Margem"]}
          colunasDaPlanilha={[
            "Código",
            "Produto",
            "Vendido",
            "Custo",
            "Lucro",
            "Margem (%)",
          ]}
          arquivo={arquivo}
          linhas={margem.porProduto.map((linha) => ({
            chave: linha.produtoId,
            // O texto diz "prejuízo": cor sozinha não chega a quem não a vê.
            alerta: linha.lucro.startsWith("-") ? "prejuízo" : undefined,
            celulas: [
              linha.descricao,
              formatarDinheiro(linha.vendido),
              formatarDinheiro(linha.lucro),
              formatarMargem(linha.margemBps),
            ],
            planilha: [
              linha.sku,
              linha.descricao,
              centavosParaReais(linha.vendido),
              centavosParaReais(linha.custo),
              centavosParaReais(linha.lucro),
              linha.margemBps === undefined
                ? ""
                : centavosParaReais(BigInt(linha.margemBps)),
            ],
          }))}
        />
      )}
    </>
  );
}

function Indicador(props: {
  readonly rotulo: string;
  readonly valor: string;
}): ReactNode {
  return (
    <div>
      <dt className="text-sm text-tinta-suave">{props.rotulo}</dt>
      <dd className="font-numero text-lg text-tinta">{props.valor}</dd>
    </div>
  );
}

interface LinhaDaTabela {
  readonly chave: string;
  readonly celulas: readonly string[];
  /** Os mesmos valores como o Excel os soma: sem `R$` e sem ponto de milhar. */
  readonly planilha: readonly Celula[];
  readonly alerta?: string | undefined;
}

function Tabela({
  titulo,
  colunas,
  colunasDaPlanilha = colunas,
  linhas,
  arquivo,
}: {
  readonly titulo: string;
  readonly colunas: readonly string[];
  readonly colunasDaPlanilha?: readonly string[];
  readonly linhas: readonly LinhaDaTabela[];
  readonly arquivo: string;
}): ReactNode {
  const [aberta, setAberta] = useState(false);
  const visiveis = aberta ? linhas : linhas.slice(0, LINHAS_VISIVEIS);

  return (
    <section aria-label={titulo} className="rounded-lg border border-borda bg-papel p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-tinta">{titulo}</h2>
        <Botao
          tom="discreto"
          aria-label={`Baixar planilha: ${titulo}`}
          onClick={() => {
            baixarCsv(arquivo, [
              colunasDaPlanilha,
              ...linhas.map((linha) => linha.planilha),
            ]);
          }}
        >
          Baixar planilha
        </Botao>
      </div>

      <div className="mt-2 overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-borda text-sm text-tinta-suave">
              {colunas.map((coluna, indice) => (
                <th
                  key={coluna}
                  className={`py-2 font-medium ${indice === 0 ? "" : "pl-4 text-right"}`}
                >
                  {coluna}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visiveis.map((linha) => (
              <tr key={linha.chave} className="border-b border-borda last:border-0">
                {linha.celulas.map((celula, indice) => (
                  <td
                    key={colunas[indice]}
                    className={`py-2 text-tinta ${
                      indice === 0 ? "" : "pl-4 text-right font-numero whitespace-nowrap"
                    }`}
                  >
                    {celula}
                    {indice === 0 && linha.alerta !== undefined && (
                      <span className="ml-2 rounded-md border border-erro bg-erro-suave px-2 py-0.5 text-xs">
                        {linha.alerta}
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {linhas.length > LINHAS_VISIVEIS && (
        <Botao
          tom="discreto"
          aria-expanded={aberta}
          onClick={() => {
            setAberta(!aberta);
          }}
        >
          {aberta ? "Mostrar menos" : `Mostrar todos (${String(linhas.length)})`}
        </Botao>
      )}
    </section>
  );
}

/** `3434` → `34,3%`. Uma casa: a segunda é ruído para decidir preço. */
function formatarMargem(bps: number | undefined): string {
  if (bps === undefined) return "—";

  return `${(bps / 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}
