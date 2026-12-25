import type {
  ClienteAgente,
  EscolhaDeImpressora,
  ImpressoraInstalada,
  ImpressoraNoAgente,
  LigacaoDaImpressora,
} from "@erp/agente-contrato";
import { mensagemDe } from "@erp/cliente-api";
import { Botao, CampoSelecao, CampoTexto, Carregando } from "@erp/ui";
import { type ReactNode, useCallback, useEffect, useState } from "react";

import type { ApiDoBalcao } from "../api/servidor.js";
import { agente } from "../balcao.js";
import { Modal } from "./Modal.js";

/**
 * A impressora deste computador: escolher, testar e guardar (ADR-0037).
 *
 * ### Testar antes de guardar
 *
 * Os botões de teste usam o que está **na tela**. Quem instala troca, testa e
 * troca de novo até o papel sair certo; a impressora que já funcionava só é
 * substituída quando ele salva.
 *
 * ### O papel é quem responde
 *
 * O Windows diz que aceitou o cupom, e não que ele saiu. Por isso a tela não
 * comemora: diz o que olhar no papel e o que mudar se não estiver certo.
 *
 * ### O servidor responde antes de a gaveta abrir
 *
 * O Agente não sabe quem está na tela. Abrir a gaveta no teste e trocar a
 * impressora passam antes pelo servidor, que confere a permissão e anota.
 */

const PORTA_PADRAO = "9100";
const ENDERECO = /^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$/;

type Ligacao = LigacaoDaImpressora["tipo"];

type Estado =
  | { readonly fase: "PROCURANDO" }
  | { readonly fase: "FALHOU"; readonly mensagem: string }
  | {
      readonly fase: "PRONTO";
      readonly cliente: ClienteAgente;
      readonly situacao: ImpressoraNoAgente;
    };

const SEM_AGENTE =
  "O programa do caixa não respondeu neste computador. Sem ele, o comprovante sai pela impressão do navegador. Se este é um caixa instalado, reinicie o computador; se é só para consulta, não há o que ajustar aqui.";
const AGENTE_ANTIGO =
  "O programa do caixa deste computador é de uma versão anterior. Atualize-o com o instalador para escolher a impressora por aqui.";
const AGENTE_PAROU = "O programa do caixa não respondeu. Tente de novo.";

export function ModalImpressora(props: {
  readonly api: ApiDoBalcao;
  readonly estacaoId: string;
  /** Sem a permissão, a janela explica quem faz — e não mostra o formulário. */
  readonly permitido: boolean;
  readonly larguraDaLoja: 58 | 80;
  readonly aoFechar: () => void;
}): ReactNode {
  const { permitido } = props;
  const [estado, setEstado] = useState<Estado>({ fase: "PROCURANDO" });

  const procurar = useCallback(async (): Promise<void> => {
    setEstado({ fase: "PROCURANDO" });
    setEstado(await consultar());
  }, []);

  useEffect(() => {
    if (permitido) void procurar();
  }, [permitido, procurar]);

  if (!permitido) {
    return (
      <Modal titulo="Impressora deste caixa" aoFechar={props.aoFechar}>
        <p className="text-tinta">
          Quem ajusta a impressora é o supervisor ou o gerente, com a matrícula e o PIN
          dele: o teste abre a gaveta.
        </p>
        <p className="text-sm text-tinta-suave">
          Peça para ele entrar neste caixa: menu Caixa → Trocar operador.
        </p>
        <div>
          <Botao tom="secundario" onClick={props.aoFechar}>
            Entendi (Esc)
          </Botao>
        </div>
      </Modal>
    );
  }

  return (
    <Modal titulo="Impressora deste caixa" largura="larga" aoFechar={props.aoFechar}>
      {estado.fase === "PROCURANDO" && (
        <>
          <Carregando oQue="as impressoras" />
          <div>
            <Botao tom="discreto" autoFocus onClick={props.aoFechar}>
              Voltar (Esc)
            </Botao>
          </div>
        </>
      )}

      {estado.fase === "FALHOU" && (
        <>
          <p role="alert" className="text-tinta">
            {estado.mensagem}
          </p>
          <div className="flex gap-3">
            <Botao autoFocus onClick={() => void procurar()}>
              Procurar de novo
            </Botao>
            <Botao tom="discreto" onClick={props.aoFechar}>
              Voltar (Esc)
            </Botao>
          </div>
        </>
      )}

      {estado.fase === "PRONTO" && (
        <Formulario
          api={props.api}
          estacaoId={props.estacaoId}
          larguraDaLoja={props.larguraDaLoja}
          cliente={estado.cliente}
          situacao={estado.situacao}
          aoProcurar={() => void procurar()}
          aoFechar={props.aoFechar}
        />
      )}
    </Modal>
  );
}

