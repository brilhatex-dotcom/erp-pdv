/** Os papéis, com o nome que o lojista entende — não o código do sistema. */
export const PAPEIS = [
  { codigo: "OPERADOR_CAIXA", rotulo: "Operador de caixa", onde: "Só o PDV" },
  { codigo: "SUPERVISOR", rotulo: "Supervisor", onde: "PDV, com cancelamento e sangria" },
  {
    codigo: "ESTOQUISTA",
    rotulo: "Estoquista",
    onde: "Produtos, estoque e fornecedores",
  },
  { codigo: "FINANCEIRO", rotulo: "Financeiro", onde: "Contas e relatórios" },
  { codigo: "GERENTE", rotulo: "Gerente", onde: "Quase tudo" },
  { codigo: "CONTADOR", rotulo: "Contador", onde: "Somente leitura" },
  { codigo: "ADMIN", rotulo: "Administrador", onde: "Tudo, incluindo usuários" },
] as const;

export function nomeDoPapel(codigo: string): string {
  return PAPEIS.find((papel) => papel.codigo === codigo)?.rotulo ?? codigo;
}
