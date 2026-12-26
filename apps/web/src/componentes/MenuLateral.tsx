import { useSessao } from "@erp/cliente-api";
import { Botao, juntarClasses } from "@erp/ui";
import { type ReactNode, useState } from "react";

import { nomeDoPapel } from "../papeis.js";
import { GRUPOS, type Secao } from "../secoes.js";

/**
 * Menu da retaguarda.
 *
 * No computador fica na lateral e rola sozinho: as dezenove seções em botões no
 * alto ocupavam três linhas e empurravam o conteúdo para baixo em toda tela. No
 * celular e no tablet, onde não há lateral para dar, recolhe num botão — é com
 * o celular na mão que se conta o estoque.
 */
export function MenuLateral({
  secao,
  aoAbrir,
}: {
  readonly secao: Secao;
  readonly aoAbrir: (secao: Secao) => void;
}): ReactNode {
  const { usuario, sair, pode } = useSessao();
  const [aberto, setAberto] = useState(false);

  const grupos = GRUPOS.map((grupo) => ({
    titulo: grupo.titulo,
    secoes: grupo.secoes.filter(
      (atual) => atual.permissao === undefined || pode(atual.permissao),
    ),
  })).filter((grupo) => grupo.secoes.length > 0);

  return (
    <header className="border-b border-borda bg-papel lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-60 lg:shrink-0 lg:flex-col lg:border-r lg:border-b-0">
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:block focus:px-4 focus:py-3 focus:font-medium focus:text-acao"
      >
        Ir para o conteúdo
      </a>

      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <span className="text-lg font-semibold text-tinta">Retaguarda</span>
        <Botao
          tom="secundario"
          className="lg:hidden"
          aria-expanded={aberto}
          aria-controls="menu-da-retaguarda"
          onClick={() => {
            setAberto(!aberto);
          }}
        >
          Menu
        </Botao>
      </div>

      <div
        id="menu-da-retaguarda"
        className={juntarClasses(
          aberto ? "flex" : "hidden lg:flex",
          "flex-col lg:min-h-0 lg:flex-1",
        )}
      >
        <nav
          aria-label="Seções da retaguarda"
          className="flex flex-col gap-3 px-2 pb-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto"
        >
          {grupos.map(({ titulo, secoes }) => (
            <div key={titulo ?? "inicio"}>
              {titulo !== undefined && (
                <p
                  id={`grupo-${titulo}`}
                  className="px-4 pb-1 text-xs font-semibold text-tinta-suave"
                >
                  {titulo}
                </p>
              )}
              <ul aria-labelledby={titulo === undefined ? undefined : `grupo-${titulo}`}>
                {secoes.map((atual) => (
                  <li key={atual.chave}>
                    <Opcao
                      rotulo={atual.rotulo}
                      ativa={secao === atual.chave}
                      aoAbrir={() => {
                        setAberto(false);
                        aoAbrir(atual.chave);
                      }}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="flex items-center justify-between gap-3 border-t border-borda px-4 py-3 text-sm">
          <span className="min-w-0">
            <span className="block truncate font-medium text-tinta">{usuario?.nome}</span>
            <span className="block truncate text-tinta-suave">
              {nomeDoPapel(usuario?.papel ?? "")}
            </span>
          </span>
          <Botao tom="secundario" onClick={() => void sair()}>
            Sair
          </Botao>
        </div>
      </div>
    </header>
  );
}

/**
 * Uma linha do menu.
 *
 * Com mouse a linha tem 36px, e não os 44 do alvo mínimo: ela atravessa o menu
 * inteiro, então continua fácil de acertar, e cabem mais seções sem rolar. No
 * dedo, valem os 44.
 */
function Opcao({
  rotulo,
  ativa,
  aoAbrir,
}: {
  readonly rotulo: string;
  readonly ativa: boolean;
  readonly aoAbrir: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      aria-current={ativa ? "page" : undefined}
      onClick={aoAbrir}
      className={juntarClasses(
        "flex min-h-alvo w-full items-center rounded-md border-l-4 px-3 text-left text-base transition-colors pointer-fine:min-h-9",
        ativa
          ? "border-acao bg-acao-suave font-semibold text-acao-forte"
          : "border-transparent text-tinta hover:bg-papel-fundo",
      )}
    >
      {rotulo}
    </button>
  );
}
