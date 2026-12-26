import {
  type Categoria,
  type Cliente,
  type CodigoUnidade,
  type ConfiguracaoFiscal,
  type ConfiguracaoLoja,
  type ContagemDeEstoque,
  CredencialHash,
  custoParaValorar,
  type Devolucao,
  type Documento,
  type DocumentoFiscal,
  type DomainError,
  type DomainEvent,
  type Empresa,
  err,
  type EstacaoDeCaixa,
  type FatoFiscal,
  type Fornecedor,
  type Identificador,
  type ItemConfirmado,
  type LancamentoDeContagem,
  type Matricula,
  montarUuidV7,
  type MovimentoEstoque,
  type NotaDeCompra,
  type NumeracaoFiscal,
  type Papel,
  type PerfilTributario,
  type Produto,
  type Result,
  SaldoEstoque,
  type SessaoAcesso,
  type SessaoCaixa,
  type Usuario,
  type Venda,
  type TipoTitulo,
  type Titulo,
} from "@erp/domain";
import { normalizarParaBusca } from "@erp/utils";

import { ErroInfraestrutura } from "../erros/ErroInfraestrutura.js";
import type { GeradorId } from "../portas/infraestrutura/GeradorId.js";
import type { Hasher } from "../portas/infraestrutura/Hasher.js";
import type { Relogio } from "../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../portas/infraestrutura/UnitOfWork.js";
import type {
  CaixaRepository,
  EstoqueRepository,
  EventoPendente,
  NotaDeCompraRepository,
  OutboxRepository,
  ProdutoRepository,
  Repositorios,
  VendaRepository,
} from "../portas/repositorios/Repositorios.js";
import type {
  CategoriaRepository,
  ClienteRepository,
  EmpresaRepository,
  FiltroBusca,
  FornecedorRepository,
} from "../portas/repositorios/RepositoriosCadastros.js";
import type {
  AlvoDaPosicao,
  ContagemRepository,
  PosicaoDeEstoque,
} from "../portas/repositorios/RepositoriosContagem.js";
import type {
  EstacaoRepository,
  PapelRepository,
  SessaoAcessoRepository,
  UsuarioRepository,
} from "../portas/repositorios/RepositoriosAcesso.js";
import type {
  ClassificacaoEmLote,
  ConfiguracaoFiscalRepository,
  DocumentoFiscalRepository,
  PerfilTributarioRepository,
} from "../portas/repositorios/RepositoriosFiscal.js";
import type {
  FiltroTitulos,
  TituloRepository,
} from "../portas/repositorios/RepositoriosFinanceiro.js";
import type {
  AuditoriaRepository,
  ConfiguracaoLojaRepository,
  DevolucaoRepository,
  ImagemParaGravar,
  ImagemRepository,
  VendaImportadaRepository,
} from "../portas/repositorios/RepositoriosBalcao.js";
import type {
  BackupRepository,
  ConfiguracaoDeBackup,
  ExecucaoDeBackup,
  OperacaoDeBackup,
} from "../portas/repositorios/RepositoriosBackup.js";
import type { RegistroAuditoria } from "../auditoria/RegistroAuditoria.js";

/**
 * Dublês em memória das portas.
 *
 * Não são "só para teste": é a prova prática de que a arquitetura hexagonal
 * funciona. Todo o fluxo de venda roda sem banco, sem rede e sem impressora —
 * e é por isso que a suíte inteira leva menos de um segundo.
 *
 * O adapter de produção implementa exatamente as mesmas interfaces.
 */

/** Relógio parado, para testes determinísticos. */
export class RelogioFixo implements Relogio {
  constructor(private instante: Date) {}

  agora(): Date {
    return this.instante;
  }

  avancar(milissegundos: number): void {
    this.instante = new Date(this.instante.getTime() + milissegundos);
  }
}

/** Gerador previsível: mesma sequência a cada execução. */
export class GeradorIdSequencial implements GeradorId {
  #contador = 0;

