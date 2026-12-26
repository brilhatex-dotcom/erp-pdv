import { mensagemDe, useSessao } from "@erp/cliente-api";
import { Botao, Carregando, ErroDeTela } from "@erp/ui";
import { type ReactNode, useCallback, useEffect, useState } from "react";

import { Aviso } from "../componentes/Aviso.js";
import { ProdutosSemDados } from "./fiscal/ProdutosSemDados.js";
import { RegrasDeImposto } from "./fiscal/RegrasDeImposto.js";
import type { RegraDeImposto, SituacaoFiscal } from "./fiscal/situacao.js";

type Estado =
  | { readonly fase: "CARREGANDO" }
  | {
      readonly fase: "PRONTO";
      readonly situacao: SituacaoFiscal;
      readonly regras: readonly RegraDeImposto[];
    }
  | { readonly fase: "FALHOU"; readonly mensagem: string };

/**
 * Nota fiscal: ligar, definir as regras de imposto e preencher os produtos.
 *
 * Desligada, a tela é um botão e uma explicação. Quem não emite nota não
 * precisa saber o que é CSOSN (ADR-0016).
 */
export function NotaFiscal(): ReactNode {
  const { cliente: api, pode } = useSessao();
  const [estado, setEstado] = useState<Estado>({ fase: "CARREGANDO" });
  const [erro, setErro] = useState<string | undefined>();
  const [mudando, setMudando] = useState(false);

  const carregar = useCallback(async (): Promise<void> => {
    try {
      const [situacao, { itens }] = await Promise.all([
        api.requisitar<SituacaoFiscal>("/api/fiscal/situacao"),
        api.requisitar<{ readonly itens: readonly RegraDeImposto[] }>(
          "/api/fiscal/regras",
        ),
      ]);
      setEstado({ fase: "PRONTO", situacao, regras: itens });
    } catch (causa) {
      setEstado({ fase: "FALHOU", mensagem: mensagemDe(causa) });
    }
  }, [api]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function definir(ativo: boolean): Promise<void> {
    setMudando(true);
    setErro(undefined);

    try {
      await api.requisitar("/api/fiscal/situacao", { metodo: "PUT", corpo: { ativo } });
      await carregar();
    } catch (causa) {
      setErro(mensagemDe(causa));
    } finally {
      setMudando(false);
    }
  }

  if (estado.fase === "CARREGANDO") return <Carregando oQue="a nota fiscal" />;

  if (estado.fase === "FALHOU") {
    return (
      <ErroDeTela mensagem={estado.mensagem} aoTentarDeNovo={() => void carregar()} />
    );
  }

  const { situacao, regras } = estado;
  const podeLigar = pode("config:fiscal");

  return (
    <section className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-tinta">Nota fiscal</h1>

        {/* Sai daqui quando houver emissão: até lá, ninguém pode achar que emitiu. */}
        <Aviso tom="atencao">
          O sistema ainda <strong>não emite</strong> nota fiscal. Esta tela deixa o
          cadastro pronto para quando a emissão chegar.
        </Aviso>

        {erro !== undefined && <Aviso tom="erro">{erro}</Aviso>}

        {situacao.impedimento !== undefined && (
          <Aviso tom="atencao">{situacao.impedimento}</Aviso>
        )}

        {!situacao.ativo && (
          <p className="text-tinta">
            Está desligada, e o resto do sistema funciona normalmente. Ao ligar, o
            cadastro de produtos passa a pedir NCM e regra de imposto. Nada do que já
            existe muda.
          </p>
        )}

        {podeLigar && (
          <div>
            <Botao
              tom={situacao.ativo ? "secundario" : "primario"}
              ocupado={mudando}
              rotuloOcupado={situacao.ativo ? "Desligando…" : "Ligando…"}
              disabled={!situacao.ativo && situacao.impedimento !== undefined}
              onClick={() => void definir(!situacao.ativo)}
            >
              {situacao.ativo ? "Desligar nota fiscal" : "Ligar nota fiscal"}
            </Botao>
          </div>
        )}
      </header>

      {/* Sem regime atendido não há códigos para escolher: resolve-se antes na Empresa. */}
      {situacao.ativo && situacao.situacoesIcms.length > 0 && (
        <>
          <RegrasDeImposto situacao={situacao} regras={regras} aoMudar={carregar} />
          <ProdutosSemDados regras={regras} aoPreencher={carregar} />
        </>
      )}
    </section>
  );
}
