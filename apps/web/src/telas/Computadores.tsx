import { mensagemDe, useSessao } from "@erp/cliente-api";
import { Botao, CampoTexto, Carregando, ErroDeTela, Vazio } from "@erp/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { haQuantoTempo } from "./CopiasDeSeguranca.js";

/**
 * Os outros computadores de caixa da loja (ADR-0036).
 *
 * ### Quem usa está em pé, entre dois computadores
 *
 * O código aparece grande, com o passo a passo ao lado e o endereço já escrito:
 * a pessoa lê aqui e digita lá. E a tela percebe sozinha quando o outro
 * computador ligou — quem voltou para conferir não precisa recarregar nada.
 */

interface Estacao {
  readonly id: string;
  readonly nome: string;
  readonly situacao: "AGUARDANDO" | "LIGADA" | "DESLIGADA";
  readonly ligadaEm?: string;
  readonly vistaEm?: string;
}

interface Situacao {
  readonly servidor: {
    readonly nome: string;
    readonly enderecos: readonly string[];
    readonly porta: number;
  };
  /** Onde baixar o instalador. Ausente quando este servidor não o tem. */
  readonly instalador?: string;
  readonly estacoes: readonly Estacao[];
}

interface Oferta {
  readonly estacao: Estacao;
  readonly codigo: string;
  readonly expiraEm: string;
}

type Estado =
  | { readonly fase: "CARREGANDO" }
  | { readonly fase: "FALHOU"; readonly mensagem: string }
  | { readonly fase: "PRONTO"; readonly situacao: Situacao };

const CAMINHO = "/api/estacoes";
const INTERVALO_DE_CONFERENCIA_MS = 3000;

export function Computadores(): ReactNode {
  const { cliente: api } = useSessao();
  const [estado, setEstado] = useState<Estado>({ fase: "CARREGANDO" });
  const [oferta, setOferta] = useState<Oferta>();
  const [ligado, setLigado] = useState<string>();
  const [erro, setErro] = useState<string>();
  const jaCarregou = useRef(false);

  const carregar = useCallback(async (): Promise<Situacao | undefined> => {
    try {
      const situacao = await api.requisitar<Situacao>(CAMINHO);
      setEstado({ fase: "PRONTO", situacao });
      return situacao;
    } catch (causa) {
      // A conferência automática que falha não apaga o código da tela.
      setEstado((antes) =>
        antes.fase === "PRONTO" ? antes : { fase: "FALHOU", mensagem: mensagemDe(causa) },
      );
      return undefined;
    }
  }, [api]);

  useEffect(() => {
    if (jaCarregou.current) return;
    jaCarregou.current = true;
    void carregar();
  });

  // Enquanto há um código na tela, pergunta se o outro computador já o usou.
  useEffect(() => {
    if (oferta === undefined) return;

    const { id, nome, ligadaEm } = oferta.estacao;
    const conferir = async (): Promise<void> => {
      const atual = (await carregar())?.estacoes.find((estacao) => estacao.id === id);
      // Comparar a hora, e não só a situação: ao trocar de computador, o caixa
      // já estava ligado antes do código.
      if (atual?.situacao !== "LIGADA" || atual.ligadaEm === ligadaEm) return;

      setOferta(undefined);
      setLigado(nome);
    };
    const relogio = setInterval(() => void conferir(), INTERVALO_DE_CONFERENCIA_MS);

    return () => {
      clearInterval(relogio);
    };
  }, [oferta, carregar]);

  if (estado.fase === "CARREGANDO") return <Carregando oQue="os computadores" />;

  if (estado.fase === "FALHOU") {
    return (
      <ErroDeTela
        mensagem={estado.mensagem}
        aoTentarDeNovo={() => {
          setEstado({ fase: "CARREGANDO" });
          void carregar();
        }}
      />
    );
  }

  async function pedir<T>(
    caminho: string,
    corpo?: Record<string, string>,
  ): Promise<T | undefined> {
    setErro(undefined);
    setLigado(undefined);

    try {
      const resposta = await api.requisitar<T>(caminho, {
        metodo: "POST",
        ...(corpo === undefined ? {} : { corpo }),
      });
      await carregar();
      return resposta;
    } catch (causa) {
      setErro(mensagemDe(causa));
      return undefined;
    }
  }

  async function oferecer(caminho: string, corpo?: Record<string, string>) {
    const nova = await pedir<Oferta>(caminho, corpo);
    if (nova !== undefined) setOferta(nova);

    return nova !== undefined;
  }

  const { situacao } = estado;

  return (
    <section className="flex flex-col gap-6">
      <header>
        <h1 className="text-xl font-semibold text-tinta">Computadores</h1>
        <p className="text-sm text-tinta-suave">
          Os outros caixas da loja. Ligado aqui, o caixa continua vendendo mesmo com este
          computador desligado, e entrega as vendas quando ele volta. O caixa deste
          computador já funciona e não aparece na lista.
        </p>
      </header>

      {erro !== undefined && (
        <p
          role="alert"
          className="rounded-md border border-erro bg-erro-suave px-3 py-2 text-tinta"
        >
          {erro}
        </p>
      )}

      {ligado !== undefined && (
        <p
          role="status"
          className="rounded-md border border-ok bg-ok-suave px-3 py-2 text-tinta"
        >
          {ligado} está ligado. Já dá para vender nele.
        </p>
      )}

      {oferta === undefined ? (
        <NovoCaixa aoAdicionar={async (nome) => oferecer(CAMINHO, { nome })} />
      ) : (
        <PassoAPasso
          oferta={oferta}
          situacao={situacao}
          aoFechar={() => {
            setOferta(undefined);
          }}
        />
      )}

      <Lista
        estacoes={situacao.estacoes}
        aoGerarCodigo={async (id) => oferecer(`${CAMINHO}/${id}/codigo`)}
        aoDesligar={async (id) => {
          setOferta(undefined);
          return (await pedir(`${CAMINHO}/${id}/desligamento`)) !== undefined;
        }}
      />
    </section>
  );
}

