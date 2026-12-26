import { mensagemDe, useSessao } from "@erp/cliente-api";
import { Botao, CampoSelecao, CampoTexto, Carregando, ErroDeTela, Vazio } from "@erp/ui";
import {
  type ReactNode,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useState,
} from "react";

import { Aviso } from "../../componentes/Aviso.js";
import type { RegraDeImposto } from "./situacao.js";

type Pendencia = "SEM_NCM" | "SEM_REGRA" | "REGRA_NAO_SERVE" | "SEM_CEST";

interface ProdutoPendente {
  readonly id: string;
  readonly sku: string;
  readonly descricao: string;
  readonly pendencias: readonly Pendencia[];
}

interface Pendentes {
  readonly total: number;
  readonly itens: readonly ProdutoPendente[];
}

type Estado =
  | { readonly fase: "CARREGANDO" }
  | { readonly fase: "PRONTO"; readonly pendentes: Pendentes }
  | { readonly fase: "FALHOU"; readonly mensagem: string };

const FALTA: Record<Pendencia, string> = {
  SEM_NCM: "falta o NCM",
  SEM_REGRA: "falta a regra",
  REGRA_NAO_SERVE: "a regra não serve",
  SEM_CEST: "falta o CEST",
};

/**
 * O que falta para os produtos saírem na nota — e o lugar de resolver.
 *
 * A loja liga a nota fiscal com centenas de produtos já cadastrados. Abrir um a
 * um seria uma semana de trabalho: aqui se escolhe a categoria, marca-se a tela
 * inteira e preenche-se de uma vez.
 */
