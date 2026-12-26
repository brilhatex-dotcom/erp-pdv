import { ErroDaApi, mensagemDe, novoUuid, useSessao } from "@erp/cliente-api";
import {
  Botao,
  CampoSelecao,
  CampoTexto,
  Carregando,
  ErroDeTela,
  quantidadeParaMilesimos,
} from "@erp/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";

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
 * Código, quantidade, Enter — e o campo já espera o próximo produto.
 *
 * Uma loja tem centenas de produtos na mesma prateleira: cada toque a mais aqui
 * se multiplica por todos eles. O leitor de código de barras manda o Enter, e a
 * mão não sai do teclado.
 */

interface Lancado {
  readonly id: string;
  readonly descricao: string;
  readonly quantidade: string;
  readonly unidade: string;
  readonly contadoEm: string;
  readonly quem: string;
  readonly meu: boolean;
}

interface Contagem {
  readonly nome: string;
  readonly situacao: Situacao;
  readonly produtosContados: number;
  readonly aRecontar: readonly string[];
  readonly ultimos: readonly Lancado[];
}

interface Produto {
  readonly id: string;
  readonly sku: string;
  readonly descricao: string;
  readonly unidade: string;
  readonly embalagens: readonly { readonly unidade: string; readonly fator: string }[];
  /** O que já contaram dele, na unidade do produto. Nunca o que o sistema espera. */
  readonly jaContado?: string;
}

interface Achados {
  readonly itens: readonly Produto[];
  readonly exato: boolean;
  readonly unidade?: string;
}

