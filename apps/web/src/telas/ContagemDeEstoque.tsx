import { mensagemDe, useSessao } from "@erp/cliente-api";
import { Botao, CampoSelecao, Carregando, ErroDeTela, Vazio } from "@erp/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { Aviso } from "../componentes/Aviso.js";
import { Conferencia, Resultado } from "./contagem/Conferencia.js";
import { Contar } from "./contagem/Contar.js";
import { CAMINHO_DAS_CONTAGENS, quando } from "./contagem/comum.js";

/**
 * Contagem de estoque (ADR-0038).
 *
 * ### Contar é uma pessoa em pé, com o celular na mão
 *
 * Por isso a tela de contar não mostra o que o sistema espera — quem vê "20"
 * conta 20 — e a conferência é outra tela, de outra pessoa, sentada.
 */

interface ContagemNaLista {
  readonly id: string;
  readonly nome: string;
  readonly situacao: "ABERTA" | "CONFIRMADA" | "CANCELADA";
  readonly abertaEm: string;
  readonly abertaPor: string;
  readonly encerradaEm?: string;
  readonly encerradaPor?: string;
}

interface Categoria {
  readonly id: string;
  readonly nome: string;
}

type Tela =
  | { readonly fase: "LISTA" }
  | { readonly fase: "CONTAR" | "CONFERIR" | "RESULTADO"; readonly id: string };

export function ContagemDeEstoque(): ReactNode {
  const [tela, setTela] = useState<Tela>({ fase: "LISTA" });
  const voltar = useCallback(() => {
    setTela({ fase: "LISTA" });
  }, []);

  switch (tela.fase) {
    case "CONTAR":
      return (
        <Contar
          id={tela.id}
          aoVoltar={voltar}
          aoConferir={() => {
            setTela({ fase: "CONFERIR", id: tela.id });
          }}
        />
      );
    case "CONFERIR":
      return (
        <Conferencia
          id={tela.id}
          aoContar={() => {
            setTela({ fase: "CONTAR", id: tela.id });
          }}
          aoVoltar={voltar}
          aoConfirmar={() => {
            setTela({ fase: "RESULTADO", id: tela.id });
          }}
        />
      );
    case "RESULTADO":
      return <Resultado id={tela.id} aoVoltar={voltar} />;
    default:
      return <Lista aoAbrir={setTela} />;
  }
}

type EstadoDaLista =
  | { readonly fase: "CARREGANDO" }
  | { readonly fase: "FALHOU"; readonly mensagem: string }
  | {
      readonly fase: "PRONTO";
      readonly contagens: readonly ContagemNaLista[];
      readonly categorias: readonly Categoria[];
    };

const LOJA_INTEIRA = "";

