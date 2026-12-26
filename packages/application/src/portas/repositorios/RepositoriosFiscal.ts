import type {
  CEST,
  ConfiguracaoFiscal,
  DocumentoFiscal,
  Identificador,
  NCM,
  NumeracaoFiscal,
  PerfilTributario,
} from "@erp/domain";

/** Uma linha só, como a empresa (ADR-0024). */
export interface ConfiguracaoFiscalRepository {
  atual(): Promise<ConfiguracaoFiscal | undefined>;
  salvar(configuracao: ConfiguracaoFiscal): Promise<void>;
}

export interface PerfilTributarioRepository {
  porId(id: Identificador): Promise<PerfilTributario | undefined>;
  /** Pelo nome **normalizado**, como nas categorias. */
  porNome(nomeBusca: string): Promise<PerfilTributario | undefined>;
  listar(): Promise<readonly PerfilTributario[]>;
  salvar(perfil: PerfilTributario): Promise<void>;
}

export interface ClassificacaoEmLote {
  readonly produtoIds: readonly Identificador[];
  readonly perfilTributarioId?: Identificador | undefined;
  readonly ncm?: NCM | undefined;
  readonly cest?: CEST | undefined;
}

export interface DocumentoFiscalRepository {
  porId(id: Identificador): Promise<DocumentoFiscal | undefined>;
  porVenda(vendaId: Identificador): Promise<DocumentoFiscal | undefined>;
  /** Grava o documento e acrescenta os fatos novos à história dele. */
  salvar(documento: DocumentoFiscal): Promise<void>;
  /**
   * O próximo número da série desta estação — criando a série no primeiro uso.
   *
   * Uma série por estação: dois caixas nunca disputam o mesmo número.
   */
  reservarNumero(estacaoId: Identificador): Promise<NumeracaoFiscal>;
  /** Documentos com algo a pedir ao provedor até este instante. */
  aProcessar(ate: Date, limite: number): Promise<readonly Identificador[]>;
  /** Quando vence a próxima tentativa. Ausente: não há nada à espera. */
  proximaTentativa(): Promise<Date | undefined>;
}