async function consultar(): Promise<Estado> {
  const cliente = await agente();
  if (cliente === undefined) return { fase: "FALHOU", mensagem: SEM_AGENTE };

  try {
    const situacao = await cliente.impressora();

    return situacao === undefined
      ? { fase: "FALHOU", mensagem: AGENTE_ANTIGO }
      : { fase: "PRONTO", cliente, situacao };
  } catch {
    return { fase: "FALHOU", mensagem: AGENTE_PAROU };
  }
}

interface Recado {
  readonly bom: boolean;
  readonly texto: string;
}

type Acao = "PAPEL" | "GAVETA" | "SALVAR";

function Formulario(props: {
  readonly api: ApiDoBalcao;
  readonly estacaoId: string;
  readonly larguraDaLoja: 58 | 80;
  readonly cliente: ClienteAgente;
  readonly situacao: ImpressoraNoAgente;
  readonly aoProcurar: () => void;
  readonly aoFechar: () => void;
}): ReactNode {
  const { api, cliente, estacaoId, situacao } = props;
  const atual = situacao.impressora;

  // A apontada à mão não está entre as opções: nada vem marcado, e ela continua
  // valendo até alguém escolher outra.
  const [ligacao, setLigacao] = useState<Ligacao | undefined>(
    atual.tipo === "ARQUIVO" ? undefined : atual.tipo,
  );
  const [nome, setNome] = useState(
    atual.tipo === "WINDOWS" ? atual.nome : (situacao.instaladas[0]?.nome ?? ""),
  );
  const [host, setHost] = useState(atual.tipo === "REDE" ? atual.host : "");
  const [porta, setPorta] = useState(
    atual.tipo === "REDE" ? String(atual.porta ?? PORTA_PADRAO) : PORTA_PADRAO,
  );
  const [larguraPapel, setLarguraPapel] = useState(
    situacao.larguraPapel ?? props.larguraDaLoja,
  );
  const [semAcentos, setSemAcentos] = useState(situacao.semAcentos);
  const [recado, setRecado] = useState<Recado | undefined>(undefined);
  const [fazendo, setFazendo] = useState<Acao | undefined>(undefined);

  /** Mudou a escolha: o que o último teste disse não vale mais. */
  function mudar(aplicar: () => void): void {
    setRecado(undefined);
    aplicar();
  }

  async function fazer(acao: Acao): Promise<void> {
    if (fazendo !== undefined) return;

    const impressora = montarLigacao({ ligacao, nome, host, porta });
    if (typeof impressora === "string") {
      setRecado({ bom: false, texto: impressora });
      return;
    }

    setRecado(undefined);
    setFazendo(acao);
    setRecado(await executar(acao, { impressora, larguraPapel, semAcentos }));
    setFazendo(undefined);
  }

  async function executar(acao: Acao, escolha: EscolhaDeImpressora): Promise<Recado> {
    if (acao !== "PAPEL") {
      try {
        await api.anotarImpressora({
          estacaoId,
          ajuste: acao === "GAVETA" ? "TESTE_DA_GAVETA" : "ESCOLHA",
          impressora: descrever(escolha.impressora),
        });
      } catch (causa) {
        return { bom: false, texto: mensagemDe(causa) };
      }
    }

    try {
      if (acao === "SALVAR") {
        await cliente.escolherImpressora(escolha);
        return { bom: true, texto: "Pronto: vale a partir do próximo comprovante." };
      }

      const aviso = await cliente.testarImpressora(escolha, acao);
      if (aviso.tipo === "NAO_IMPRESSO") return { bom: false, texto: aviso.mensagem };

      return { bom: true, texto: O_QUE_CONFERIR[acao] };
    } catch {
      return { bom: false, texto: AGENTE_PAROU };
    }
  }

  const semOQueTestar = ligacao === undefined || ligacao === "NENHUMA";

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(evento) => {
        evento.preventDefault();
        void fazer("SALVAR");
      }}
    >
      {atual.tipo === "ARQUIVO" && (
        <p className="rounded-md bg-acao-suave px-3 py-2 text-sm text-tinta">
          Hoje ela está apontada à mão, em {atual.caminho}, e continua assim até você
          salvar outra aqui.
        </p>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium text-tinta">
          Como ela está ligada?
        </legend>
        {LIGACOES.map((opcao, posicao) => (
          <label key={opcao.valor} className="flex min-h-alvo items-center gap-3">
            <input
              type="radio"
              name="ligacao-da-impressora"
              // A janela abriu procurando: o foco tem de entrar no formulário,
              // ou o teclado ficaria preso na tela de trás.
              autoFocus={ligacao === undefined ? posicao === 0 : ligacao === opcao.valor}
              className="size-5 accent-acao"
              checked={ligacao === opcao.valor}
              onChange={() => {
                mudar(() => {
                  setLigacao(opcao.valor);
                });
              }}
            />
            <span className="text-tinta">
              {opcao.rotulo}
              <span className="block text-sm text-tinta-suave">{opcao.explicacao}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {ligacao === "WINDOWS" && (
        <DoWindows
          instaladas={situacao.instaladas}
          nome={nome}
          aoMudar={(valor) => {
            mudar(() => {
              setNome(valor);
            });
          }}
          aoProcurar={props.aoProcurar}
        />
      )}

      {ligacao === "REDE" && (
        <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
          <CampoTexto
            rotulo="Endereço da impressora"
            placeholder="192.168.0.50"
            autoComplete="off"
            spellCheck={false}
            maxLength={253}
            ajuda="Ela mostra o número (IP) no papel de autoteste: ligue segurando o botão de avanço."
            value={host}
            onChange={(evento) => {
              const { value } = evento.target;
              mudar(() => {
                setHost(value);
              });
            }}
          />
          <CampoTexto
            rotulo="Porta"
            numerico
            maxLength={5}
            ajuda="Quase sempre 9100."
            value={porta}
            onChange={(evento) => {
              const { value } = evento.target;
              mudar(() => {
                setPorta(value);
              });
            }}
          />
        </div>
      )}

      {!semOQueTestar && (
        <>
          <div className="grid items-end gap-4 sm:grid-cols-2">
            <CampoSelecao
              rotulo="Largura do papel"
              valor={String(larguraPapel)}
              opcoes={[
                { valor: "80", rotulo: "80 mm (o mais comum)" },
                { valor: "58", rotulo: "58 mm (impressora pequena)" },
              ]}
              aoMudar={(valor) => {
                mudar(() => {
                  setLarguraPapel(valor === "58" ? 58 : 80);
                });
              }}
            />
            <label className="flex min-h-alvo items-center gap-3">
              <input
                type="checkbox"
                className="size-5 accent-acao"
                checked={semAcentos}
                onChange={(evento) => {
                  const { checked } = evento.target;
                  mudar(() => {
                    setSemAcentos(checked);
                  });
                }}
              />
              <span className="text-tinta">
                Imprimir sem acentos
                <span className="block text-sm text-tinta-suave">
                  Só se, no teste, as letras com acento saírem trocadas.
                </span>
              </span>
            </label>
          </div>
          <div className="flex flex-wrap gap-3">
            <Botao
              tom="secundario"
              ocupado={fazendo === "PAPEL"}
              rotuloOcupado="Imprimindo…"
              onClick={() => void fazer("PAPEL")}
            >
              Imprimir teste
            </Botao>
            <Botao
              tom="secundario"
              ocupado={fazendo === "GAVETA"}
              rotuloOcupado="Abrindo…"
              onClick={() => void fazer("GAVETA")}
            >
              Abrir a gaveta
            </Botao>
          </div>
        </>
      )}

      {recado !== undefined && (
        <p
          role={recado.bom ? "status" : "alert"}
          className={`rounded-md border px-3 py-2 text-tinta ${
            recado.bom ? "border-borda bg-acao-suave" : "border-erro bg-erro-suave"
          }`}
        >
          {recado.texto}
        </p>
      )}

      <div className="flex gap-3">
        <Botao
          type="submit"
          tamanho="grande"
          ocupado={fazendo === "SALVAR"}
          rotuloOcupado="Salvando…"
        >
          Salvar
        </Botao>
        <Botao tom="discreto" tamanho="grande" onClick={props.aoFechar}>
          Voltar (Esc)
        </Botao>
      </div>
    </form>
  );
}

const LIGACOES: readonly {
  readonly valor: Ligacao;
  readonly rotulo: string;
  readonly explicacao: string;
}[] = [
  {
    valor: "WINDOWS",
    rotulo: "No cabo USB deste computador",
    explicacao: "Já instalada no Windows",
  },
  {
    valor: "REDE",
    rotulo: "Na rede da loja",
    explicacao: "Cabo de rede ou Wi-Fi, com endereço próprio",
  },
  {
    valor: "NENHUMA",
    rotulo: "Sem impressora de cupom",
    explicacao: "O comprovante sai pelo navegador, e a gaveta não abre sozinha",
  },
];

const O_QUE_CONFERIR = {
  PAPEL:
    "Teste enviado. No papel, a linha ===== tem de caber inteira e os acentos têm de sair certos. Deu certo? Falta salvar.",
  GAVETA:
    "Comando enviado. A gaveta não abriu? Confira se o cabo dela está na impressora e se a chave não está travada.",
} as const;

function DoWindows(props: {
  readonly instaladas: readonly ImpressoraInstalada[];
  readonly nome: string;
  readonly aoMudar: (nome: string) => void;
  readonly aoProcurar: () => void;
}): ReactNode {
  const { instaladas, nome } = props;
  const sumiu = nome !== "" && !instaladas.some((impressora) => impressora.nome === nome);

  return (
    <div className="flex flex-col gap-3">
      {instaladas.length === 0 && !sumiu ? (
        <p className="text-tinta">
          Nenhuma impressora de cupom instalada no Windows deste computador. Ligue o cabo,
          instale o programa que veio com ela e procure de novo.
        </p>
      ) : (
        <CampoSelecao
          rotulo="Qual delas"
          valor={nome}
          opcoes={[
            ...(sumiu ? [{ valor: nome, rotulo: `${nome} (não encontrada)` }] : []),
            ...instaladas.map((impressora) => ({
              valor: impressora.nome,
              rotulo: impressora.desconectada
                ? `${impressora.nome} (desligada ou sem cabo)`
                : impressora.nome,
            })),
          ]}
          aoMudar={props.aoMudar}
        />
      )}
      <div>
        <Botao tom="discreto" onClick={props.aoProcurar}>
          Procurar de novo
        </Botao>
      </div>
    </div>
  );
}

/** A ligação escolhida, ou a frase que diz o que falta preencher. */
function montarLigacao(campos: {
  readonly ligacao: Ligacao | undefined;
  readonly nome: string;
  readonly host: string;
  readonly porta: string;
}): LigacaoDaImpressora | string {
  switch (campos.ligacao) {
    case undefined:
      return "Escolha como a impressora está ligada.";
    case "NENHUMA":
      return { tipo: "NENHUMA" };
    case "WINDOWS":
      return campos.nome === ""
        ? "Nenhuma impressora escolhida. Instale-a no Windows e procure de novo."
        : { tipo: "WINDOWS", nome: campos.nome };
    case "REDE": {
      const host = campos.host.trim();
      const porta = Number(campos.porta);

      if (!ENDERECO.test(host)) {
        return "Digite o endereço da impressora, como 192.168.0.50.";
      }
      if (!Number.isInteger(porta) || porta < 1 || porta > 65_535) {
        return "A porta é um número. Na dúvida, use 9100.";
      }

      return { tipo: "REDE", host, porta };
    }
  }
}

function descrever(impressora: LigacaoDaImpressora): string {
  switch (impressora.tipo) {
    case "NENHUMA":
      return "nenhuma";
    case "WINDOWS":
      return `${impressora.nome}, no Windows`;
    case "REDE":
      return `${impressora.host}, na rede`;
  }
}