export function ProdutosSemDados({
  regras,
  aoPreencher,
}: {
  readonly regras: readonly RegraDeImposto[];
  /** A contagem de produtos por regra, na lista ao lado, muda junto. */
  readonly aoPreencher: () => Promise<void>;
}): ReactNode {
  const { cliente: api } = useSessao();
  const [estado, setEstado] = useState<Estado>({ fase: "CARREGANDO" });
  const [categorias, setCategorias] = useState<
    readonly { readonly id: string; readonly nome: string }[]
  >([]);
  const [categoriaId, setCategoriaId] = useState("");
  const [termo, setTermo] = useState("");
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(new Set());
  const [regraId, setRegraId] = useState("");
  const [ncm, setNcm] = useState("");
  const [cest, setCest] = useState("");
  const [erro, setErro] = useState<string | undefined>();
  const [aviso, setAviso] = useState<string | undefined>();
  const [salvando, setSalvando] = useState(false);

  const buscar = useCallback(
    async (categoria: string, procurado: string): Promise<void> => {
      const filtro = new URLSearchParams({ termo: procurado.trim() });
      if (categoria !== "") filtro.set("categoriaId", categoria);

      try {
        const pendentes = await api.requisitar<Pendentes>(
          `/api/fiscal/pendencias?${filtro.toString()}`,
        );
        setMarcados(new Set());
        setEstado({ fase: "PRONTO", pendentes });
      } catch (causa) {
        setEstado({ fase: "FALHOU", mensagem: mensagemDe(causa) });
      }
    },
    [api],
  );

  useEffect(() => {
    void buscar("", "");

    // Sem categorias, a busca por nome continua servindo.
    api
      .requisitar<{ readonly itens: readonly { id: string; nome: string }[] }>(
        "/api/categorias",
      )
      .then((resposta) => {
        setCategorias(resposta.itens);
      })
      .catch(() => undefined);
  }, [api, buscar]);

  if (estado.fase === "CARREGANDO") return <Carregando oQue="os produtos" />;

  if (estado.fase === "FALHOU") {
    return (
      <ErroDeTela
        mensagem={estado.mensagem}
        aoTentarDeNovo={() => void buscar(categoriaId, termo)}
      />
    );
  }

  const { itens, total } = estado.pendentes;
  const todosMarcados = itens.length > 0 && marcados.size === itens.length;
  const filtrando = categoriaId !== "" || termo.trim() !== "";

  async function preencher(evento: SyntheticEvent): Promise<void> {
    evento.preventDefault();
    if (salvando) return;

    if (marcados.size === 0) {
      setErro("Marque os produtos que vai preencher.");
      return;
    }

    setSalvando(true);
    setErro(undefined);
    setAviso(undefined);

    try {
      const { quantidade } = await api.requisitar<{ readonly quantidade: number }>(
        "/api/fiscal/classificar",
        {
          metodo: "POST",
          corpo: {
            produtoIds: [...marcados],
            ...(regraId === "" ? {} : { perfilTributarioId: regraId }),
            ...(ncm === "" ? {} : { ncm }),
            ...(cest === "" ? {} : { cest }),
          },
        },
      );
      setAviso(
        quantidade === 1
          ? "1 produto preenchido."
          : `${String(quantidade)} produtos preenchidos.`,
      );
      // O NCM de uma leva raramente é o da próxima; a regra costuma ser.
      setNcm("");
      setCest("");
      await Promise.all([buscar(categoriaId, termo), aoPreencher()]);
    } catch (causa) {
      setErro(mensagemDe(causa));
    } finally {
      setSalvando(false);
    }
  }

  function alternar(id: string): void {
    const novos = new Set(marcados);
    if (!novos.delete(id)) novos.add(id);
    setMarcados(novos);
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby="titulo-pendentes">
      <div>
        <h2 id="titulo-pendentes" className="text-lg font-semibold text-tinta">
          Produtos sem dados para a nota
        </h2>
        <p className="text-sm text-tinta-suave">
          O NCM e o CEST vêm na nota do fornecedor. O caixa vende normalmente mesmo com
          produtos nesta lista.
        </p>
      </div>

      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(evento) => {
          evento.preventDefault();
          void buscar(categoriaId, termo);
        }}
      >
        <CampoSelecao
          rotulo="Categoria"
          valor={categoriaId}
          opcoes={[
            { valor: "", rotulo: "Todas" },
            ...categorias.map(({ id, nome }) => ({ valor: id, rotulo: nome })),
          ]}
          aoMudar={(valor) => {
            setCategoriaId(valor);
            void buscar(valor, termo);
          }}
        />
        <CampoTexto
          rotulo="Nome ou código"
          value={termo}
          onChange={(evento) => {
            setTermo(evento.target.value);
          }}
        />
        <Botao type="submit" tom="secundario">
          Buscar
        </Botao>
      </form>

      {/* Fica no lugar mesmo vazio: o leitor de tela só anuncia o que muda aqui dentro. */}
      <p role="status" className="text-sm font-medium text-ok">
        {aviso}
      </p>

      {itens.length === 0 ? (
        <Vazio
          titulo={
            filtrando
              ? "Nenhum produto com falta nesta busca."
              : "Nenhum produto com falta. O cadastro está pronto para a nota."
          }
        />
      ) : (
        <>
          <p className="text-sm text-tinta-suave">
            {total === itens.length
              ? `${String(total)} com falta.`
              : `${String(total)} com falta. Mostrando ${String(itens.length)}; os outros aparecem conforme você preenche.`}
          </p>

          <div className="rounded-md border border-borda bg-papel">
            <label className="flex items-center gap-3 border-b border-borda px-4 py-3 font-medium text-tinta">
              <input
                type="checkbox"
                className="size-5 accent-acao"
                checked={todosMarcados}
                onChange={() => {
                  setMarcados(
                    new Set(todosMarcados ? [] : itens.map((produto) => produto.id)),
                  );
                }}
              />
              Marcar os {itens.length} da tela
            </label>
            <ul className="max-h-96 divide-y divide-borda overflow-y-auto">
              {itens.map((produto) => (
                <li key={produto.id}>
                  <label className="flex items-center gap-3 px-4 py-2 text-tinta">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 accent-acao"
                      checked={marcados.has(produto.id)}
                      onChange={() => {
                        alternar(produto.id);
                      }}
                    />
                    <span>
                      {produto.descricao}
                      <span className="block text-sm text-tinta-suave">
                        {produto.sku} ·{" "}
                        {produto.pendencias
                          .map((pendencia) => FALTA[pendencia])
                          .join(", ")}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>

          <form
            onSubmit={(evento) => void preencher(evento)}
            className="flex flex-col gap-4 rounded-md border border-borda bg-papel p-4"
            aria-label="Preencher os marcados"
            noValidate
          >
            <p className="text-sm text-tinta-suave">
              Preencha só o que quer mudar. O que ficar em branco continua como está em
              cada produto.
            </p>

            {erro !== undefined && <Aviso tom="erro">{erro}</Aviso>}

            <CampoSelecao
              rotulo="Regra de imposto"
              valor={regraId}
              opcoes={[
                { valor: "", rotulo: "Não mudar" },
                ...regras
                  .filter((regra) => regra.serve)
                  .map((regra) => ({ valor: regra.id, rotulo: regra.nome })),
              ]}
              aoMudar={setRegraId}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <CampoTexto
                rotulo="NCM"
                numerico
                ajuda="8 números."
                value={ncm}
                onChange={(evento) => {
                  setNcm(evento.target.value.replace(/\D/g, "").slice(0, 8));
                }}
              />
              <CampoTexto
                rotulo="CEST"
                numerico
                ajuda="7 números. Só para imposto já pago por substituição."
                value={cest}
                onChange={(evento) => {
                  setCest(evento.target.value.replace(/\D/g, "").slice(0, 7));
                }}
              />
            </div>

            <div>
              <Botao type="submit" ocupado={salvando} rotuloOcupado="Preenchendo…">
                {marcados.size === 0
                  ? "Preencher os marcados"
                  : `Preencher ${String(marcados.size)} marcado${marcados.size === 1 ? "" : "s"}`}
              </Botao>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
