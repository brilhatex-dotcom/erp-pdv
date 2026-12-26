import { Botao, Carregando } from "@erp/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { useSessao } from "@erp/cliente-api";
import { BarreiraDeErro } from "./BarreiraDeErro.js";
import type { Destino } from "./destino.js";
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

/**
 * Telas da retaguarda.
 *
 * Cada seção declara a permissão que a habilita. Mostrar uma aba que só
 * responde "sem permissão" ao ser clicada é pior do que escondê-la: o usuário
 * tenta, falha e abre chamado perguntando o que está quebrado.
 *
 * `undefined` significa "basta estar autenticado".
 */
const SECOES = [
  { chave: "INICIO", rotulo: "Início", permissao: "relatorio:vendas" },
  { chave: "PRODUTOS", rotulo: "Produtos", permissao: undefined },
  // Separada do cadastro de propósito: aqui se bipa o código e o preço aparece
  // grande, para responder ao cliente que perguntou no balcão. A lista de
  // cadastro responde outra pergunta — "que produtos eu tenho".
  { chave: "CONSULTA", rotulo: "Consulta de preço", permissao: undefined },
  { chave: "ESTOQUE", rotulo: "Estoque", permissao: undefined },
  { chave: "CONTAGEM", rotulo: "Contagem", permissao: "estoque:inventario" },
  { chave: "COMPRAS", rotulo: "Compras", permissao: "estoque:entrada" },
  { chave: "CLIENTES", rotulo: "Clientes", permissao: "cliente:consultar" },
  { chave: "FORNECEDORES", rotulo: "Fornecedores", permissao: "fornecedor:consultar" },
  { chave: "CATEGORIAS", rotulo: "Categorias", permissao: "categoria:gerenciar" },
  { chave: "USUARIOS", rotulo: "Usuários", permissao: "usuario:criar" },
  { chave: "CAIXAS", rotulo: "Caixas", permissao: "relatorio:vendas" },
  // As máquinas, e não os turnos: "Caixas" já é a abertura e o fechamento.
  { chave: "COMPUTADORES", rotulo: "Computadores", permissao: "usuario:criar" },
  { chave: "RELATORIOS", rotulo: "Relatórios", permissao: "relatorio:vendas" },
  { chave: "FINANCEIRO", rotulo: "Financeiro", permissao: "financeiro:ver" },
  // Sem permissão declarada: todo mundo consulta o cabeçalho da loja, que sai
  // impresso em cada cupom. Só o `PUT` exige `config:empresa`, no servidor.
  { chave: "EMPRESA", rotulo: "Empresa", permissao: undefined },
  { chave: "NOTA_FISCAL", rotulo: "Nota fiscal", permissao: "fiscal:configurar" },
  // Como a loja vende. Como a empresa, todos leem — só o gerente grava.
  { chave: "CONFIGURACAO", rotulo: "Configuração", permissao: undefined },
  { chave: "AUDITORIA", rotulo: "Auditoria", permissao: "auditoria:consultar" },
  { chave: "COPIAS", rotulo: "Cópias de segurança", permissao: "backup:executar" },
] as const;

type Secao = (typeof SECOES)[number]["chave"];

function Retaguarda(): ReactNode {
  const { usuario, sair, pode } = useSessao();
  const conteudo = useRef<HTMLElement>(null);
  // O Início mostra o faturamento: quem não pode vê-lo abre em Produtos, como
  // sempre abriu, e não numa tela que só diz "sem permissão".
  const [aberta, setAberta] = useState<{ secao: Secao; destino?: Destino }>(() => ({
    secao: pode("relatorio:vendas") ? "INICIO" : "PRODUTOS",
  }));
  const { secao, destino } = aberta;
  const [menuAberto, setMenuAberto] = useState(false);

  // O botão do aviso some junto com o Início, e o foco cairia no nada: quem usa
  // teclado recomeçaria do topo da página. A tela que já tem campo em foco fica
  // como está.
  useEffect(() => {
    if (destino !== undefined && document.activeElement === document.body) {
      conteudo.current?.focus();
    }
  }, [destino]);

  const visiveis = SECOES.filter(
    (atual) => atual.permissao === undefined || pode(atual.permissao),
  );

  const soNoMenu = menuAberto ? "flex" : "hidden sm:flex";

  return (
    <div className="min-h-screen">
      <header className="border-b border-borda bg-papel">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          {/*
            No celular, as seções ocupavam metade da tela antes do
            conteúdo — e é com o celular na mão que se conta o estoque.
          */}
          <Botao
            tom="secundario"
            className="sm:hidden"
            aria-expanded={menuAberto}
            onClick={() => {
              setMenuAberto(!menuAberto);
            }}
          >
            Menu
          </Botao>
          <nav
            className={`${soNoMenu} flex-wrap items-center gap-2`}
            aria-label="Seções da retaguarda"
          >
            {visiveis.map((atual) => (
              <Botao
                key={atual.chave}
                tom={secao === atual.chave ? "primario" : "secundario"}
                aria-current={secao === atual.chave ? "page" : undefined}
                onClick={() => {
                  setAberta({ secao: atual.chave });
                  setMenuAberto(false);
                }}
              >
                {atual.rotulo}
              </Botao>
            ))}
          </nav>

          <div className={`${soNoMenu} items-center gap-3 text-sm text-tinta-suave`}>
            <span>
              {usuario?.nome} · {usuario?.papel}
            </span>
            <Botao tom="secundario" onClick={() => void sair()}>
              Sair
            </Botao>
          </div>
        </div>
      </header>

      <main
        ref={conteudo}
        tabIndex={-1}
        className="mx-auto max-w-5xl px-4 py-6 focus-visible:outline-none"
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
              setAberta({ secao: proximo.secao, destino: proximo });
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