function NovoCaixa(props: {
  readonly aoAdicionar: (nome: string) => Promise<boolean>;
}): ReactNode {
  const [nome, setNome] = useState("");
  const [enviando, setEnviando] = useState(false);

  return (
    <form
      noValidate
      aria-label="Adicionar caixa"
      className="flex flex-wrap items-end gap-4 rounded-md border border-borda p-4"
      onSubmit={(evento) => {
        evento.preventDefault();
        setEnviando(true);
        void props.aoAdicionar(nome).then((deuCerto) => {
          setEnviando(false);
          if (deuCerto) setNome("");
        });
      }}
    >
      <CampoTexto
        rotulo="Nome do caixa"
        placeholder="Caixa 2"
        value={nome}
        onChange={(evento) => {
          setNome(evento.target.value);
        }}
      />
      <Botao type="submit" ocupado={enviando} rotuloOcupado="Gerando o código…">
        Adicionar caixa
      </Botao>
    </form>
  );
}

function PassoAPasso(props: {
  readonly oferta: Oferta;
  readonly situacao: Situacao;
  readonly aoFechar: () => void;
}): ReactNode {
  const { estacao, codigo, expiraEm } = props.oferta;
  const { servidor, instalador } = props.situacao;
  const enderecoDe = (maquina: string): string =>
    `http://${maquina}:${String(servidor.porta)}${instalador ?? ""}`;
  const [ip] = servidor.enderecos;
  const venceu = new Date(expiraEm).getTime() <= Date.now();
  const painel = useRef<HTMLElement>(null);

  // O botão que abriu isto sumiu da tela: sem mover o foco, quem usa teclado ou
  // leitor de tela não saberia que o código apareceu.
  useEffect(() => {
    painel.current?.focus();
  }, [codigo]);

  return (
    <section
      ref={painel}
      tabIndex={-1}
      aria-label={`Ligar ${estacao.nome}`}
      className="flex flex-col gap-4 rounded-md border border-acao p-4 focus-visible:outline-none"
    >
      <h2 className="text-lg font-semibold text-tinta">
        Ligue o {estacao.nome} no outro computador
      </h2>

      {instalador === undefined ? (
        <p role="alert" className="text-tinta">
          Este servidor não tem o instalador do caixa. Atualize o sistema neste computador
          e volte aqui.
        </p>
      ) : (
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-tinta">
          <li>
            No outro computador, abra o navegador em{" "}
            <strong className="break-all font-numero">
              {enderecoDe(servidor.nome.toLowerCase())}
            </strong>
            . O instalador começa a baixar.
            {ip !== undefined && (
              <span className="block text-sm text-tinta-suave">
                Se a página não abrir, use{" "}
                <span className="font-numero">{enderecoDe(ip)}</span>.
              </span>
            )}
          </li>
          <li>
            Se o navegador avisar que o arquivo não é seguro, escolha{" "}
            <strong>Manter</strong>: ele veio deste computador. Abra-o e responda{" "}
            <strong>Sim</strong> ao Windows.
          </li>
          <li>
            Quando ele pedir o servidor, digite{" "}
            <strong className="font-numero">{servidor.nome}</strong>. Depois, o código:
          </li>
        </ol>
      )}

      <p className="text-center">
        <span className="block font-numero text-4xl font-semibold tracking-widest text-tinta">
          {codigo}
        </span>
        <span className="text-sm text-tinta-suave">
          Vale até {hora(expiraEm)} e serve uma vez só.
        </span>
      </p>

      <p role="status" className="text-sm text-tinta-suave">
        {venceu
          ? "Este código venceu. Feche e gere outro na lista abaixo."
          : "Esperando o outro computador… Esta tela avisa quando ele ligar."}
      </p>

      <div>
        <Botao tom="secundario" onClick={props.aoFechar}>
          Fechar
        </Botao>
      </div>
    </section>
  );
}