  proximo(): Identificador {
    this.#contador += 1;
    const aleatorios = new Uint8Array(10).fill(this.#contador % 256);
    return montarUuidV7(1_700_000_000_000 + this.#contador, aleatorios).unwrap();
  }
}

export class ProdutoRepositorioEmMemoria implements ProdutoRepository {
  readonly itens = new Map<string, Produto>();

  adicionar(produto: Produto): void {
    this.itens.set(produto.id.valor, produto);
  }

  porId(id: Identificador): Promise<Produto | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  porCodigo(codigo: string): Promise<Produto | undefined> {
    for (const produto of this.itens.values()) {
      if (produto.correspondeAoCodigo(codigo)) return Promise.resolve(produto);
    }
    return Promise.resolve(undefined);
  }

  porSku(sku: string): Promise<Produto | undefined> {
    for (const produto of this.itens.values()) {
      if (produto.sku === sku.trim()) return Promise.resolve(produto);
    }
    return Promise.resolve(undefined);
  }

  porCodigoBarras(codigo: string): Promise<Produto | undefined> {
    for (const produto of this.itens.values()) {
      if (produto.codigoBarras?.valor === codigo) return Promise.resolve(produto);
    }
    return Promise.resolve(undefined);
  }

  porCodigoBalanca(codigo: string): Promise<Produto | undefined> {
    for (const produto of this.itens.values()) {
      if (produto.codigoBalanca === codigo) return Promise.resolve(produto);
    }
    return Promise.resolve(undefined);
  }

  buscar(filtro: FiltroBusca): Promise<readonly Produto[]> {
    const termo = normalizarParaBusca(filtro.termo ?? "");

    const encontrados = [...this.itens.values()]
      .filter((produto) => !(filtro.apenasAtivos === true && !produto.ativo))
      .filter(
        (produto) =>
          termo === "" ||
          produto.descricaoBusca.includes(termo) ||
          produto.correspondeAoCodigo(filtro.termo ?? ""),
      )
      .sort((um, outro) => um.descricao.localeCompare(outro.descricao, "pt-BR"))
      .slice(0, filtro.limite);

    return Promise.resolve(encontrados);
  }

  salvar(produto: Produto): Promise<void> {
    this.itens.set(produto.id.valor, produto);
    return Promise.resolve();
  }

  classificar(classificacao: ClassificacaoEmLote): Promise<number> {
    const alvos = classificacao.produtoIds
      .map((id) => this.itens.get(id.valor))
      .filter((produto) => produto !== undefined);

    for (const produto of alvos) {
      produto.definirDadosFiscais({
        ncm: classificacao.ncm ?? produto.ncm,
        cest: classificacao.cest ?? produto.cest,
        origem: produto.origem,
        perfilTributarioId:
          classificacao.perfilTributarioId ?? produto.perfilTributarioId,
      });
    }

    return Promise.resolve(alvos.length);
  }
}

export class ConfiguracaoFiscalRepositorioEmMemoria implements ConfiguracaoFiscalRepository {
  configuracao: ConfiguracaoFiscal | undefined;

  atual(): Promise<ConfiguracaoFiscal | undefined> {
    return Promise.resolve(this.configuracao);
  }

  salvar(configuracao: ConfiguracaoFiscal): Promise<void> {
    this.configuracao = configuracao;
    return Promise.resolve();
  }
}

export class PerfilTributarioRepositorioEmMemoria implements PerfilTributarioRepository {
  readonly itens = new Map<string, PerfilTributario>();

  porId(id: Identificador): Promise<PerfilTributario | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  porNome(nomeBusca: string): Promise<PerfilTributario | undefined> {
    return Promise.resolve(
      [...this.itens.values()].find((perfil) => perfil.nomeBusca === nomeBusca),
    );
  }

  listar(): Promise<readonly PerfilTributario[]> {
    return Promise.resolve([...this.itens.values()]);
  }

  salvar(perfil: PerfilTributario): Promise<void> {
    this.itens.set(perfil.id.valor, perfil);
    return Promise.resolve();
  }
}

export class VendaRepositorioEmMemoria implements VendaRepository {
  readonly itens = new Map<string, Venda>();
  #proximo = 1;

  porId(id: Identificador): Promise<Venda | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  salvar(venda: Venda): Promise<void> {
    this.itens.set(venda.id.valor, venda);
    return Promise.resolve();
  }

  proximoNumero(_estacaoId: Identificador): Promise<number> {
    const numero = this.#proximo;
    this.#proximo += 1;
    return Promise.resolve(numero);
  }

  abertasNaSessao(sessaoCaixaId: Identificador): Promise<readonly Venda[]> {
    return Promise.resolve(
      [...this.itens.values()].filter(
        (venda) => venda.estaAberta && venda.sessaoCaixaId.equals(sessaoCaixaId),
      ),
    );
  }
}

export class ConfiguracaoLojaRepositorioEmMemoria implements ConfiguracaoLojaRepository {
  configuracao: ConfiguracaoLoja | undefined;

  atual(): Promise<ConfiguracaoLoja | undefined> {
    return Promise.resolve(this.configuracao);
  }

  salvar(configuracao: ConfiguracaoLoja): Promise<void> {
    this.configuracao = configuracao;
    return Promise.resolve();
  }
}

export class DevolucaoRepositorioEmMemoria implements DevolucaoRepository {
  readonly itens: Devolucao[] = [];

  porVenda(vendaId: Identificador): Promise<readonly Devolucao[]> {
    return Promise.resolve(this.itens.filter((atual) => atual.vendaId.equals(vendaId)));
  }

  salvar(devolucao: Devolucao): Promise<void> {
    this.itens.push(devolucao);
    return Promise.resolve();
  }
}

export class AuditoriaEmMemoria implements AuditoriaRepository {
  readonly registros: RegistroAuditoria[] = [];

  registrar(registro: RegistroAuditoria): Promise<void> {
    this.registros.push(registro);
    return Promise.resolve();
  }

  /** Atalho dos testes: os registros de uma ação. */
  da(acao: RegistroAuditoria["acao"]): readonly RegistroAuditoria[] {
    return this.registros.filter((registro) => registro.acao === acao);
  }
}

export class BackupRepositorioEmMemoria implements BackupRepository {
  configuracaoAtual: ConfiguracaoDeBackup | undefined;
  /** O identificador da linha, na primeira gravação. */
  idDaConfiguracao: Identificador | undefined;
  readonly execucoes = new Map<string, ExecucaoDeBackup>();

  configuracao(): Promise<ConfiguracaoDeBackup | undefined> {
    return Promise.resolve(this.configuracaoAtual);
  }

  salvarConfiguracao(
    configuracao: ConfiguracaoDeBackup,
    idSeNova: Identificador,
  ): Promise<void> {
    this.configuracaoAtual = configuracao;
    this.idDaConfiguracao ??= idSeNova;
    return Promise.resolve();
  }

  registrarExecucao(execucao: ExecucaoDeBackup): Promise<void> {
    this.execucoes.set(execucao.id.valor, execucao);
    return Promise.resolve();
  }

  ultimasExecucoes(
    limite: number,
    operacao?: OperacaoDeBackup,
  ): Promise<readonly ExecucaoDeBackup[]> {
    return Promise.resolve(
      [...this.execucoes.values()]
        .filter((execucao) => operacao === undefined || execucao.operacao === operacao)
        // Desempate pelo id, como no banco: o relógio dos testes é parado.
        .sort(
          (a, b) =>
            b.iniciadaEm.getTime() - a.iniciadaEm.getTime() ||
            b.id.valor.localeCompare(a.id.valor),
        )
        .slice(0, limite),
    );
  }

  /** Atalho dos testes: as tentativas, na ordem em que começaram. */
  emOrdem(): readonly ExecucaoDeBackup[] {
    return [...this.execucoes.values()];
  }
}

export class VendaImportadaRepositorioEmMemoria implements VendaImportadaRepository {
  readonly itens = new Map<string, Identificador>();

  porChave(chave: string): Promise<Identificador | undefined> {
    return Promise.resolve(this.itens.get(chave));
  }

  registrar(importacao: {
    readonly chave: string;
    readonly vendaId: Identificador;
  }): Promise<void> {
    this.itens.set(importacao.chave, importacao.vendaId);
    return Promise.resolve();
  }
}

export class ImagemRepositorioEmMemoria implements ImagemRepository {
  readonly itens: ImagemParaGravar[] = [];

  porHash(hash: string): Promise<Identificador | undefined> {
    return Promise.resolve(this.itens.find((imagem) => imagem.hash === hash)?.id);
  }

  existe(id: Identificador): Promise<boolean> {
    return Promise.resolve(this.itens.some((imagem) => imagem.id.equals(id)));
  }

  salvar(imagem: ImagemParaGravar): Promise<void> {
    this.itens.push(imagem);
    return Promise.resolve();
  }
}

export class EstoqueRepositorioEmMemoria implements EstoqueRepository {
  readonly movimentos: MovimentoEstoque[] = [];

  saldo(produtoId: Identificador, unidade: CodigoUnidade): Promise<SaldoEstoque> {
    const doProduto = this.movimentos.filter((movimento) =>
      movimento.produtoId.equals(produtoId),
    );

    return Promise.resolve(
      SaldoEstoque.projetar(produtoId, unidade, doProduto).unwrapOr(
        SaldoEstoque.vazio(produtoId, unidade),
      ),
    );
  }

  registrar(movimento: MovimentoEstoque): Promise<void> {
    this.movimentos.push(movimento);
    return Promise.resolve();
  }

  registrarAjustes(movimentos: readonly MovimentoEstoque[]): Promise<void> {
    this.movimentos.push(...movimentos);
    return Promise.resolve();
  }
}

export class ContagemRepositorioEmMemoria implements ContagemRepository {
  readonly itens = new Map<string, ContagemDeEstoque>();
  readonly fatos: LancamentoDeContagem[] = [];
  readonly resultados = new Map<string, readonly ItemConfirmado[]>();

  constructor(
    private readonly produtos: ProdutoRepositorioEmMemoria,
    private readonly estoque: EstoqueRepositorioEmMemoria,
  ) {}

  porId(id: Identificador): Promise<ContagemDeEstoque | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  // Sem concorrência aqui: a trava é garantia do banco, e é testada contra ele.
  paraLancar(id: Identificador): Promise<ContagemDeEstoque | undefined> {
    return this.porId(id);
  }

  paraEncerrar(id: Identificador): Promise<ContagemDeEstoque | undefined> {
    return this.porId(id);
  }

  abertas(): Promise<readonly ContagemDeEstoque[]> {
    return Promise.resolve(
      [...this.itens.values()].filter(({ situacao }) => situacao === "ABERTA"),
    );
  }

  salvar(contagem: ContagemDeEstoque): Promise<void> {
    this.itens.set(contagem.id.valor, contagem);
    return Promise.resolve();
  }

  lancamento(id: Identificador): Promise<LancamentoDeContagem | undefined> {
    return Promise.resolve(this.fatos.find((atual) => atual.id.equals(id)));
  }

  lancamentos(contagemId: Identificador): Promise<readonly LancamentoDeContagem[]> {
    return Promise.resolve(
      this.fatos.filter((atual) => atual.contagemId.equals(contagemId)),
    );
  }

  lancar(lancamentos: readonly LancamentoDeContagem[]): Promise<void> {
    this.fatos.push(...lancamentos);
    return Promise.resolve();
  }

  async posicoes(alvos: readonly AlvoDaPosicao[]): Promise<readonly PosicaoDeEstoque[]> {
    const posicoes: PosicaoDeEstoque[] = [];

    for (const { produtoId, desde } of alvos) {
      const produto = await this.produtos.porId(produtoId);
      if (produto === undefined) continue;

      const unidade = produto.unidadeBase.codigo;
      const saldo = await this.estoque.saldo(produtoId, unidade);

      posicoes.push({
        produto: {
          id: produto.id,
          sku: produto.sku,
          descricao: produto.descricao,
          unidade,
        },
        saldo: saldo.milesimos,
        custo: custoParaValorar(saldo.custoMedio, produto.custo),
        movimentos: this.estoque.movimentos
          .filter(
            (movimento) =>
              movimento.produtoId.equals(produtoId) &&
              desde !== undefined &&
              movimento.ocorridoEm >= desde,
          )
          .map((movimento) => ({
            tipo: movimento.tipo,
            delta: movimento.delta,
            origem: movimento.origem,
            ocorridoEm: movimento.ocorridoEm,
            // O dublê registra na hora em que acontece.
            registradoEm: movimento.ocorridoEm,
          })),
      });
    }

    return posicoes;
  }

  guardarResultado(
    contagemId: Identificador,
    itens: readonly ItemConfirmado[],
  ): Promise<void> {
    this.resultados.set(contagemId.valor, itens);
    return Promise.resolve();
  }
}

/**
 * Títulos em memória.
 *
 * Guarda o agregado, e não uma cópia — como os demais dublês. A armadilha já
 * registrada no `ESTADO.md` vale aqui: quem verifica algo **antes** de mutar
 * precisa fazê-lo antes mesmo, porque a leitura devolve a mesma instância que o
 * caso de uso acabou de alterar.
 */
export class TituloRepositorioEmMemoria implements TituloRepository {
  readonly itens = new Map<string, Titulo>();

  porId(id: Identificador): Promise<Titulo | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  porDocumento(documentoId: Identificador): Promise<readonly Titulo[]> {
    return Promise.resolve(
      [...this.itens.values()].filter(
        (titulo) => titulo.documentoId?.equals(documentoId) === true,
      ),
    );
  }

  emAbertoDaContraparte(
    contraparteId: Identificador,
    tipo: TipoTitulo,
  ): Promise<readonly Titulo[]> {
    return Promise.resolve(
      [...this.itens.values()].filter(
        (titulo) =>
          titulo.contraparteId?.equals(contraparteId) === true &&
          titulo.tipo === tipo &&
          !titulo.estaCancelado &&
          !titulo.estaQuitado,
      ),
    );
  }

  buscar(filtro: FiltroTitulos): Promise<readonly Titulo[]> {
    const achados = [...this.itens.values()]
      .filter((titulo) => filtro.tipo === undefined || titulo.tipo === filtro.tipo)
      .filter(
        (titulo) =>
          filtro.contraparteId === undefined ||
          titulo.contraparteId?.equals(filtro.contraparteId) === true,
      )
      .filter(
        (titulo) =>
          filtro.apenasEmAberto !== true ||
          (!titulo.estaCancelado && !titulo.estaQuitado),
      )
      .filter(
        (titulo) =>
          filtro.vencidosAte === undefined || titulo.estaVencidoEm(filtro.vencidosAte),
      )
      .sort((um, outro) => um.vencimento.getTime() - outro.vencimento.getTime());

    return Promise.resolve(achados.slice(0, filtro.limite));
  }

  salvar(titulo: Titulo): Promise<void> {
    this.itens.set(titulo.id.valor, titulo);
    return Promise.resolve();
  }
}

export class NotaDeCompraRepositorioEmMemoria implements NotaDeCompraRepository {
  readonly itens = new Map<string, NotaDeCompra>();

  porId(id: Identificador): Promise<NotaDeCompra | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  porChave(
    fornecedorId: Identificador,
    numero: string,
    serie: string | undefined,
  ): Promise<NotaDeCompra | undefined> {
    for (const nota of this.itens.values()) {
      const mesma =
        !nota.estaCancelada &&
        nota.fornecedorId.equals(fornecedorId) &&
        nota.numero === numero.trim() &&
        (nota.serie ?? "") === (serie?.trim() ?? "");

      if (mesma) return Promise.resolve(nota);
    }

    return Promise.resolve(undefined);
  }

  salvar(nota: NotaDeCompra): Promise<void> {
    this.itens.set(nota.id.valor, nota);
    return Promise.resolve();
  }
}

export class CaixaRepositorioEmMemoria implements CaixaRepository {
  readonly itens = new Map<string, SessaoCaixa>();

  adicionar(sessao: SessaoCaixa): void {
    this.itens.set(sessao.id.valor, sessao);
  }

  porId(id: Identificador): Promise<SessaoCaixa | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  abertaNaEstacao(estacaoId: Identificador): Promise<SessaoCaixa | undefined> {
    for (const sessao of this.itens.values()) {
      if (sessao.estaAberta && sessao.estacaoId.equals(estacaoId)) {
        return Promise.resolve(sessao);
      }
    }
    return Promise.resolve(undefined);
  }

  salvar(sessao: SessaoCaixa): Promise<void> {
    this.itens.set(sessao.id.valor, sessao);
    return Promise.resolve();
  }
}

export class OutboxEmMemoria implements OutboxRepository {
  readonly eventos: DomainEvent[] = [];
  readonly #entregues = new Set<string>();

  enfileirar(eventos: readonly DomainEvent[]): Promise<void> {
    this.eventos.push(...eventos);
    return Promise.resolve();
  }

  pendentes(limite: number): Promise<readonly EventoPendente[]> {
    return Promise.resolve(
      this.eventos
        .map((evento, indice) => ({
          id: String(indice),
          tipo: evento.tipo,
          agregadoId: evento.agregadoId,
        }))
        .filter((evento) => !this.#entregues.has(evento.id))
        .slice(0, limite),
    );
  }

  entregar(eventos: readonly EventoPendente[]): Promise<void> {
    for (const evento of eventos) this.#entregues.add(evento.id);
    return Promise.resolve();
  }
}

export class DocumentoFiscalRepositorioEmMemoria implements DocumentoFiscalRepository {
  readonly itens = new Map<string, DocumentoFiscal>();
  readonly fatos: FatoFiscal[] = [];
  readonly #series = new Map<string, { readonly serie: number; proximo: number }>();

  porId(id: Identificador): Promise<DocumentoFiscal | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  porVenda(vendaId: Identificador): Promise<DocumentoFiscal | undefined> {
    return Promise.resolve(
      [...this.itens.values()].find((documento) => documento.vendaId.equals(vendaId)),
    );
  }

  salvar(documento: DocumentoFiscal): Promise<void> {
    this.itens.set(documento.id.valor, documento);
    this.fatos.push(...documento.coletarFatos());
    return Promise.resolve();
  }

  reservarNumero(estacaoId: Identificador): Promise<NumeracaoFiscal> {
    const serie = this.#series.get(estacaoId.valor) ?? {
      serie: this.#series.size + 1,
      proximo: 1,
    };
    this.#series.set(estacaoId.valor, serie);
    const numero = serie.proximo;
    serie.proximo += 1;
    return Promise.resolve({ serie: serie.serie, numero });
  }

  aProcessar(ate: Date, limite: number): Promise<readonly Identificador[]> {
    return Promise.resolve(
      [...this.itens.values()]
        .filter(({ proximaTentativaEm: em }) => em !== undefined && em <= ate)
        .slice(0, limite)
        .map((documento) => documento.id),
    );
  }

  proximaTentativa(): Promise<Date | undefined> {
    const datas = [...this.itens.values()].flatMap(
      ({ proximaTentativaEm: em }) => em ?? [],
    );
    return Promise.resolve(
      datas.length === 0
        ? undefined
        : new Date(Math.min(...datas.map((data) => data.getTime()))),
    );
  }
}

/**
 * Unit of Work em memória.
 *
 * Não simula rollback de dados — os dublês guardam referências, não cópias.
 * O que ele **de fato** verifica é o contrato: erro devolvido pelo trabalho
 * chega inalterado a quem chamou, e exceção vira `ErroInfraestrutura` em vez de
 * escapar. `falharAoConfirmar` permite testar o caminho de falha de transação.
 */
export class UnitOfWorkEmMemoria implements UnitOfWork {
  falharAoConfirmar = false;
  transacoes = 0;
  /** Transações desfeitas por erro devolvido pelo trabalho. */
  desfeitas = 0;

  constructor(readonly repositorios: Repositorios) {}

  async transacao<T, E extends DomainError>(
    trabalho: (repositorios: Repositorios) => Promise<Result<T, E>>,
  ): Promise<Result<T, E | ErroInfraestrutura>> {
    this.transacoes += 1;

    if (this.falharAoConfirmar) {
      return err(new ErroInfraestrutura("TRANSACAO_FALHOU"));
    }

    try {
      const resultado = await trabalho(this.repositorios);

      // Não desfaz os dados — os dublês guardam referências, não cópias —, mas
      // **conta** o rollback. É o que permite um teste afirmar que uma
      // gravação que precisa sobreviver não está sendo devolvida com `err`.
      if (resultado.isErr()) this.desfeitas += 1;

      return resultado;
    } catch (causa) {
      return err(ErroInfraestrutura.de(causa));
    }
  }
}

export class EstacaoRepositorioEmMemoria implements EstacaoRepository {
  readonly itens = new Map<string, EstacaoDeCaixa>();

  todas(): Promise<readonly EstacaoDeCaixa[]> {
    return Promise.resolve([...this.itens.values()]);
  }

  porId(id: Identificador): Promise<EstacaoDeCaixa | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  porCodigo(resumo: string): Promise<EstacaoDeCaixa | undefined> {
    return Promise.resolve(
      [...this.itens.values()].find(({ codigo }) => codigo?.resumo === resumo),
    );
  }

  salvar(estacao: EstacaoDeCaixa): Promise<void> {
    this.itens.set(estacao.id.valor, estacao);
    return Promise.resolve();
  }

  reconhecer(credencial: string): Promise<boolean> {
    return Promise.resolve(
      [...this.itens.values()].some((estacao) => estacao.credencial === credencial),
    );
  }
}

export class UsuarioRepositorioEmMemoria implements UsuarioRepository {
  readonly itens = new Map<string, Usuario>();

  adicionar(usuario: Usuario): void {
    this.itens.set(usuario.id.valor, usuario);
  }

  porId(id: Identificador): Promise<Usuario | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  porMatricula(matricula: Matricula): Promise<Usuario | undefined> {
    for (const usuario of this.itens.values()) {
      if (usuario.matricula.equals(matricula)) return Promise.resolve(usuario);
    }
    return Promise.resolve(undefined);
  }

  listar(): Promise<readonly Usuario[]> {
    return Promise.resolve([...this.itens.values()]);
  }

  quantidade(): Promise<number> {
    return Promise.resolve(this.itens.size);
  }

  salvar(usuario: Usuario): Promise<void> {
    this.itens.set(usuario.id.valor, usuario);
    return Promise.resolve();
  }
}

export class PapelRepositorioEmMemoria implements PapelRepository {
  readonly itens = new Map<string, Papel>();

  adicionar(papel: Papel): void {
    this.itens.set(papel.id.valor, papel);
  }

  porId(id: Identificador): Promise<Papel | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  porCodigo(codigo: string): Promise<Papel | undefined> {
    for (const papel of this.itens.values()) {
      if (papel.codigo === codigo.trim().toUpperCase()) return Promise.resolve(papel);
    }
    return Promise.resolve(undefined);
  }

  todos(): Promise<readonly Papel[]> {
    return Promise.resolve([...this.itens.values()]);
  }

  salvar(papel: Papel): Promise<void> {
    this.itens.set(papel.id.valor, papel);
    return Promise.resolve();
  }
}

export class SessaoAcessoRepositorioEmMemoria implements SessaoAcessoRepository {
  readonly itens = new Map<string, SessaoAcesso>();

  porId(id: Identificador): Promise<SessaoAcesso | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  salvar(sessao: SessaoAcesso): Promise<void> {
    this.itens.set(sessao.id.valor, sessao);
    return Promise.resolve();
  }

  revogarFamilia(familiaId: Identificador, agora: Date): Promise<void> {
    for (const sessao of this.itens.values()) {
      if (sessao.familiaId.equals(familiaId)) sessao.revogar(agora);
    }
    return Promise.resolve();
  }

  revogarDoUsuario(
    usuarioId: Identificador,
    agora: Date,
    excetoFamilia?: Identificador,
  ): Promise<void> {
    for (const sessao of this.itens.values()) {
      const poupada = excetoFamilia?.equals(sessao.familiaId) === true;
      if (sessao.usuarioId.equals(usuarioId) && !poupada) sessao.revogar(agora);
    }
    return Promise.resolve();
  }
}

/**
 * A empresa da instalação, em memória.
 *
 * Guarda **uma** referência, não um mapa: é a mesma garantia que o índice único
 * dá no banco, e um dublê que aceitasse duas esconderia o defeito que o índice
 * existe para pegar.
 */
export class EmpresaRepositorioEmMemoria implements EmpresaRepository {
  #empresa: Empresa | undefined;

  definir(empresa: Empresa): void {
    this.#empresa = empresa;
  }

  atual(): Promise<Empresa | undefined> {
    return Promise.resolve(this.#empresa);
  }

  salvar(empresa: Empresa): Promise<void> {
    this.#empresa = empresa;

    return Promise.resolve();
  }
}

export class CategoriaRepositorioEmMemoria implements CategoriaRepository {
  readonly itens = new Map<string, Categoria>();

  adicionar(categoria: Categoria): void {
    this.itens.set(categoria.id.valor, categoria);
  }

  porId(id: Identificador): Promise<Categoria | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  porNome(nome: string): Promise<Categoria | undefined> {
    for (const categoria of this.itens.values()) {
      if (categoria.nomeBusca === nome) return Promise.resolve(categoria);
    }
    return Promise.resolve(undefined);
  }

  listar(apenasAtivas: boolean): Promise<readonly Categoria[]> {
    const todas = [...this.itens.values()];

    return Promise.resolve(apenasAtivas ? todas.filter((atual) => atual.ativa) : todas);
  }

  salvar(categoria: Categoria): Promise<void> {
    this.itens.set(categoria.id.valor, categoria);
    return Promise.resolve();
  }
}

export class ClienteRepositorioEmMemoria implements ClienteRepository {
  readonly itens = new Map<string, Cliente>();

  adicionar(cliente: Cliente): void {
    this.itens.set(cliente.id.valor, cliente);
  }

  porId(id: Identificador): Promise<Cliente | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  porDocumento(documento: Documento): Promise<Cliente | undefined> {
    for (const cliente of this.itens.values()) {
      if (cliente.documento?.equals(documento) === true) return Promise.resolve(cliente);
    }
    return Promise.resolve(undefined);
  }

  buscar(filtro: FiltroBusca): Promise<readonly Cliente[]> {
    return Promise.resolve(
      filtrar(this.itens.values(), filtro, (cliente) => cliente.ativo),
    );
  }

  salvar(cliente: Cliente): Promise<void> {
    this.itens.set(cliente.id.valor, cliente);
    return Promise.resolve();
  }
}

export class FornecedorRepositorioEmMemoria implements FornecedorRepository {
  readonly itens = new Map<string, Fornecedor>();

  adicionar(fornecedor: Fornecedor): void {
    this.itens.set(fornecedor.id.valor, fornecedor);
  }

  porId(id: Identificador): Promise<Fornecedor | undefined> {
    return Promise.resolve(this.itens.get(id.valor));
  }

  porDocumento(documento: Documento): Promise<Fornecedor | undefined> {
    for (const fornecedor of this.itens.values()) {
      if (fornecedor.documento.equals(documento)) return Promise.resolve(fornecedor);
    }
    return Promise.resolve(undefined);
  }

  buscar(filtro: FiltroBusca): Promise<readonly Fornecedor[]> {
    return Promise.resolve(
      filtrar(this.itens.values(), filtro, (fornecedor) => fornecedor.ativo),
    );
  }

  salvar(fornecedor: Fornecedor): Promise<void> {
    this.itens.set(fornecedor.id.valor, fornecedor);
    return Promise.resolve();
  }
}

/** Busca em memória com o mesmo contrato da consulta do banco. */
function filtrar<T extends { correspondeAoTermo(termo: string): boolean }>(
  itens: Iterable<T>,
  filtro: FiltroBusca,
  estaAtivo: (item: T) => boolean,
): T[] {
  const termo = filtro.termo?.trim() ?? "";

  return [...itens]
    .filter((item) => (filtro.apenasAtivos === true ? estaAtivo(item) : true))
    .filter((item) => (termo === "" ? true : item.correspondeAoTermo(termo)))
    .slice(0, filtro.limite);
}

/**
 * Hasher falso — reversível e instantâneo.
 *
 * Não usa Argon2id de propósito: o custo dele é deliberadamente alto, e uma
 * suíte que o chamasse a cada teste passaria a ser medida em minutos. O que se
 * testa aqui é o **fluxo**, não a criptografia.
 */
export class HasherFalso implements Hasher {
  readonly algoritmo = "falso";
  /** Quantas vezes o tempo foi gasto sem conferir nada. */
  tempoGastoEmVao = 0;

  hash(textoEmClaro: string): Promise<CredencialHash> {
    return Promise.resolve(
      CredencialHash.criar(`falso:${textoEmClaro}`, this.algoritmo).unwrap(),
    );
  }

  confere(textoEmClaro: string, hash: CredencialHash): Promise<boolean> {
    return Promise.resolve(hash.valor === `falso:${textoEmClaro}`);
  }

  gastarTempoEquivalente(): Promise<void> {
    this.tempoGastoEmVao += 1;
    return Promise.resolve();
  }
}

/** Monta o conjunto completo de dublês para um teste. */
export function montarAmbiente(instante = new Date("2026-07-30T12:00:00.000Z")): {
  readonly produtos: ProdutoRepositorioEmMemoria;
  readonly vendas: VendaRepositorioEmMemoria;
  readonly estoque: EstoqueRepositorioEmMemoria;
  readonly contagens: ContagemRepositorioEmMemoria;
  readonly caixas: CaixaRepositorioEmMemoria;
  readonly outbox: OutboxEmMemoria;
  readonly usuarios: UsuarioRepositorioEmMemoria;
  readonly papeis: PapelRepositorioEmMemoria;
  readonly sessoes: SessaoAcessoRepositorioEmMemoria;
  readonly estacoes: EstacaoRepositorioEmMemoria;
  readonly empresa: EmpresaRepositorioEmMemoria;
  readonly categorias: CategoriaRepositorioEmMemoria;
  readonly clientes: ClienteRepositorioEmMemoria;
  readonly fornecedores: FornecedorRepositorioEmMemoria;
  readonly notasDeCompra: NotaDeCompraRepositorioEmMemoria;
  readonly titulos: TituloRepositorioEmMemoria;
  readonly configuracao: ConfiguracaoLojaRepositorioEmMemoria;
  readonly configuracaoFiscal: ConfiguracaoFiscalRepositorioEmMemoria;
  readonly documentosFiscais: DocumentoFiscalRepositorioEmMemoria;
  readonly perfisTributarios: PerfilTributarioRepositorioEmMemoria;
  readonly devolucoes: DevolucaoRepositorioEmMemoria;
  readonly auditoria: AuditoriaEmMemoria;
  readonly imagens: ImagemRepositorioEmMemoria;
  readonly backup: BackupRepositorioEmMemoria;
  readonly vendasImportadas: VendaImportadaRepositorioEmMemoria;
  readonly hasher: HasherFalso;
  readonly unitOfWork: UnitOfWorkEmMemoria;
  readonly relogio: RelogioFixo;
  readonly geradorId: GeradorIdSequencial;
} {
  const produtos = new ProdutoRepositorioEmMemoria();
  const vendas = new VendaRepositorioEmMemoria();
  const estoque = new EstoqueRepositorioEmMemoria();
  const contagens = new ContagemRepositorioEmMemoria(produtos, estoque);
  const caixas = new CaixaRepositorioEmMemoria();
  const outbox = new OutboxEmMemoria();
  const usuarios = new UsuarioRepositorioEmMemoria();
  const papeis = new PapelRepositorioEmMemoria();
  const sessoes = new SessaoAcessoRepositorioEmMemoria();
  const estacoes = new EstacaoRepositorioEmMemoria();
  const empresa = new EmpresaRepositorioEmMemoria();
  const categorias = new CategoriaRepositorioEmMemoria();
  const clientes = new ClienteRepositorioEmMemoria();
  const fornecedores = new FornecedorRepositorioEmMemoria();
  const notasDeCompra = new NotaDeCompraRepositorioEmMemoria();
  const titulos = new TituloRepositorioEmMemoria();
  const configuracao = new ConfiguracaoLojaRepositorioEmMemoria();
  const configuracaoFiscal = new ConfiguracaoFiscalRepositorioEmMemoria();
  const documentosFiscais = new DocumentoFiscalRepositorioEmMemoria();
  const perfisTributarios = new PerfilTributarioRepositorioEmMemoria();
  const devolucoes = new DevolucaoRepositorioEmMemoria();
  const auditoria = new AuditoriaEmMemoria();
  const imagens = new ImagemRepositorioEmMemoria();
  const backup = new BackupRepositorioEmMemoria();
  const vendasImportadas = new VendaImportadaRepositorioEmMemoria();

  return {
    produtos,
    vendas,
    estoque,
    contagens,
    caixas,
    outbox,
    usuarios,
    papeis,
    sessoes,
    estacoes,
    empresa,
    categorias,
    clientes,
    fornecedores,
    notasDeCompra,
    titulos,
    configuracao,
    configuracaoFiscal,
    documentosFiscais,
    perfisTributarios,
    devolucoes,
    auditoria,
    imagens,
    backup,
    vendasImportadas,
    hasher: new HasherFalso(),
    unitOfWork: new UnitOfWorkEmMemoria({
      produtos,
      vendas,
      estoque,
      contagens,
      caixas,
      outbox,
      usuarios,
      papeis,
      sessoes,
      estacoes,
      empresa,
      categorias,
      clientes,
      fornecedores,
      notasDeCompra,
      titulos,
      configuracao,
      configuracaoFiscal,
      documentosFiscais,
      perfisTributarios,
      devolucoes,
      auditoria,
      imagens,
      backup,
      vendasImportadas,
    }),
    relogio: new RelogioFixo(instante),
    geradorId: new GeradorIdSequencial(),
  };
}