function Lista({ aoAbrir }: { readonly aoAbrir: (tela: Tela) => void }): ReactNode {
  const { cliente: api, pode } = useSessao();
  const [estado, setEstado] = useState<EstadoDaLista>({ fase: "CARREGANDO" });
  const [oQue, setOQue] = useState(LOJA_INTEIRA);
  const [erro, setErro] = useState<string>();
  const [abrindo, setAbrindo] = useState(false);
  const jaCarregou = useRef(false);

  const carregar = useCallback(async (): Promise<void> => {
    setEstado({ fase: "CARREGANDO" });
    try {
      const [contagens, categorias] = await Promise.all([
        api.requisitar<{ itens: ContagemNaLista[] }>(CAMINHO_DAS_CONTAGENS),
        api.requisitar<{ itens: Categoria[] }>("/api/categorias"),
      ]);
      setEstado({
        fase: "PRONTO",
        contagens: contagens.itens,
        categorias: categorias.itens,
      });
    } catch (causa) {
      setEstado({ fase: "FALHOU", mensagem: mensagemDe(causa) });
    }
  }, [api]);

  useEffect(() => {
    if (jaCarregou.current) return;
    jaCarregou.current = true;
    void carregar();
  });

  if (estado.fase === "CARREGANDO") return <Carregando oQue="as contagens" />;
  if (estado.fase === "FALHOU") {
    return (
      <ErroDeTela mensagem={estado.mensagem} aoTentarDeNovo={() => void carregar()} />
    );
  }

  async function comecar(): Promise<void> {
    setAbrindo(true);
    setErro(undefined);
    try {
      const { id } = await api.requisitar<{ id: string }>(CAMINHO_DAS_CONTAGENS, {
        metodo: "POST",
        corpo: oQue === LOJA_INTEIRA ? {} : { categoriaId: oQue },
      });
      aoAbrir({ fase: "CONTAR", id });
    } catch (causa) {
      setErro(mensagemDe(causa));
      setAbrindo(false);
    }
  }

  const confere = pode("estoque:confirmar_inventario");

  return (
    <section className="flex flex-col gap-6">
      <header>
        <h1 className="text-xl font-semibold text-tinta">Contagem de estoque</h1>
        <p className="text-sm text-tinta-suave">
          Conte com a loja aberta: o que for vendido depois de contado é descontado
          sozinho. Mais de uma pessoa pode contar ao mesmo tempo, cada uma no seu celular.
        </p>
      </header>

      {erro !== undefined && <Aviso tom="erro">{erro}</Aviso>}

      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(evento) => {
          evento.preventDefault();
          void comecar();
        }}
      >
        <CampoSelecao
          rotulo="O que contar"
          valor={oQue}
          opcoes={[
            { valor: LOJA_INTEIRA, rotulo: "Loja inteira" },
            ...estado.categorias.map(({ id, nome }) => ({ valor: id, rotulo: nome })),
          ]}
          aoMudar={setOQue}
        />
        <Botao type="submit" ocupado={abrindo}>
          Começar contagem
        </Botao>
      </form>

      {estado.contagens.length === 0 ? (
        <Vazio
          titulo="Nenhuma contagem ainda."
          descricao="Comece por uma categoria pequena: dá para terminar no mesmo dia."
        />
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Contagens">
          {estado.contagens.map((contagem) => (
            <li
              key={contagem.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-borda bg-papel p-3"
            >
              <span className="flex flex-col">
                <strong className="text-tinta">{contagem.nome}</strong>
                <span className="text-sm text-tinta-suave">{historico(contagem)}</span>
              </span>
              <span className="flex flex-wrap gap-2">
                {contagem.situacao === "ABERTA" && (
                  <Botao
                    aria-label={`Continuar a contar: ${contagem.nome}`}
                    onClick={() => {
                      aoAbrir({ fase: "CONTAR", id: contagem.id });
                    }}
                  >
                    Continuar a contar
                  </Botao>
                )}
                {contagem.situacao === "ABERTA" && confere && (
                  <Botao
                    tom="secundario"
                    aria-label={`Conferir: ${contagem.nome}`}
                    onClick={() => {
                      aoAbrir({ fase: "CONFERIR", id: contagem.id });
                    }}
                  >
                    Conferir
                  </Botao>
                )}
                {contagem.situacao === "CONFIRMADA" && confere && (
                  <Botao
                    tom="secundario"
                    aria-label={`Ver resultado: ${contagem.nome}, ${historico(contagem)}`}
                    onClick={() => {
                      aoAbrir({ fase: "RESULTADO", id: contagem.id });
                    }}
                  >
                    Ver resultado
                  </Botao>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function historico(contagem: ContagemNaLista): string {
  if (contagem.encerradaEm === undefined) {
    return `Aberta por ${contagem.abertaPor} em ${quando(contagem.abertaEm)}`;
  }

  const feito = contagem.situacao === "CONFIRMADA" ? "Confirmada" : "Cancelada";
  return `${feito} por ${contagem.encerradaPor ?? "—"} em ${quando(contagem.encerradaEm)}`;
}
