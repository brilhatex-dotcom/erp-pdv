import { mensagemDe } from "@erp/cliente-api";
import { Botao, CampoTexto, formatarDinheiro, formatarQuantidade } from "@erp/ui";
import { type ReactNode, useCallback, useEffect, useState } from "react";

import type { ApiDoBalcao } from "../api/servidor.js";
import type {
  Comprovante,
  NotaNoFio,
  NotasDoCaixa,
  ProdutoDaNota,
  SituacaoDaNota,
} from "../api/tipos.js";
import { Modal } from "./Modal.js";
import { horaDe } from "./ModalGuardadas.js";

/**
 * As notas deste caixa: ver, corrigir a recusada e enviar de novo (ADR-0040).
 *
 * Hoje só existe no treinamento, e toda nota daqui é simulada. A janela diz
 * isso o tempo todo, porque a nota na tela tem chave e protocolo com cara de
 * verdade.
 */

type Vista =
  | { readonly tipo: "LISTA" }
  | { readonly tipo: "VER"; readonly nota: NotaNoFio }
  | { readonly tipo: "CORRIGIR"; readonly nota: NotaNoFio };

export function ModalNotas(props: {
  readonly api: ApiDoBalcao;
  readonly estacaoId: string;
  readonly podeCorrigir: boolean;
  readonly aoFechar: () => void;
}): ReactNode {
  const [vista, setVista] = useState<Vista>({ tipo: "LISTA" });
  const voltar = (): void => {
    setVista({ tipo: "LISTA" });
  };

  switch (vista.tipo) {
    case "VER":
      return <VerNota api={props.api} nota={vista.nota} aoFechar={voltar} />;
    case "CORRIGIR":
      return <CorrigirNota api={props.api} nota={vista.nota} aoFechar={voltar} />;
    case "LISTA":
      return <ListaDeNotas {...props} aoAbrir={setVista} />;
  }
}

const RELER_MS = 2_000;

