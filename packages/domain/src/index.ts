// ── Base ────────────────────────────────────────────────────────────────
export { AggregateRoot } from "./shared/AggregateRoot.js";
export type { DomainEvent } from "./shared/DomainEvent.js";
export {
  DomainError,
  ErroConflito,
  ErroNaoAutorizado,
  ErroNaoEncontrado,
  ErroRegraNegocio,
  ErroValidacao,
  type TipoErro,
} from "./shared/DomainError.js";
export { Entity } from "./shared/Entity.js";
export {
  BYTES_ALEATORIOS_UUID_V7,
  Identificador,
  montarUuidV7,
} from "./shared/Identificador.js";
export { combine, combineAll, err, Err, ok, Ok, type Result } from "./shared/Result.js";
export type { ValueObject } from "./shared/ValueObject.js";

// ── Objetos de valor ────────────────────────────────────────────────────
export { CNPJ } from "./valores/CNPJ.js";
export { CPF } from "./valores/CPF.js";
export { Dinheiro } from "./valores/Dinheiro.js";
export { Documento, type TipoDocumento } from "./valores/Documento.js";
export { Email } from "./valores/Email.js";
export { type DadosEndereco, Endereco } from "./valores/Endereco.js";
export { InscricaoEstadual } from "./valores/InscricaoEstadual.js";
export { CASAS_DECIMAIS, Quantidade } from "./valores/Quantidade.js";
export { Telefone } from "./valores/Telefone.js";
export {
  ehSiglaUF,
  obterUF,
  type SiglaUF,
  UFS,
  type UnidadeFederativa,
} from "./valores/UF.js";
export {
  type CodigoUnidade,
  ehCodigoUnidade,
  obterUnidade,
  UNIDADES,
  type UnidadeMedida,
} from "./valores/UnidadeMedida.js";

// ── Cadastros ───────────────────────────────────────────────────────────
export { Categoria, type DadosCategoria } from "./cadastros/Categoria.js";
export { Cliente, type DadosCliente, type TipoPessoa } from "./cadastros/Cliente.js";
export {
  type DadosEmpresa,
  ehRegimeTributario,
  Empresa,
  REGIMES_TRIBUTARIOS,
  type RegimeTributario,
} from "./cadastros/Empresa.js";
export { type DadosFornecedor, Fornecedor } from "./cadastros/Fornecedor.js";

// ── Financeiro ──────────────────────────────────────────────────────────
export {
  type Baixa,
  type DadosTitulo,
  ehOrigemTitulo,
  ehTipoTitulo,
  ORIGENS_TITULO,
  type OrigemTitulo,
  type SituacaoTitulo,
  SITUACOES_TITULO,
  type TipoTitulo,
  TIPOS_TITULO,
  Titulo,
} from "./financeiro/Titulo.js";
export {
  DIAS_ENTRE_PARCELAS_PADRAO,
  DIAS_PRIMEIRO_VENCIMENTO_PADRAO,
  montarPlanoDeParcelas,
  type Parcela,
  type PedidoDeParcelamento,
} from "./financeiro/planoDeParcelas.js";

// ── Catálogo ────────────────────────────────────────────────────────────
export {
  type ConteudoBalanca,
  ehCodigoDeBalanca,
  gerarEtiquetaBalanca,
  interpretarCodigoBalanca,
  LAYOUT_BALANCA_PADRAO,
  type LayoutBalanca,
  type LeituraBalanca,
  validarLayoutBalanca,
} from "./catalogo/CodigoBalanca.js";
export {
  calcularDigitoVerificador,
  CodigoBarras,
  type PadraoCodigo,
  temDigitoVerificadorValido,
} from "./catalogo/CodigoBarras.js";
export { Embalagem } from "./catalogo/Embalagem.js";
export {
  custoAlterado,
  type CustoAlterado,
  type EventoCatalogo,
  precoAlterado,
  type PrecoAlterado,
  type ProdutoAtivado,
  type ProdutoDesativado,
} from "./catalogo/eventos.js";
export { type DadosProduto, Produto, type TipoProduto } from "./catalogo/Produto.js";
export { ReferenciaProduto, type TipoReferencia } from "./catalogo/ReferenciaProduto.js";