export function Contar({
  id,
  aoVoltar,
  aoConferir,
}: {
  readonly id: string;
  readonly aoVoltar: () => void;
  readonly aoConferir: () => void;
}): ReactNode {
  const { cliente: api, pode } = useSessao();
  const caminho = `${CAMINHO_DAS_CONTAGENS}/${id}`;
  const [leitura, recarregar] = useLeitura<Contagem>(caminho);
  const [aviso, setAviso] = useState<{ tom: "ok" | "erro"; texto: string }>();
  const [cancelando, setCancelando] = useState(false);

  if (leitura.fase === "CARREGANDO") return <Carregando oQue="a contagem" />;
  if (leitura.fase === "FALHOU") {
    return (
      <ErroDeTela mensagem={leitura.mensagem} aoTentarDeNovo={() => void recarregar()} />
    );
  }

  const contagem = leitura.dados;
  const confere = pode("estoque:confirmar_inventario");

  async function pedir(acao: string): Promise<boolean> {
    setAviso(undefined);
    try {
      await api.requisitar(`${caminho}/${acao}`, { metodo: "POST" });
      return true;
    } catch (causa) {
      setAviso({ tom: "erro", texto: mensagemDe(causa) });
      return false;
    }
  }

  async function desfazer(lancado: Lancado): Promise<void> {
    const feito = await pedir(`lancamentos/${lancado.id}/anulacao`);
    if (feito) {
      const quantas = comUnidade(lancado.quantidade, lancado.unidade);
      setAviso({ tom: "ok", texto: `Desfeito: ${quantas} de ${lancado.descricao}.` });
    }
    await recarregar();
  }

  return (
    <section className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-tinta">Contando: {contagem.nome}</h1>
          <p className="text-sm text-tinta-suave">
            {contados(contagem.produtosContados)} O mesmo produto em dois lugares? Conte
            cada lugar: o sistema soma.
          </p>
        </div>
        <Botao tom="secundario" onClick={aoVoltar}>
          Voltar
        </Botao>
      </header>

      {contagem.aRecontar.length > 0 && (
        <Aviso tom="atencao">
          <strong>Contar de novo:</strong> {contagem.aRecontar.join(", ")}.
        </Aviso>
      )}

      {aviso !== undefined && <Aviso tom={aviso.tom}>{aviso.texto}</Aviso>}

      {contagem.situacao === "ABERTA" ? (
        <Lancamento
          caminho={caminho}
          aoRegistrar={(texto) => {
            setAviso({ tom: "ok", texto });
            void recarregar();
          }}
          aoFalhar={(texto) => {
            setAviso(texto === undefined ? undefined : { tom: "erro", texto });
          }}
          aoConflitar={() => void recarregar()}
        />
      ) : (
        <Aviso tom="atencao">Esta contagem já foi encerrada.</Aviso>
      )}

      {contagem.ultimos.length > 0 && (
        <section aria-label="Últimos lançamentos" className="flex flex-col gap-2">
          <h2 className="font-semibold text-tinta">Últimos lançamentos</h2>
          <ul className="flex flex-col divide-y divide-borda">
            {contagem.ultimos.map((lancado) => (
              <li
                key={lancado.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <span className="flex flex-col">
                  <span className="text-tinta">
                    <strong className="font-numero">
                      {comUnidade(lancado.quantidade, lancado.unidade)}
                    </strong>{" "}
                    · {lancado.descricao}
                  </span>
                  <span className="text-sm text-tinta-suave">
                    {lancado.quem}, {quando(lancado.contadoEm)}
                  </span>
                </span>
                {contagem.situacao === "ABERTA" && (lancado.meu || confere) && (
                  <Botao
                    tom="discreto"
                    aria-label={`Desfazer ${lancado.descricao}`}
                    onClick={() => void desfazer(lancado)}
                  >
                    Desfazer
                  </Botao>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {cancelando ? (
        <Pergunta
          titulo="Cancelar esta contagem?"
          fazer="Cancelar contagem"
          tom="perigo"
          aoFazer={async () => {
            if (await pedir("cancelamento")) aoVoltar();
            else setCancelando(false);
          }}
          aoVoltar={() => {
            setCancelando(false);
          }}
        >
          O estoque não muda, e o que foi contado não pode mais ser usado.
        </Pergunta>
      ) : (
        contagem.situacao === "ABERTA" && (
          <div className="flex flex-wrap gap-3">
            {confere && <Botao onClick={aoConferir}>Conferir</Botao>}
            {/* Quem só conta cancela a que abriu por engano, ainda vazia. */}
            {(confere || contagem.produtosContados === 0) && (
              <Botao
                tom="secundario"
                onClick={() => {
                  setCancelando(true);
                }}
              >
                Cancelar contagem
              </Botao>
            )}
          </div>
        )
      )}
    </section>
  );
}

/** Um produto na mão. O identificador nasce aqui, e o reenvio usa o mesmo. */
interface NaMao {
  readonly lancamentoId: string;
  readonly produto: Produto;
}

/** Oito algarismos ou mais antes da vírgula: é o código de barras no campo errado. */
const PARECE_CODIGO = /^\s*\d{8,}/;

function Lancamento({
  caminho,
  aoRegistrar,
  aoFalhar,
  aoConflitar,
}: {
  readonly caminho: string;
  readonly aoRegistrar: (texto: string) => void;
  readonly aoFalhar: (texto: string | undefined) => void;
  readonly aoConflitar: () => void;
}): ReactNode {
  const { cliente: api } = useSessao();
  const [termo, setTermo] = useState("");
  const [achados, setAchados] = useState<readonly Produto[]>([]);
  const [naMao, setNaMao] = useState<NaMao>();
  const [quantidade, setQuantidade] = useState("");
  const [unidade, setUnidade] = useState("");
  const [erro, setErro] = useState<string>();
  const [ocupado, setOcupado] = useState(false);
  const [doPapel, setDoPapel] = useState(false);
  const [contadoEm, setContadoEm] = useState("");
  const campoTermo = useRef<HTMLInputElement>(null);
  const campoQuantidade = useRef<HTMLInputElement>(null);

  // O campo desabilitado durante o envio perde o foco: devolve-se depois.
  useEffect(() => {
    if (!ocupado) (naMao === undefined ? campoTermo : campoQuantidade).current?.focus();
  }, [naMao, ocupado]);

  function escolher(produto: Produto, unidadeLida = produto.unidade): void {
    setNaMao({ lancamentoId: novoUuid(), produto });
    setUnidade(unidadeLida);
    setQuantidade("");
    setErro(undefined);
  }

  function proximo(): void {
    setNaMao(undefined);
    setAchados([]);
    setTermo("");
    setErro(undefined);
  }

  async function procurar(): Promise<void> {
    if (termo.trim() === "") return;
    aoFalhar(undefined);
    setErro(undefined);
    setOcupado(true);
    try {
      const {
        itens,
        exato,
        unidade: lida,
      } = await api.requisitar<Achados>(
        `${caminho}/produtos?termo=${encodeURIComponent(termo.trim())}`,
      );
      const [primeiro] = itens;
      setAchados(itens);
      if (primeiro === undefined) {
        setErro("Nenhum produto com esse código ou nome.");
        campoTermo.current?.select();
      } else if (exato) {
        escolher(primeiro, lida);
      }
    } catch (causa) {
      aoFalhar(mensagemDe(causa));
    } finally {
      setOcupado(false);
    }
  }

  async function registrar({ lancamentoId, produto }: NaMao): Promise<void> {
    if (PARECE_CODIGO.test(quantidade)) {
      setErro("Isso parece um código de barras. Digite só a quantidade.");
      return;
    }
    const milesimos = quantidadeParaMilesimos(quantidade);
    if (milesimos === undefined) {
      setErro("Digite quantos você contou. Se não achou nenhum, digite 0.");
      return;
    }
    if (doPapel && contadoEm === "") {
      setErro("Diga a data e a hora em que foi contado.");
      return;
    }

    aoFalhar(undefined);
    setErro(undefined);
    setOcupado(true);
    try {
      await api.requisitar(`${caminho}/lancamentos`, {
        metodo: "POST",
        corpo: {
          id: lancamentoId,
          produtoId: produto.id,
          quantidade: milesimos,
          unidade,
          ...(doPapel ? { contadoEm: new Date(contadoEm).toISOString() } : {}),
        },
      });
      aoRegistrar(
        `Registrado: ${comUnidade(milesimos, unidade)} de ${produto.descricao}.`,
      );
      proximo();
    } catch (causa) {
      aoFalhar(mensagemDe(causa));
      // O envio de antes tinha chegado: a lista mostra com que quantidade.
      if (causa instanceof ErroDaApi && causa.codigo === "LANCAMENTO_JA_REGISTRADO") {
        aoConflitar();
        proximo();
      }
    } finally {
      setOcupado(false);
    }
  }

  if (naMao === undefined) {
    return (
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(evento) => {
          evento.preventDefault();
          void procurar();
        }}
      >
        <CampoTexto
          ref={campoTermo}
          rotulo="Código ou nome do produto"
          ajuda="Passe o leitor, ou digite e aperte Enter. Vale o código do fardo."
          autoComplete="off"
          enterKeyHint="search"
          disabled={ocupado}
          value={termo}
          {...(erro === undefined ? {} : { erro })}
          onChange={(evento) => {
            setTermo(evento.target.value);
          }}
        />
        <div>
          <Botao type="submit" ocupado={ocupado} rotuloOcupado="Procurando…">
            Procurar
          </Botao>
        </div>

        {achados.length > 0 && (
          <ul className="flex flex-col gap-2" aria-label="Produtos encontrados">
            {achados.map((produto) => (
              <li key={produto.id}>
                <Botao
                  tom="secundario"
                  className="w-full justify-start py-2 text-left"
                  onClick={() => {
                    escolher(produto);
                  }}
                >
                  {produto.descricao} · {produto.sku}
                </Botao>
              </li>
            ))}
          </ul>
        )}
      </form>
    );
  }

  const { produto } = naMao;

  return (
    <form
      className="flex flex-col gap-4 rounded-md border border-acao bg-papel p-4"
      noValidate
      aria-label={`Quantidade de ${produto.descricao}`}
      onSubmit={(evento) => {
        evento.preventDefault();
        void registrar(naMao);
      }}
      onKeyDown={(evento) => {
        if (evento.key === "Escape" && !ocupado) proximo();
      }}
    >
      <p className="text-lg font-semibold text-tinta">{produto.descricao}</p>

      {produto.jaContado !== undefined && (
        <Aviso tom="atencao">
          Já contaram {comUnidade(produto.jaContado, produto.unidade)} deste produto. O
          que você registrar agora <strong>soma</strong>: conte só o que está em outro
          lugar.
        </Aviso>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <CampoTexto
          ref={campoQuantidade}
          rotulo="Quantos você contou"
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="done"
          disabled={ocupado}
          value={quantidade}
          {...(erro === undefined ? {} : { erro })}
          onChange={(evento) => {
            setQuantidade(evento.target.value);
          }}
        />
        {produto.embalagens.length > 0 && (
          <CampoSelecao
            rotulo="Contado em"
            valor={unidade}
            disabled={ocupado}
            opcoes={[
              { valor: produto.unidade, rotulo: produto.unidade },
              ...produto.embalagens.map((atual) => ({
                valor: atual.unidade,
                rotulo: `${atual.unidade} — com ${atual.fator} ${produto.unidade}`,
              })),
            ]}
            aoMudar={setUnidade}
          />
        )}
      </div>

      <label className="flex min-h-alvo items-center gap-2 text-tinta">
        <input
          type="checkbox"
          className="size-5"
          checked={doPapel}
          onChange={(evento) => {
            setDoPapel(evento.target.checked);
          }}
        />
        Estou passando do papel
      </label>
      {doPapel && (
        <CampoTexto
          rotulo="Contado em que data e hora"
          type="datetime-local"
          ajuda="A hora em que a pessoa contou, e não a de agora. Vale para os próximos também."
          value={contadoEm}
          onChange={(evento) => {
            setContadoEm(evento.target.value);
          }}
        />
      )}

      <div className="flex flex-wrap gap-3">
        <Botao type="submit" ocupado={ocupado} rotuloOcupado="Registrando…">
          Registrar
        </Botao>
        <Botao tom="secundario" disabled={ocupado} onClick={proximo}>
          Outro produto
        </Botao>
      </div>
    </form>
  );
}

function contados(quantos: number): string {
  if (quantos === 0) return "Nenhum produto contado ainda.";
  return quantos === 1 ? "1 produto contado." : `${String(quantos)} produtos contados.`;
}
