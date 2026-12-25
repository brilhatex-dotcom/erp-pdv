export {
  AgenteIndisponivel,
  type AvisoDeImpressao,
  ClienteAgente,
  type OpcoesClienteAgente,
} from "./cliente.js";
export {
  conteudoDaConfiguracao,
  type ConfiguracaoGravada,
  type DadosDaConfiguracao,
  lerObjeto,
} from "./configuracao.js";
export type {
  AlvoDoTeste,
  EscolhaDeImpressora,
  ImpressoraInstalada,
  ImpressoraNoAgente,
  LigacaoDaImpressora,
} from "./impressora.js";
export {
  CABECALHO_SEGREDO,
  CAMINHO_DA_ESTACAO,
  ENDERECO_AGENTE,
  type EstacaoLigada,
  PORTA_AGENTE,
  ROTAS,
} from "./rotas.js";
export type {
  EstadoConexaoNoAgente,
  ItemNoAgente,
  ResultadoFinalizacaoNoAgente,
  ResultadoItemNoAgente,
  ResultadoPagamentoNoAgente,
  ResumoSincronizacaoNoAgente,
  VendaNoAgente,
  VendaParaAssumir,
} from "./tipos.js";
