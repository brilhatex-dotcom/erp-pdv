import type { FiltroBusca } from "./FiltroBusca.js";
import type { BackupRepository } from "./RepositoriosBackup.js";
import type {
  AuditoriaRepository,
  ConfiguracaoLojaRepository,
  DevolucaoRepository,
  ImagemRepository,
  VendaImportadaRepository,
} from "./RepositoriosBalcao.js";
import type { ContagemRepository } from "./RepositoriosContagem.js";
import type {
  ClassificacaoEmLote,
  ConfiguracaoFiscalRepository,
  DocumentoFiscalRepository,
  PerfilTributarioRepository,
} from "./RepositoriosFiscal.js";
import type { TituloRepository } from "./RepositoriosFinanceiro.js";
import type {
  CategoriaRepository,
  EmpresaRepository,
  ClienteRepository,
  FornecedorRepository,
} from "./RepositoriosCadastros.js";
import type {
  EstacaoRepository,
  PapelRepository,
  SessaoAcessoRepository,
  UsuarioRepository,
} from "./RepositoriosAcesso.js";
import type {
  CodigoUnidade,
  DomainEvent,
  Identificador,
  MovimentoEstoque,
  NotaDeCompra,
  Produto,
  SaldoEstoque,
  SessaoCaixa,
  Venda,
} from "@erp/domain";

/**
 * Repositórios falam de **negócio**, não de banco.
 *
 * Não existe `Repository<T>` genérico aqui de propósito: um repositório
 * genérico vira CRUD e vaza a abstração do banco para dentro do caso de uso.
 * `porCodigoDeBarras` diz o que o PDV precisa; `findOne` não diz nada.
 */

export interface ProdutoRepository {
  porId(id: Identificador): Promise<Produto | undefined>;

  /**
   * Busca por qualquer código do produto: barras, SKU ou referência de
   * fabricante. É a consulta do caminho quente do PDV — meta de 100 ms com
   * 50 mil SKUs (RNF-02).
   */
  porCodigo(codigo: string): Promise<Produto | undefined>;

  /**
   * Busca **só** pelo SKU, em igualdade exata.
   *
   * Separado de `porCodigo` porque serve a outra pergunta: `porCodigo` responde
   * "que produto o operador bipou", e aceitar uma referência de fabricante ali
   * é justamente o que se quer. Já a conferência de unicidade do cadastro
   * precisa saber se **este SKU** já existe — usar `porCodigo` acusaria
   * conflito porque outro produto tem uma referência parecida.
   */
  porSku(sku: string): Promise<Produto | undefined>;

  /** Busca pelo código de barras principal, em igualdade exata. */
  porCodigoBarras(codigo: string): Promise<Produto | undefined>;

  /** Busca pelo código interno usado na balança. */
  porCodigoBalanca(codigo: string): Promise<Produto | undefined>;

  /**
   * Busca por texto para a lista da retaguarda.
   *
   * **Não** é o caminho quente: quem está no balcão bipa, e a bipada cai em
   * `porCodigo`. Aqui é quem está sentado na retaguarda procurando "coca" para
   * conferir um preço.
   */
  buscar(filtro: FiltroBusca): Promise<readonly Produto[]>;

  salvar(produto: Produto): Promise<void>;

  /**
   * Preenche os dados fiscais de muitos produtos de uma vez, e devolve quantos
   * mudaram.
   *
   * Uma loja liga a nota fiscal com milhares de produtos já cadastrados. Carregar
   * e regravar um a um manteria a transação aberta por minutos, com o caixa
   * esperando para vender.
   */
  classificar(classificacao: ClassificacaoEmLote): Promise<number>;
}

export interface VendaRepository {
  porId(id: Identificador): Promise<Venda | undefined>;
  salvar(venda: Venda): Promise<void>;
  /** Próximo número livre na série da estação. */
  proximoNumero(estacaoId: Identificador): Promise<number>;
  /**
   * Vendas ainda abertas — guardadas ou esquecidas — de uma sessão de caixa.
   *
   * É o que o fechamento confere antes de fechar: venda aberta num caixa
   * fechado não tem mais onde ser concluída, e o cliente que voltou para
   * buscá-la encontraria o carrinho perdido.
   */
  abertasNaSessao(sessaoCaixaId: Identificador): Promise<readonly Venda[]>;
}

