/**
 * Seções da retaguarda, na ordem do menu.
 *
 * Cada uma declara a permissão que a habilita. Mostrar uma opção que só
 * responde "sem permissão" ao ser clicada é pior do que escondê-la: o usuário
 * tenta, falha e abre chamado perguntando o que está quebrado.
 *
 * `undefined` significa "basta estar autenticado".
 */
const INICIO = {
  chave: "INICIO",
  rotulo: "Início",
  permissao: "relatorio:vendas",
} as const;

/**
 * O nome do grupo nunca repete o de uma seção dele: "Estoque" em cima de
 * "Estoque" faria a pessoa clicar no título e achar que travou.
 */
export const GRUPOS = [
  { titulo: undefined, secoes: [INICIO] },
  {
    titulo: "Vendas",
    secoes: [
      { chave: "CAIXAS", rotulo: "Caixas", permissao: "relatorio:vendas" },
      { chave: "CLIENTES", rotulo: "Clientes", permissao: "cliente:consultar" },
      // Separada do cadastro de propósito: aqui se bipa o código e o preço
      // aparece grande, para responder ao cliente que perguntou no balcão. A
      // lista de cadastro responde outra pergunta — "que produtos eu tenho".
      { chave: "CONSULTA", rotulo: "Consulta de preço", permissao: undefined },
    ],
  },
  {
    titulo: "Mercadoria",
    secoes: [
      { chave: "PRODUTOS", rotulo: "Produtos", permissao: undefined },
      { chave: "CATEGORIAS", rotulo: "Categorias", permissao: "categoria:gerenciar" },
      { chave: "ESTOQUE", rotulo: "Estoque", permissao: undefined },
      { chave: "CONTAGEM", rotulo: "Contagem", permissao: "estoque:inventario" },
      { chave: "COMPRAS", rotulo: "Compras", permissao: "estoque:entrada" },
      {
        chave: "FORNECEDORES",
        rotulo: "Fornecedores",
        permissao: "fornecedor:consultar",
      },
    ],
  },
  {
    titulo: "Dinheiro",
    secoes: [
      { chave: "FINANCEIRO", rotulo: "Financeiro", permissao: "financeiro:ver" },
      { chave: "RELATORIOS", rotulo: "Relatórios", permissao: "relatorio:vendas" },
    ],
  },
  {
    titulo: "Sistema",
    secoes: [
      // Sem permissão declarada: todo mundo consulta o cabeçalho da loja, que
      // sai impresso em cada cupom. Só o `PUT` exige `config:empresa`, no
      // servidor.
      { chave: "EMPRESA", rotulo: "Empresa", permissao: undefined },
      // Como a loja vende. Como a empresa, todos leem — só o gerente grava.
      { chave: "CONFIGURACAO", rotulo: "Configuração", permissao: undefined },
      { chave: "NOTA_FISCAL", rotulo: "Nota fiscal", permissao: "fiscal:configurar" },
      { chave: "USUARIOS", rotulo: "Usuários", permissao: "usuario:criar" },
      // As máquinas, e não os turnos: "Caixas" já é a abertura e o fechamento.
      { chave: "COMPUTADORES", rotulo: "Computadores", permissao: "usuario:criar" },
      { chave: "AUDITORIA", rotulo: "Auditoria", permissao: "auditoria:consultar" },
      { chave: "COPIAS", rotulo: "Cópias de segurança", permissao: "backup:executar" },
    ],
  },
] as const;

export type Secao = (typeof GRUPOS)[number]["secoes"][number]["chave"];