function ListaDeNotas(props: {
  readonly api: ApiDoBalcao;
  readonly estacaoId: string;
  readonly podeCorrigir: boolean;
  readonly aoAbrir: (vista: Vista) => void;
  readonly aoFechar: () => void;
}): ReactNode {
  const { api, estacaoId } = props;
  const [notas, setNotas] = useState<NotasDoCaixa | undefined>(undefined);
  const [erro, setErro] = useState<string | undefined>(undefined);
  const [ocupado, setOcupado] = useState(false);

  const ler = useCallback(async (): Promise<void> => {
    try {
      setNotas(await api.notas(estacaoId));
      setErro(undefined);
    } catch (causa) {
      setErro(mensagemDe(causa));
    }
  }, [api, estacaoId]);

  // Quem emite é o servidor, no tempo dele: a lista se atualiza sozinha.
  useEffect(() => {
    void ler();
    const relogio = setInterval(() => void ler(), RELER_MS);

    return (): void => {
      clearInterval(relogio);
    };
  }, [ler]);

  async function pedir(acao: () => Promise<void>): Promise<void> {
    setOcupado(true);
    try {
      await acao();
      await ler();
    } catch (causa) {
      setErro(mensagemDe(causa));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Modal titulo="Notas de treino" aoFechar={props.aoFechar} largura="larga">
      <p className="text-sm text-tinta-suave">
        São notas de mentira, para treinar. Nenhuma vai para a Receita nem vale para o
        cliente.
      </p>

      {erro !== undefined && (
        <p role="alert" className="text-sm text-erro">
          {erro}
        </p>
      )}

      {notas === undefined ? (
        erro === undefined && <p className="text-tinta-suave">Procurando…</p>
      ) : (
        <>
          <Internet
            ligada={notas.internetLigada}
            ocupado={ocupado}
            aoTrocar={() =>
              void pedir(() => api.ligarInternetDaNota(!notas.internetLigada))
            }
          />
          {notas.itens.length === 0 ? (
            <p className="text-tinta-suave">
              Nenhuma nota ainda. Conclua uma venda, e a nota dela aparece aqui.
            </p>
          ) : (
            <ul
              aria-label="Notas deste caixa"
              className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto"
            >
              {notas.itens.map((nota) => (
                <LinhaDaNota
                  key={nota.id}
                  nota={nota}
                  podeCorrigir={props.podeCorrigir}
                  ocupado={ocupado}
                  aoVer={() => {
                    props.aoAbrir({ tipo: "VER", nota });
                  }}
                  aoCorrigir={() => {
                    props.aoAbrir({ tipo: "CORRIGIR", nota });
                  }}
                  aoReenviar={() => void pedir(() => api.reenviarNota(nota.id))}
                />
              ))}
            </ul>
          )}
        </>
      )}

      <Voltar aoFechar={props.aoFechar} />
    </Modal>
  );
}

function Internet(props: {
  readonly ligada: boolean;
  readonly ocupado: boolean;
  readonly aoTrocar: () => void;
}): ReactNode {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2 ${
        props.ligada ? "border-borda" : "border-atencao bg-atencao-suave"
      }`}
    >
      <p className="text-tinta">
        {props.ligada
          ? "Internet da loja de treino: ligada"
          : "Internet da loja de treino: desligada. Venda e veja a nota sair mesmo assim."}
      </p>
      <Botao tom="secundario" ocupado={props.ocupado} onClick={props.aoTrocar}>
        {props.ligada ? "Desligar a internet" : "Ligar a internet"}
      </Botao>
    </div>
  );
}

const SITUACOES: Readonly<Record<SituacaoDaNota, string>> = {
  PENDENTE: "Enviando",
  CONTINGENCIA: "Emitida sem internet, esperando confirmação",
  AUTORIZADO: "Autorizada",
  REJEITADO: "Recusada",
  CANCELADO: "Cancelada junto com a venda",
  INUTILIZADO: "Venda cancelada; o número da nota não será usado",
  DISPENSADO: "Venda cancelada antes de a nota sair",
};

function LinhaDaNota(props: {
  readonly nota: NotaNoFio;
  readonly podeCorrigir: boolean;
  readonly ocupado: boolean;
  readonly aoVer: () => void;
  readonly aoCorrigir: () => void;
  readonly aoReenviar: () => void;
}): ReactNode {
  const { nota } = props;
  const recusada = nota.situacao === "REJEITADO" && !nota.vendaCancelada;
  const cancelando = nota.vendaCancelada && nota.situacao === "AUTORIZADO";

  return (
    <li className="flex flex-col gap-2 rounded-md border border-borda px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-tinta">
          Venda {nota.vendaNumero}
          {nota.numero !== undefined && ` · nota ${String(nota.numero)}`}
          <span className="block text-sm text-tinta-suave">
            {horaDe(nota.criadaEm)} ·{" "}
            {cancelando
              ? "Venda cancelada; a nota ainda está valendo"
              : SITUACOES[nota.situacao]}
          </span>
        </span>
        <span className="flex gap-2">
          {nota.chave !== undefined && (
            <Botao tom="secundario" onClick={props.aoVer}>
              Ver a nota
            </Botao>
          )}
          {recusada && props.podeCorrigir && (
            <Botao onClick={props.aoCorrigir}>Corrigir</Botao>
          )}
          {recusada && (
            <Botao tom="secundario" disabled={props.ocupado} onClick={props.aoReenviar}>
              Enviar de novo
            </Botao>
          )}
        </span>
      </div>
      {nota.mensagem !== undefined && (
        <p className="rounded bg-atencao-suave px-2 py-1 text-sm text-tinta">
          {nota.mensagem}
        </p>
      )}
      {recusada && !props.podeCorrigir && (
        <p className="text-sm text-tinta-suave">
          Quem corrige o cadastro do produto é o gerente. No treino, entre com a matrícula
          903.
        </p>
      )}
    </li>
  );
}

function VerNota(props: {
  readonly api: ApiDoBalcao;
  readonly nota: NotaNoFio;
  readonly aoFechar: () => void;
}): ReactNode {
  const { api, nota } = props;
  const [comprovante, setComprovante] = useState<Comprovante | undefined>(undefined);
  const [erro, setErro] = useState<string | undefined>(undefined);

  useEffect(() => {
    api.comprovante(nota.vendaId).then(setComprovante, (causa: unknown) => {
      setErro(mensagemDe(causa));
    });
  }, [api, nota.vendaId]);

  return (
    <Modal titulo={`Nota de treino ${String(nota.numero)}`} aoFechar={props.aoFechar}>
      {erro !== undefined && (
        <p role="alert" className="text-sm text-erro">
          {erro}
        </p>
      )}
      {comprovante === undefined ? (
        erro === undefined && <p className="text-tinta-suave">Abrindo a nota…</p>
      ) : (
        <article
          aria-label="Nota fiscal de treino"
          className="flex flex-col gap-3 rounded-md border border-borda p-4 text-sm text-tinta"
        >
          <p className="rounded bg-atencao-suave px-2 py-1 text-center font-semibold">
            TREINAMENTO — SEM VALOR FISCAL
          </p>
          {nota.situacao === "CONTINGENCIA" && (
            <p className="text-center">Emitida sem internet, esperando confirmação</p>
          )}
          {nota.situacao === "CANCELADO" && (
            <p className="text-center font-semibold">NOTA CANCELADA</p>
          )}
          <p className="text-center">
            <strong className="block">{comprovante.loja?.nome}</strong>
            CNPJ {comprovante.loja?.cnpj}
            <span className="block">{comprovante.loja?.endereco}</span>
          </p>
          <ul aria-label="Itens da nota" className="border-y border-borda py-2">
            {comprovante.venda.itens.map((item) => (
              <li key={item.numero} className="flex justify-between gap-3">
                <span>
                  {formatarQuantidade(item.quantidade.milesimos)}{" "}
                  {item.quantidade.unidade.toLowerCase()} × {item.descricao}
                </span>
                <span className="font-numero">{formatarDinheiro(item.total)}</span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between text-base font-semibold">
            <span>Total</span>
            <span className="font-numero">
              {formatarDinheiro(comprovante.venda.total)}
            </span>
          </p>
          <p>
            Série {nota.serie}, número {nota.numero}
            <span className="block">Chave de acesso:</span>
            <span className="block font-numero">
              {nota.chave?.replace(/(\d{4})(?=\d)/g, "$1 ")}
            </span>
            {nota.protocolo !== undefined && (
              <span className="block">Protocolo: {nota.protocolo}</span>
            )}
          </p>
        </article>
      )}
      <Voltar aoFechar={props.aoFechar} />
    </Modal>
  );
}

function CorrigirNota(props: {
  readonly api: ApiDoBalcao;
  readonly nota: NotaNoFio;
  readonly aoFechar: () => void;
}): ReactNode {
  const { api, nota, aoFechar } = props;
  const [produtos, setProdutos] = useState<readonly ProdutoDaNota[]>([]);
  const [digitados, setDigitados] = useState<Readonly<Record<string, string>>>({});
  const [erro, setErro] = useState<string | undefined>(undefined);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    api.produtosDaNota(nota.id).then(
      (todos) => {
        // Sem falta no cadastro, a recusa foi de um NCM que não existe — e o
        // operador é quem sabe de qual: mostra todos.
        const comFalta = todos.filter((produto) => produto.incompleto);
        const aCorrigir = comFalta.length > 0 ? comFalta : todos;
        setProdutos(aCorrigir);
        setDigitados(Object.fromEntries(aCorrigir.map(({ id, ncm }) => [id, ncm ?? ""])));
      },
      (causa: unknown) => {
        setErro(mensagemDe(causa));
      },
    );
  }, [api, nota.id]);

  async function enviar(): Promise<void> {
    setErro(undefined);
    setOcupado(true);
    try {
      await api.corrigirNota(
        nota.id,
        produtos.map(({ id }) => ({ produtoId: id, ncm: digitados[id] ?? "" })),
      );
      aoFechar();
    } catch (causa) {
      setErro(mensagemDe(causa));
      setOcupado(false);
    }
  }

  return (
    <Modal
      titulo={`Corrigir a nota da venda ${String(nota.vendaNumero)}`}
      aoFechar={aoFechar}
    >
      <p className="text-tinta">{nota.mensagem}</p>
      <p className="text-sm text-tinta-suave">
        O NCM tem 8 números e vem na nota do fornecedor. Para o bolo do treino, use
        19059090. A correção fica no cadastro: a próxima venda já sai certa.
      </p>
      {erro !== undefined && (
        <p role="alert" className="text-sm text-erro">
          {erro}
        </p>
      )}
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(evento) => {
          evento.preventDefault();
          void enviar();
        }}
      >
        {produtos.map((produto, indice) => (
          <CampoTexto
            key={produto.id}
            // Os campos chegam depois da janela: o foco vem com o primeiro.
            autoFocus={indice === 0}
            rotulo={`NCM de ${produto.descricao}`}
            numerico
            maxLength={10}
            value={digitados[produto.id] ?? ""}
            onChange={(evento) => {
              setDigitados({ ...digitados, [produto.id]: evento.target.value });
            }}
          />
        ))}
        <div className="flex gap-3">
          <Botao
            type="submit"
            disabled={produtos.length === 0}
            ocupado={ocupado}
            rotuloOcupado="Enviando…"
          >
            Corrigir e enviar de novo
          </Botao>
          <Botao tom="discreto" onClick={aoFechar}>
            Voltar (Esc)
          </Botao>
        </div>
      </form>
    </Modal>
  );
}

function Voltar(props: { readonly aoFechar: () => void }): ReactNode {
  return (
    <div>
      <Botao tom="discreto" onClick={props.aoFechar}>
        Voltar (Esc)
      </Botao>
    </div>
  );
}