// ── Compras ─────────────────────────────────────────────────────────────
export { type DadosItemDaNota, ItemDaNota } from "./compras/ItemDaNota.js";
export {
  type DadosNotaDeCompra,
  NotaDeCompra,
  type StatusNota,
} from "./compras/NotaDeCompra.js";

// ── Estoque ─────────────────────────────────────────────────────────────
export {
  type DadosMovimento,
  MovimentoEstoque,
  type OrigemMovimento,
} from "./estoque/MovimentoEstoque.js";
export { type EstoqueMovimentado, estoqueMovimentado } from "./estoque/eventos.js";
export { SaldoEstoque } from "./estoque/SaldoEstoque.js";
export {
  afetaCustoMedio,
  efeitoDoTipo,
  ehEntrada,
  ehSaida,
  type TipoMovimento,
} from "./estoque/TipoMovimento.js";
export {
  type CategoriaContada,
  ContagemDeEstoque,
  type DadosContagem,
  type Encerramento,
  type SituacaoDaContagem,
} from "./estoque/contagem/ContagemDeEstoque.js";
export {
  type ContagemDoProduto,
  contagemPorProduto,
  type DadosLancamento,
  LancamentoDeContagem,
  type TipoDeLancamento,
} from "./estoque/contagem/LancamentoDeContagem.js";
export {
  conferirProduto,
  custoParaValorar,
  type DiferencaValorada,
  inicioDaConferencia,
  type ItemConfirmado,
  maioresPerdasPrimeiro,
  type MotivoParaRecontar,
  type MovimentoConferido,
  type ResultadoDoProduto,
  type ResumoDasDiferencas,
  resumirDiferencas,
  valorDaDiferenca,
} from "./estoque/contagem/conferencia.js";

// ── Vendas ──────────────────────────────────────────────────────────────
export {
  type CodigoFormaPagamento,
  CODIGOS_FORMA_PAGAMENTO,
  ehCodigoFormaPagamento,
  type FormaPagamento,
  FORMAS_PAGAMENTO,
  obterFormaPagamento,
} from "./vendas/FormaPagamento.js";
export {
  CONFIRMACOES_PAGAMENTO,
  type ConfirmacaoPagamento,
  ehConfirmacaoPagamento,
  type OpcoesPagamento,
  Pagamento,
  pareceNumeroDeCartao,
} from "./vendas/Pagamento.js";
export {
  type DevolucaoRegistrada,
  type EventoVenda,
  type ItemDevolvidoNoEvento,
  type ItemVendido,
  type VendaCancelada,
  type VendaFinalizada,
} from "./vendas/eventos.js";
export {
  type CancelamentoVenda,
  type DadosReconstituicaoVenda,
  type DadosVenda,
  type LeituraRegistrada,
  type StatusVenda,
  type SuspensaoVenda,
  Venda,
} from "./vendas/Venda.js";
export {
  type DadosDevolucao,
  type DadosReconstituicaoDevolucao,
  type DestinoDevolucao,
  Devolucao,
  ehDestinoDevolucao,
  ehFormaReembolso,
  FORMAS_REEMBOLSO,
  type FormaReembolso,
  type ItemDevolvido,
  type JaDevolvido,
  type PedidoDeItemDevolvido,
} from "./vendas/Devolucao.js";
export { type DadosItemVenda, VendaItem } from "./vendas/VendaItem.js";

// ── Caixa ───────────────────────────────────────────────────────────────
export {
  codigoDeLigacaoInvalido,
  type DadosEstacaoDeCaixa,
  EstacaoDeCaixa,
  MINUTOS_DO_CODIGO_DE_LIGACAO,
  type SituacaoDaEstacao,
} from "./caixa/EstacaoDeCaixa.js";
export {
  type DadosMovimentoCaixa,
  MovimentoCaixa,
  type TipoMovimentoCaixa,
} from "./caixa/MovimentoCaixa.js";
export {
  type ConferenciaCaixa,
  type ConferenciaForma,
  type DadosReconstituicaoCaixa,
  type DadosSessaoCaixa,
  type ErroCaixa,
  type PagamentoResumido,
  type ResumoVenda,
  SessaoCaixa,
  type StatusCaixa,
  type TotalDeOcorrencias,
} from "./caixa/SessaoCaixa.js";

