// ── Cliente ─────────────────────────────────────────────────────────────
export { criarPrismaClient, type OpcoesPrisma } from "./cliente.js";
export { PrismaClient } from "./gerado/index.js";

// ── Credenciais ─────────────────────────────────────────────────────────
export { ALGORITMO_ARGON2ID, HasherArgon2 } from "./HasherArgon2.js";

// ── Unidade de trabalho ─────────────────────────────────────────────────
export { BANCO_INDISPONIVEL, bancoIndisponivel } from "./bancoIndisponivel.js";
export {
  montarRepositorios,
  type OpcoesUnitOfWork,
  UnitOfWorkPrisma,
} from "./UnitOfWorkPrisma.js";

// ── Cópias de segurança ─────────────────────────────────────────────────
export {
  FerramentaPostgres,
  type OpcoesFerramentaPostgres,
} from "./backup/FerramentaPostgres.js";
export { PastaDeCopiasNoDisco } from "./backup/PastaDeCopiasNoDisco.js";

// ── Repositórios ────────────────────────────────────────────────────────
export {
  PapelRepositorioPrisma,
  SessaoAcessoRepositorioPrisma,
  UsuarioRepositorioPrisma,
} from "./repositorios/AcessoRepositorioPrisma.js";
export { BackupRepositorioPrisma } from "./repositorios/BackupRepositorioPrisma.js";
export { CaixaRepositorioPrisma } from "./repositorios/CaixaRepositorioPrisma.js";
export { CompraRepositorioPrisma } from "./repositorios/CompraRepositorioPrisma.js";
export {
  CategoriaRepositorioPrisma,
  ClienteRepositorioPrisma,
  FornecedorRepositorioPrisma,
} from "./repositorios/CadastroRepositorioPrisma.js";
export { ContagemRepositorioPrisma } from "./repositorios/ContagemRepositorioPrisma.js";
export { EmpresaRepositorioPrisma } from "./repositorios/EmpresaRepositorioPrisma.js";
export { TituloRepositorioPrisma } from "./repositorios/TituloRepositorioPrisma.js";
export { EstoqueRepositorioPrisma } from "./repositorios/EstoqueRepositorioPrisma.js";
export { OutboxRepositorioPrisma } from "./repositorios/OutboxRepositorioPrisma.js";
export { ProdutoRepositorioPrisma } from "./repositorios/ProdutoRepositorioPrisma.js";
export { VendaRepositorioPrisma } from "./repositorios/VendaRepositorioPrisma.js";

// ── Consultas de leitura ────────────────────────────────────────────────
export {
  catalogoParaReplica,
  type CatalogoParaReplica,
  type ProdutoParaReplica,
} from "./consultas/catalogoParaReplica.js";
export {
  type FiltroNotas,
  type NotaNaLista,
  notasDeCompra,
} from "./consultas/compras.js";
export {
  type ContagemNaLista,
  contagensDeEstoque,
  type ItemDoResultado,
  nomesDaContagem,
  type NomesDaContagem,
  type ProdutoNaoContado,
  type ProdutoParaContar,
  produtosNaoContados,
  produtosParaContar,
  type ProdutosParaContar,
  resultadoDaContagem,
} from "./consultas/contagem.js";
export {
  extratoDeEstoque,
  type FiltroSaldos,
  type MovimentoDoExtrato,
  type SaldoDeProduto,
  saldosDeEstoque,
  type SituacaoDeSaldo,
} from "./consultas/estoque.js";
export {
  type FiltroPendenciaFiscal,
  produtosPorPerfil,
  type ProdutoSemDadosFiscais,
  produtosSemDadosFiscais,
  type ProdutosSemDadosFiscais,
} from "./consultas/fiscal.js";
export {
  notaDaVenda,
  type NotaFiscalNaLista,
  notasDaEstacao,
} from "./consultas/notasFiscais.js";
export {
  type CaixaAberto,
  caixasAbertos,
  estoquePedindoAtencao,
  painelDeVendas,
  type PainelDeVendas,
  type PeriodosDoPainel,
  type VendidoNoPeriodo,
} from "./consultas/painel.js";
export { type ContasDoDia, contasDoDia } from "./consultas/titulosEmAberto.js";
export {
  relatorioDeMargem,
  type RelatorioDeMargem,
} from "./consultas/relatorioDeMargem.js";
export {
  type FiltroRelatorio,
  relatorioDeVendas,
  type RelatorioDeVendas,
} from "./consultas/relatorioDeVendas.js";
export {
  type FiltroSessoes,
  type SessaoDeCaixa,
  sessoesDeCaixa,
} from "./consultas/sessoesDeCaixa.js";
export {
  type FiltroAuditoria,
  type FiltroVendasRecentes,
  type FiltroProdutosDoBalcao,
  imagemParaServir,
  maisVendidos,
  type ProdutoDoBalcao,
  type ProdutoMaisVendido,
  produtosDoBalcao,
  type RegistroNaLista,
  registrosDeAuditoria,
  type VendaComNomes,
  vendasRecentes,
} from "./consultas/balcao.js";

// ── Treinamento (ADR-0026) ──────────────────────────────────────────────
export { BancoDeTreinamentoPrisma } from "./treinamento/BancoDeTreinamentoPrisma.js";