export interface EstoqueRepository {
  /** Saldo projetado do produto. */
  saldo(produtoId: Identificador, unidade: CodigoUnidade): Promise<SaldoEstoque>;
  registrar(movimento: MovimentoEstoque): Promise<void>;
  /**
   * Grava de uma vez os ajustes de uma contagem — milhares, na loja inteira.
   *
   * Um a um, cada produto ficaria travado até o último ser gravado, e o caixa
   * esperaria segundos para vender. Só ajustes: os outros tipos podem mexer no
   * custo médio, que precisa ser calculado movimento a movimento.
   */
  registrarAjustes(movimentos: readonly MovimentoEstoque[]): Promise<void>;
}

export interface NotaDeCompraRepository {
  porId(id: Identificador): Promise<NotaDeCompra | undefined>;

  /**
   * Localiza a nota **lançada** com a identificação que o fornecedor deu a ela.
   *
   * É a consulta que impede a mesma nota de entrar duas vezes — o defeito mais
   * comum da entrada de mercadoria, e o que dobra o estoque sem ninguém notar.
   *
   * Ignora as canceladas: quem digitou a quantidade errada cancela e relança
   * com o mesmo número, e considerar a cancelada travaria a correção.
   */
  porChave(
    fornecedorId: Identificador,
    numero: string,
    serie: string | undefined,
  ): Promise<NotaDeCompra | undefined>;

  salvar(nota: NotaDeCompra): Promise<void>;
}

export interface CaixaRepository {
  porId(id: Identificador): Promise<SessaoCaixa | undefined>;
  /** Sessão aberta numa estação, se houver. Só pode existir uma. */
  abertaNaEstacao(estacaoId: Identificador): Promise<SessaoCaixa | undefined>;
  salvar(sessao: SessaoCaixa): Promise<void>;
}

/**
 * Fila de eventos a entregar.
 *
 * Gravada **na mesma transação** do dado que a originou (ADR-0006). É isso que
 * impede o pior defeito deste fluxo: a venda gravar e o evento se perder, ou o
 * contrário — nota fiscal emitida para venda que a transação reverteu.
 */
export interface OutboxRepository {
  enfileirar(eventos: readonly DomainEvent[]): Promise<void>;
  /** O que ainda não foi tratado, do mais antigo para o mais novo. */
  pendentes(limite: number): Promise<readonly EventoPendente[]>;
  entregar(eventos: readonly EventoPendente[], em: Date): Promise<void>;
}

/** Só o endereço do fato: quem trata lê o estado de agora no agregado. */
export interface EventoPendente {
  readonly id: string;
  readonly tipo: string;
  readonly agregadoId: Identificador;
}

/** Conjunto de repositórios participando da mesma transação. */
export interface Repositorios {
  readonly produtos: ProdutoRepository;
  readonly vendas: VendaRepository;
  readonly estoque: EstoqueRepository;
  readonly contagens: ContagemRepository;
  readonly caixas: CaixaRepository;
  readonly outbox: OutboxRepository;
  readonly usuarios: UsuarioRepository;
  readonly papeis: PapelRepository;
  readonly sessoes: SessaoAcessoRepository;
  readonly estacoes: EstacaoRepository;
  readonly empresa: EmpresaRepository;
  readonly categorias: CategoriaRepository;
  readonly clientes: ClienteRepository;
  readonly fornecedores: FornecedorRepository;
  readonly notasDeCompra: NotaDeCompraRepository;
  readonly titulos: TituloRepository;
  readonly configuracao: ConfiguracaoLojaRepository;
  readonly configuracaoFiscal: ConfiguracaoFiscalRepository;
  readonly documentosFiscais: DocumentoFiscalRepository;
  readonly perfisTributarios: PerfilTributarioRepository;
  readonly devolucoes: DevolucaoRepository;
  readonly auditoria: AuditoriaRepository;
  readonly imagens: ImagemRepository;
  readonly backup: BackupRepository;
  readonly vendasImportadas: VendaImportadaRepository;
}
