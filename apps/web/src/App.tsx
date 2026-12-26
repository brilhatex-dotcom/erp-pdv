import { Carregando } from "@erp/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { useSessao } from "@erp/cliente-api";
import { BarreiraDeErro } from "./BarreiraDeErro.js";
import { MenuLateral } from "./componentes/MenuLateral.js";
import type { Destino } from "./destino.js";
import type { Secao } from "./secoes.js";
import { Auditoria } from "./telas/Auditoria.js";
import { Caixas } from "./telas/Caixas.js";
import { Categorias } from "./telas/Categorias.js";
import { Clientes } from "./telas/Clientes.js";
import { ContagemDeEstoque } from "./telas/ContagemDeEstoque.js";
import { Compras } from "./telas/Compras.js";
import { Configuracao } from "./telas/Configuracao.js";
import { Computadores } from "./telas/Computadores.js";
import { CopiasDeSeguranca } from "./telas/CopiasDeSeguranca.js";
import { Empresa } from "./telas/Empresa.js";
import { Financeiro } from "./telas/Financeiro.js";
import { ConsultarProduto } from "./telas/ConsultarProduto.js";
import { EscolherSenha } from "./telas/EscolherSenha.js";
import { Estoque } from "./telas/Estoque.js";
import { Fornecedores } from "./telas/Fornecedores.js";
import { Inicio } from "./telas/Inicio.js";
import { Login } from "./telas/Login.js";
import { NotaFiscal } from "./telas/NotaFiscal.js";
import { PrimeiroAcesso } from "./telas/PrimeiroAcesso.js";
import { Produtos } from "./telas/Produtos.js";
import { Relatorios } from "./telas/Relatorios.js";
import { Usuarios } from "./telas/Usuarios.js";

/**
 * Raiz da retaguarda.
 *
 * Enquanto restaura a sessão pelo cookie, mostra "carregando" — e **não** a
 * tela de login. Piscar o login para quem já está autenticado é o defeito
 * clássico de SPA com token em memória: assusta o usuário e o faz digitar a
 * senha sem precisar.
 */
export function App(): ReactNode {
  const { cliente, usuario, restaurando } = useSessao();

  // `undefined` enquanto a pergunta não foi respondida: mostrar o login antes
  // de saber faria a instalação nova piscar uma tela que ninguém consegue usar.
  const [precisaConfiguracao, setPrecisaConfiguracao] = useState<boolean | undefined>(
    undefined,
  );
  const jaPerguntou = useRef(false);

  useEffect(() => {
    if (jaPerguntou.current) return;
    jaPerguntou.current = true;

    void cliente
      // `unknown`, e não `boolean`: o tipo é uma promessa sobre a resposta, e a
      // resposta vem da rede. Declará-la `boolean` faria o compilador garantir
      // algo que ele não pode verificar.
      .requisitar<{ precisaConfiguracao?: unknown }>("/api/instalacao/situacao")
      .then((situacao) => {
        // Resposta sem o campo, ou com ele em outro formato, deixaria o estado
        // indefinido e a tela presa em "carregando" para sempre. Na dúvida,
        // segue para o login — que sabe se recuperar.
        setPrecisaConfiguracao(situacao.precisaConfiguracao === true);
      })
      .catch(() => {
        // Servidor fora do ar na primeira carga. Segue para o login, que tem
        // tratamento de erro próprio — travar aqui deixaria a tela em branco.
        setPrecisaConfiguracao(false);
      });
  });

  if (restaurando || precisaConfiguracao === undefined) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <Carregando oQue="sua sessão" />
      </main>
    );
  }

  if (usuario === undefined && precisaConfiguracao) {
    return (
      <PrimeiroAcesso
        aoConcluir={() => {
          setPrecisaConfiguracao(false);
        }}
      />
    );
  }

  if (usuario === undefined) return <Login />;

  if (usuario.precisaTrocarCredencial) return <EscolherSenha />;

  return <Retaguarda />;
}

function Retaguarda(): ReactNode {
  const { pode } = useSessao();
  const conteudo = useRef<HTMLElement>(null);
  // O Início mostra o faturamento: quem não pode vê-lo abre em Produtos, como
  // sempre abriu, e não numa tela que só diz "sem permissão".
  const [aberta, setAberta] = useState<{ secao: Secao; destino?: Destino }>(() => ({
    secao: pode("relatorio:vendas") ? "INICIO" : "PRODUTOS",
  }));
  const { secao, destino } = aberta;

  // O botão do aviso some junto com o Início, e o foco cairia no nada: quem usa
  // teclado recomeçaria do topo da página. A tela que já tem campo em foco fica
  // como está.
  useEffect(() => {
    if (destino !== undefined && document.activeElement === document.body) {
      conteudo.current?.focus();
    }
  }, [destino]);

  function abrir(proxima: { secao: Secao; destino?: Destino }): void {
    setAberta(proxima);
    // O menu fica parado enquanto a página rola: sem isto, quem desceu até o
    // fim de uma lista abriria a tela seguinte pelo meio.
    document.documentElement.scrollTop = 0;
  }

  return (
    <div className="min-h-screen lg:flex">
      <MenuLateral
        secao={secao}
        aoAbrir={(escolhida) => {
          abrir({ secao: escolhida });
        }}
      />

      <main
        ref={conteudo}
        id="conteudo"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl min-w-0 px-4 py-6 focus-visible:outline-none lg:px-6"
      >
        {/*
          A barreira envolve só o conteúdo, e não a página: se uma tela quebra,
          o cabeçalho e a navegação continuam de pé e o usuário troca de seção
          em vez de ficar preso. `key` a reinicia ao mudar de aba — sem isso,
          uma tela que quebrou deixaria a barreira aberta sobre a seguinte.
        */}
        <BarreiraDeErro key={secao}>
          <Conteudo
            secao={secao}
            destino={destino}
            aoIr={(proximo) => {
              abrir({ secao: proximo.secao, destino: proximo });
            }}
          />
        </BarreiraDeErro>
      </main>
    </div>
  );
}

function Conteudo({
  secao,
  destino,
  aoIr,
}: {
  readonly secao: Secao;
  readonly destino: Destino | undefined;
  readonly aoIr: (destino: Destino) => void;
}): ReactNode {
  switch (secao) {
    case "INICIO":
      return <Inicio aoIr={aoIr} />;
    case "CLIENTES":
      return <Clientes />;
    case "FORNECEDORES":
      return <Fornecedores />;
    case "CATEGORIAS":
      return <Categorias />;
    case "USUARIOS":
      return <Usuarios />;
    case "CAIXAS":
      return <Caixas desde={destino?.secao === secao ? destino.desde : undefined} />;
    case "RELATORIOS":
      return <Relatorios />;
    case "FINANCEIRO":
      return <Financeiro abrirEm={destino?.secao === secao ? destino : undefined} />;
    case "EMPRESA":
      return <Empresa />;
    case "NOTA_FISCAL":
      return <NotaFiscal />;
    case "CONSULTA":
      return <ConsultarProduto />;
    case "ESTOQUE":
      return (
        <Estoque
          situacaoInicial={destino?.secao === secao ? destino.situacao : undefined}
        />
      );
    case "CONTAGEM":
      return <ContagemDeEstoque />;
    case "COMPRAS":
      return <Compras />;
    case "CONFIGURACAO":
      return <Configuracao />;
    case "AUDITORIA":
      return <Auditoria />;
    case "COMPUTADORES":
      return <Computadores />;
    case "COPIAS":
      return <CopiasDeSeguranca />;
    default:
      return <Produtos />;
  }
}