function Lista(props: {
  readonly estacoes: readonly Estacao[];
  readonly aoGerarCodigo: (id: string) => Promise<boolean>;
  readonly aoDesligar: (id: string) => Promise<boolean>;
}): ReactNode {
  const [aConfirmar, setAConfirmar] = useState<Estacao>();
  const [ocupado, setOcupado] = useState(false);

  if (props.estacoes.length === 0) {
    return (
      <Vazio
        titulo="Nenhum outro caixa ligado."
        descricao="Se a loja tem um computador só, não precisa fazer nada aqui."
      />
    );
  }

  async function fazer(acao: Promise<boolean>): Promise<void> {
    setOcupado(true);
    await acao;
    setOcupado(false);
    setAConfirmar(undefined);
  }

  return (
    <>
      {aConfirmar !== undefined && (
        <div
          role="alertdialog"
          aria-label={`Desligar ${aConfirmar.nome}`}
          className="flex flex-col gap-3 rounded-md border border-erro bg-erro-suave p-4 text-tinta"
        >
          <p>
            <strong>Desligar {aConfirmar.nome}?</strong> Ele deixa de entregar vendas e de
            receber preços na hora. O que ele vendeu e ainda não entregou fica guardado
            nele, e só entra se for ligado de novo. Quem tem PIN ainda vende nele enquanto
            este computador estiver ligado.
          </p>
          <div className="flex flex-wrap gap-3">
            <Botao
              tom="perigo"
              ocupado={ocupado}
              rotuloOcupado="Desligando…"
              onClick={() => void fazer(props.aoDesligar(aConfirmar.id))}
            >
              Desligar
            </Botao>
            <Botao
              tom="secundario"
              autoFocus
              onClick={() => {
                setAConfirmar(undefined);
              }}
            >
              Voltar
            </Botao>
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-tinta" aria-label="Computadores de caixa">
          <thead className="border-b border-borda text-sm text-tinta-suave">
            <tr>
              <th className="py-2 pr-4 font-medium">Caixa</th>
              <th className="py-2 pr-4 font-medium">Situação</th>
              <th className="py-2 pr-4 font-medium">Último sinal</th>
              <th className="py-2">
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {props.estacoes.map((estacao) => (
              <tr key={estacao.id} className="border-b border-borda">
                <td className="py-2 pr-4">{estacao.nome}</td>
                <td className="py-2 pr-4">{SITUACOES[estacao.situacao]}</td>
                <td className="py-2 pr-4">
                  {estacao.vistaEm === undefined ? "—" : haQuantoTempo(estacao.vistaEm)}
                </td>
                <td className="flex flex-wrap justify-end gap-2 py-2">
                  <Botao
                    tom="secundario"
                    disabled={ocupado}
                    aria-label={`Gerar código para ${estacao.nome}`}
                    onClick={() => void fazer(props.aoGerarCodigo(estacao.id))}
                  >
                    Gerar código
                  </Botao>
                  {estacao.situacao !== "DESLIGADA" && (
                    <Botao
                      tom="discreto"
                      disabled={ocupado}
                      aria-label={`Desligar ${estacao.nome}`}
                      onClick={() => {
                        setAConfirmar(estacao);
                      }}
                    >
                      Desligar
                    </Botao>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const SITUACOES: Readonly<Record<Estacao["situacao"], string>> = {
  AGUARDANDO: "Esperando o computador",
  LIGADA: "Ligado",
  DESLIGADA: "Desligado",
};

function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
