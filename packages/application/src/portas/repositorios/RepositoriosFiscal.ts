import type {
  CEST,
  ConfiguracaoFiscal,
  Identificador,
  NCM,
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