// ── Configuração da loja ────────────────────────────────────────────────
export {
  type AlteracaoConfiguracaoLoja,
  ConfiguracaoLoja,
  type DadosConfiguracaoLoja,
  ehImpressaoComprovante,
  ehLarguraCupom,
  ehRecurso,
  ehRegraVendaSemEstoque,
  ehSegmento,
  type ImpressaoComprovante,
  type LarguraCupom,
  RECURSOS,
  type Recurso,
  recursosDoSegmento,
  REGRAS_VENDA_SEM_ESTOQUE,
  type RegraVendaSemEstoque,
  SEGMENTOS,
  type Segmento,
} from "./configuracao/ConfiguracaoLoja.js";

// ── Fiscal ──────────────────────────────────────────────────────────────
export {
  CEST,
  ehOrigemMercadoria,
  NCM,
  ORIGEM_PADRAO,
  type OrigemMercadoria,
  ORIGENS_MERCADORIA,
} from "./fiscal/codigos.js";
export {
  ConfiguracaoFiscal,
  impedimentoParaEmitir,
} from "./fiscal/ConfiguracaoFiscal.js";
export {
  type DadosFiscaisDoProduto,
  type PendenciaFiscal,
  pendenciasFiscais,
} from "./fiscal/DadosFiscaisDoProduto.js";
export {
  type DadosDocumentoFiscal,
  DocumentoFiscal,
  type EventoConfirmado,
  type FatoFiscal,
  type NumeracaoFiscal,
  type PassoFiscal,
  type RetornoDaNota,
  type SituacaoDocumentoFiscal,
} from "./fiscal/DocumentoFiscal.js";
export { type CategoriaErroFiscal, ErroFiscal } from "./fiscal/ErroFiscal.js";
export {
  type DadosParaANota,
  faltasParaANota,
  type FaltaNoProduto,
  type ItemDaNotaFiscal,
  montarNota,
  type NotaDeConsumidor,
  type PagamentoDaNotaFiscal,
} from "./fiscal/NotaDeConsumidor.js";
export {
  type ContextoFiscal,
  type DadosPerfilTributario,
  PerfilTributario,
} from "./fiscal/PerfilTributario.js";
export {
  classificacaoObrigatoriaDesde,
  type CombinacoesAceitas,
  combinacoesAceitas,
  type ModeloDePerfil,
  modelosDePerfil,
  NATUREZAS_DE_VENDA,
  type NaturezaDeVenda,
  regimeAtendido,
  type RegimeAtendido,
  SITUACOES_ICMS,
  type SituacaoIcms,
} from "./fiscal/tabelaNfce.js";

// ── Identidade ──────────────────────────────────────────────────────────
export { CredencialHash } from "./identidade/CredencialHash.js";
export {
  type CredencialBloqueada,
  credencialBloqueada,
  type EventoIdentidade,
  type FamiliaDeSessaoRevogada,
  familiaDeSessaoRevogada,
  type OperacaoAutorizadaPorSupervisor,
  operacaoAutorizadaPorSupervisor,
  type TentativaRecusada,
  tentativaRecusada,
} from "./identidade/eventos.js";
export { Matricula } from "./identidade/Matricula.js";
export {
  BASE_PERCENTUAL,
  type DadosPapel,
  type LimitesPapel,
  Papel,
} from "./identidade/Papel.js";
export {
  type CodigoPapelPadrao,
  MODELOS_PAPEL_PADRAO,
  papelPadrao,
} from "./identidade/papeisPadrao.js";
export { ehPermissao, type Permissao, PERMISSOES } from "./identidade/Permissao.js";
export { Pin, TAMANHO_PIN } from "./identidade/Pin.js";
export {
  type AcaoSolicitada,
  avaliar,
  type Decisao,
  podeAutorizar,
} from "./identidade/PoliticaAutorizacao.js";
export { Senha, TAMANHO_MINIMO_SENHA } from "./identidade/Senha.js";
export {
  type ContextoSessao,
  type DadosReconstituicaoSessao,
  type DadosSessaoAcesso,
  SessaoAcesso,
} from "./identidade/SessaoAcesso.js";
export {
  type DadosReconstituicaoUsuario,
  type DadosUsuario,
  type ErroUsuario,
  MINUTOS_BLOQUEIO_MAXIMO,
  MINUTOS_PRIMEIRO_BLOQUEIO,
  TENTATIVAS_ATE_BLOQUEIO,
  Usuario,
} from "./identidade/Usuario.js";
