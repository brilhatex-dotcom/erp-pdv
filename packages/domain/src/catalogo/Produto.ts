import { normalizarParaBusca } from "@erp/utils";

import {
  type CEST,
  type NCM,
  ORIGEM_PADRAO,
  type OrigemMercadoria,
} from "../fiscal/codigos.js";
import type { DadosFiscaisDoProduto } from "../fiscal/DadosFiscaisDoProduto.js";
import { AggregateRoot } from "../shared/AggregateRoot.js";
import { ErroValidacao } from "../shared/DomainError.js";
import type { Identificador } from "../shared/Identificador.js";
import { err, ok, type Result } from "../shared/Result.js";
import { Dinheiro } from "../valores/Dinheiro.js";
import type { Quantidade } from "../valores/Quantidade.js";
import {
  type CodigoUnidade,
  obterUnidade,
  type UnidadeMedida,
} from "../valores/UnidadeMedida.js";

import type { CodigoBarras } from "./CodigoBarras.js";
import type { Embalagem } from "./Embalagem.js";
import { custoAlterado, precoAlterado } from "./eventos.js";
import type { ReferenciaProduto } from "./ReferenciaProduto.js";

/**
 * Como o produto é vendido.
 *
 * `PESAVEL` é o produto que passa pela balança — carne, frios, hortifruti, pão.
 * A distinção não é cosmética: muda o fluxo de leitura no PDV, porque a etiqueta
 * traz o peso embutido no código de barras (`CodigoBalanca`).
 */
export type TipoProduto = "UNITARIO" | "PESAVEL";

/** Limite do campo `xProd` no layout da NF-e. */
const TAMANHO_MAXIMO_DESCRICAO = 120;
/** Cabe numa linha de impressora térmica de 80 mm (48 colunas). */
const TAMANHO_MAXIMO_DESCRICAO_PDV = 40;
const TAMANHO_MAXIMO_SKU = 30;

/**
 * Dados de entrada para criar um produto.
 *
 * Os campos opcionais são declarados `?: T | undefined` de propósito. Sob
 * `exactOptionalPropertyTypes`, `?: T` significa "a chave pode não existir",
 * e não "pode valer undefined" — o que quebraria quem monta este objeto a
 * partir de um formulário ou de uma linha do banco, onde campo ausente chega
 * como `undefined` explícito.
 */
export interface DadosProduto {
  readonly id: Identificador;
  readonly sku: string;
  readonly descricao: string;
  /** Descrição curta para a tela do PDV e o cupom. Padrão: a descrição truncada. */
  readonly descricaoPdv?: string | undefined;
  readonly tipo: TipoProduto;
  readonly unidadeBase: CodigoUnidade;
  readonly precoVenda: Dinheiro;
  readonly custo?: Dinheiro | undefined;
  readonly codigoBarras?: CodigoBarras | undefined;
  /**
   * Código que identifica o produto **dentro da etiqueta da balança**.
   *
   * É o miolo do EAN-13 impresso no açougue e no hortifruti (`2` + código +
   * peso). Fica separado do código de barras porque não é um: a etiqueta muda a
   * cada pesagem, e só este pedaço identifica o produto.
   */
  readonly codigoBalanca?: string | undefined;
  readonly categoriaId?: Identificador | undefined;
  readonly referencias?: readonly ReferenciaProduto[] | undefined;
  readonly embalagens?: readonly Embalagem[] | undefined;
  /**
   * Perfil tributário. **Opcional por decisão de arquitetura (ADR-0016):** com o
   * módulo fiscal desligado o produto não tem tributação, e nada fora do módulo
   * fiscal pode depender disso.
   */
  readonly perfilTributarioId?: Identificador | undefined;
  readonly ncm?: NCM | undefined;
  readonly cest?: CEST | undefined;
  /** Ausente é nacional, que é quase tudo que se vende no bairro. */
  readonly origem?: OrigemMercadoria | undefined;
  readonly ativo?: boolean | undefined;
  /**
   * Abaixo disto, o produto entra na lista de reposição. Na unidade base.
   * Ausente significa "não acompanhar" — e não zero, que avisaria toda vez que
   * o último pão saísse.
   */
  readonly estoqueMinimo?: Quantidade | undefined;
  /** De quem a loja costuma comprar. Serve à lista de reposição. */
  readonly fornecedorId?: Identificador | undefined;
  readonly imagemId?: Identificador | undefined;
  /**
   * Aparece como botão no caixa.
   *
   * É o pão francês, a banana, o refrigerante que sai toda hora: o operador
   * toca no botão em vez de procurar o código. Marcado no produto, e não numa
   * tela à parte, porque é ali que o dono pensa "este aqui sai muito".
   */
  readonly botaoRapido?: boolean | undefined;
}

/**
 * Produto do catálogo.
 *
 * Agregado que protege três invariantes que, se violadas, aparecem como
 * prejuízo e não como erro de sistema:
 *
 * 1. **Produto pesável usa unidade fracionável.** Vender 0,5 kg é normal;
 *    "0,5 unidade" não existe e travaria o cálculo do item.
 * 2. **Referências não se duplicam.** Dois produtos com o mesmo código de
 *    fabricante fazem o balconista vender a peça errada.
 * 3. **Embalagem tem fator coerente.** Fator errado lança quantidade errada no
 *    estoque na entrada da mercadoria, e a divergência só aparece no inventário.
 */
export class Produto extends AggregateRoot {
  #sku: string;
  #descricao: string;
  #descricaoPdv: string;
  #descricaoBusca: string;
  readonly #tipo: TipoProduto;
  readonly #unidadeBase: UnidadeMedida;
  #precoVenda: Dinheiro;
  #custo: Dinheiro;
  #codigoBarras: CodigoBarras | undefined;
  #codigoBalanca: string | undefined;
  #categoriaId: Identificador | undefined;
  #perfilTributarioId: Identificador | undefined;
  #ncm: NCM | undefined;
  #cest: CEST | undefined;
  #origem: OrigemMercadoria;
  readonly #referencias: ReferenciaProduto[];
  readonly #embalagens: Embalagem[];
  #ativo: boolean;
  #estoqueMinimo: Quantidade | undefined;
  #fornecedorId: Identificador | undefined;
  #imagemId: Identificador | undefined;
  #botaoRapido: boolean;

  private constructor(dados: DadosProduto, descricaoPdv: string, custo: Dinheiro) {
    super(dados.id);
    this.#sku = dados.sku.trim();
    this.#descricao = dados.descricao.trim();
    this.#descricaoPdv = descricaoPdv;
    this.#descricaoBusca = normalizarParaBusca(dados.descricao);
    this.#tipo = dados.tipo;
    this.#unidadeBase = obterUnidade(dados.unidadeBase);
    this.#precoVenda = dados.precoVenda;
    this.#custo = custo;
    this.#codigoBarras = dados.codigoBarras;
    this.#codigoBalanca =
      dados.codigoBalanca?.trim() === "" ? undefined : dados.codigoBalanca?.trim();
    this.#categoriaId = dados.categoriaId;
    this.#perfilTributarioId = dados.perfilTributarioId;
    this.#ncm = dados.ncm;
    this.#cest = dados.cest;
    this.#origem = dados.origem ?? ORIGEM_PADRAO;
    this.#referencias = [...(dados.referencias ?? [])];
    this.#embalagens = [...(dados.embalagens ?? [])];
    this.#ativo = dados.ativo ?? true;
    this.#estoqueMinimo = dados.estoqueMinimo;
    this.#fornecedorId = dados.fornecedorId;
    this.#imagemId = dados.imagemId;
    this.#botaoRapido = dados.botaoRapido ?? false;
  }

  // ── Construção ─────────────────────────────────────────────────────────

  /**
   * Cria um produto validado.
   *
   * Devolve **todos** os erros encontrados, não apenas o primeiro: o cadastro
   * de produto é um formulário longo, e obrigar o usuário a descobrir um erro
   * por vez é desperdício de tempo dele (CLAUDE.md §8, papel UX).
   */
  static criar(dados: DadosProduto): Result<Produto, ErroValidacao[]> {
    const erros: ErroValidacao[] = [];

    const sku = dados.sku.trim();
    if (sku === "") {
      erros.push(new ErroValidacao("PRODUTO_SKU_VAZIO", "Informe o código do produto."));
    } else if (sku.length > TAMANHO_MAXIMO_SKU) {
      erros.push(
        new ErroValidacao(
          "PRODUTO_SKU_LONGO",
          `O código deve ter no máximo ${String(TAMANHO_MAXIMO_SKU)} caracteres.`,
          { tamanho: sku.length },
        ),
      );
    }

    const descricao = dados.descricao.trim();
    if (descricao === "") {
      erros.push(
        new ErroValidacao("PRODUTO_DESCRICAO_VAZIA", "Informe a descrição do produto."),
      );
    } else if (descricao.length > TAMANHO_MAXIMO_DESCRICAO) {
      erros.push(
        new ErroValidacao(
          "PRODUTO_DESCRICAO_LONGA",
          `A descrição deve ter no máximo ${String(TAMANHO_MAXIMO_DESCRICAO)} caracteres.`,
          { tamanho: descricao.length },
        ),
      );
    }

    const descricaoPdv = (dados.descricaoPdv ?? descricao)
      .trim()
      .slice(0, TAMANHO_MAXIMO_DESCRICAO_PDV);

    const unidade = obterUnidade(dados.unidadeBase);

    // Invariante 1: pesável exige unidade fracionável.
    if (dados.tipo === "PESAVEL" && !unidade.fracionavel) {
      erros.push(
        new ErroValidacao(
          "PRODUTO_PESAVEL_UNIDADE_INVALIDA",
          `Produto pesável não pode usar ${unidade.descricao.toLowerCase()}. Escolha uma unidade que aceite fração, como quilo ou litro.`,
          { unidade: unidade.codigo },
        ),
      );
    }

    if (dados.precoVenda.ehNegativo()) {
      erros.push(
        new ErroValidacao(
          "PRODUTO_PRECO_NEGATIVO",
          "O preço de venda não pode ser negativo.",
        ),
      );
    }

    const custo = dados.custo ?? Dinheiro.zero();
    if (custo.ehNegativo()) {
      erros.push(
        new ErroValidacao("PRODUTO_CUSTO_NEGATIVO", "O custo não pode ser negativo."),
      );
    }

    // Invariante 2: referências não se duplicam.
    erros.push(...conferirReferencias(dados.referencias ?? []));

    // Invariante 3: embalagens coerentes e sem repetição de unidade.
    erros.push(...conferirEmbalagens(dados.embalagens ?? [], unidade));

    erros.push(...conferirCodigoBalanca(dados.codigoBalanca, dados.tipo));

    erros.push(...conferirEstoqueMinimo(dados.estoqueMinimo, unidade));

    if (erros.length > 0) {
      return err(erros);
    }

    return ok(new Produto(dados, descricaoPdv, custo));
  }

  /**
   * Reconstrói um produto já persistido.
   *
   * **Não revalida.** O dado foi validado quando foi gravado, e revalidar na
   * leitura tem dois problemas concretos: gasta trabalho no caminho quente do
   * PDV, e — pior — tornaria ilegível um cadastro antigo se uma regra mudasse
   * depois. Regra nova vale para dado novo; dado velho continua carregando.
   *
   * Uso exclusivo do repositório.
   */
  static reconstituir(dados: DadosProduto & { readonly descricaoPdv: string }): Produto {
    return new Produto(dados, dados.descricaoPdv, dados.custo ?? Dinheiro.zero());
  }

  // ── Leitura ────────────────────────────────────────────────────────────

  get sku(): string {
    return this.#sku;
  }

  get descricao(): string {
    return this.#descricao;
  }

  /** Descrição curta, para a tela do PDV e para o cupom. */
  get descricaoPdv(): string {
    return this.#descricaoPdv;
  }

  /** Descrição normalizada — é por ela que a busca do balcão compara. */
  get descricaoBusca(): string {
    return this.#descricaoBusca;
  }

  get tipo(): TipoProduto {
    return this.#tipo;
  }

  get ehPesavel(): boolean {
    return this.#tipo === "PESAVEL";
  }

  get unidadeBase(): UnidadeMedida {
    return this.#unidadeBase;
  }

  get precoVenda(): Dinheiro {
    return this.#precoVenda;
  }

  get custo(): Dinheiro {
    return this.#custo;
  }

  get codigoBarras(): CodigoBarras | undefined {
    return this.#codigoBarras;
  }

  /** Código do produto na etiqueta da balança, quando pesável. */
  get codigoBalanca(): string | undefined {
    return this.#codigoBalanca;
  }

  get categoriaId(): Identificador | undefined {
    return this.#categoriaId;
  }

  get perfilTributarioId(): Identificador | undefined {
    return this.#perfilTributarioId;
  }

  get ncm(): NCM | undefined {
    return this.#ncm;
  }

  get cest(): CEST | undefined {
    return this.#cest;
  }

  get origem(): OrigemMercadoria {
    return this.#origem;
  }

  get referencias(): readonly ReferenciaProduto[] {
    return this.#referencias;
  }

  get embalagens(): readonly Embalagem[] {
    return this.#embalagens;
  }

  get ativo(): boolean {
    return this.#ativo;
  }

  get estoqueMinimo(): Quantidade | undefined {
    return this.#estoqueMinimo;
  }

  get fornecedorId(): Identificador | undefined {
    return this.#fornecedorId;
  }

  get imagemId(): Identificador | undefined {
    return this.#imagemId;
  }

  get botaoRapido(): boolean {
    return this.#botaoRapido;
  }

  /**
   * Está abaixo do mínimo? Só responde quem tem mínimo definido.
   *
   * Igual ao mínimo ainda não é reposição: o mínimo é o ponto em que se pede,
   * e quem chegou nele exatamente está no limite, não abaixo.
   */
  precisaReposicao(saldo: Quantidade): boolean {
    if (this.#estoqueMinimo === undefined) return false;

    return saldo.milesimos < this.#estoqueMinimo.milesimos;
  }

  // ── Regras de negócio ──────────────────────────────────────────────────

  /** Lucro bruto por unidade: preço menos custo. */
  lucroBruto(): Dinheiro {
    return this.#precoVenda.subtrair(this.#custo);
  }

  /**
   * Indica venda abaixo do custo.
   *
   * Vale um alerta na retaguarda: quase sempre é erro de digitação no preço ou
   * custo desatualizado depois de uma compra, e o dono só descobre no fim do mês.
   */
  vendeAbaixoDoCusto(): boolean {
    return !this.#custo.ehZero() && this.#precoVenda.menorQue(this.#custo);
  }

  /** Calcula o total de uma venda deste produto. */
  calcularTotal(quantidade: Quantidade): Result<Dinheiro, ErroValidacao> {
    if (quantidade.unidade.codigo !== this.#unidadeBase.codigo) {
      return err(
        new ErroValidacao(
          "PRODUTO_UNIDADE_INCOMPATIVEL",
          `Este produto é vendido em ${this.#unidadeBase.descricao.toLowerCase()}.`,
          {
            esperada: this.#unidadeBase.codigo,
            recebida: quantidade.unidade.codigo,
          },
        ),
      );
    }

    if (quantidade.ehNegativa()) {
      return err(
        new ErroValidacao(
          "PRODUTO_QUANTIDADE_NEGATIVA",
          "A quantidade deve ser maior que zero.",
        ),
      );
    }

    // Milésimos como fator, com escala 1000: preço × peso sem ponto flutuante.
    return ok(this.#precoVenda.escalar(quantidade.milesimos, 1000n));
  }

  /** Localiza a embalagem cadastrada para uma unidade. */
  encontrarEmbalagem(codigoUnidade: CodigoUnidade): Embalagem | undefined {
    return this.#embalagens.find((atual) => atual.unidade.codigo === codigoUnidade);
  }

  /**
   * Converte uma quantidade em embalagem para a unidade base do estoque.
   *
   * É o que a entrada de mercadoria usa: recebeu 3 fardos, lança 36 unidades.
   */
  converterParaUnidadeBase(quantidade: Quantidade): Result<Quantidade, ErroValidacao> {
    if (quantidade.unidade.codigo === this.#unidadeBase.codigo) {
      return ok(quantidade);
    }

    const embalagem = this.encontrarEmbalagem(quantidade.unidade.codigo);

    if (embalagem === undefined) {
      return err(
        new ErroValidacao(
          "PRODUTO_EMBALAGEM_NAO_CADASTRADA",
          `Não há embalagem em ${quantidade.unidade.descricao.toLowerCase()} cadastrada para este produto.`,
          { unidade: quantidade.unidade.codigo },
        ),
      );
    }

    return embalagem.converterParaBase(quantidade, this.#unidadeBase.codigo);
  }

  /** Verifica se algum código do produto corresponde ao informado. */
  correspondeAoCodigo(codigo: string): boolean {
    const normalizado = normalizarParaBusca(codigo).replace(/[\s\-./]/g, "");
    if (normalizado === "") return false;

    if (this.#codigoBarras?.valor === codigo.trim()) return true;
    if (normalizarParaBusca(this.#sku).replace(/[\s\-./]/g, "") === normalizado) {
      return true;
    }

    return this.#referencias.some((ref) => ref.normalizado === normalizado);
  }

  // ── Alterações ─────────────────────────────────────────────────────────

  alterarPreco(novo: Dinheiro, agora: Date): Result<void, ErroValidacao> {
    if (novo.ehNegativo()) {
      return err(
        new ErroValidacao(
          "PRODUTO_PRECO_NEGATIVO",
          "O preço de venda não pode ser negativo.",
        ),
      );
    }

    if (novo.equals(this.#precoVenda)) {
      // Sem mudança real: não gera evento, para não poluir a replicação do
      // catálogo nos PDVs com atualização que não altera nada.
      return ok(undefined);
    }

    const anterior = this.#precoVenda;
    this.#precoVenda = novo;
    this.registrarEvento(precoAlterado(this.id, anterior, novo, agora));

    return ok(undefined);
  }

  alterarCusto(novo: Dinheiro, agora: Date): Result<void, ErroValidacao> {
    if (novo.ehNegativo()) {
      return err(
        new ErroValidacao("PRODUTO_CUSTO_NEGATIVO", "O custo não pode ser negativo."),
      );
    }

    if (novo.equals(this.#custo)) {
      return ok(undefined);
    }

    const anterior = this.#custo;
    this.#custo = novo;
    this.registrarEvento(custoAlterado(this.id, anterior, novo, agora));

    return ok(undefined);
  }

  adicionarReferencia(referencia: ReferenciaProduto): Result<void, ErroValidacao> {
    if (this.#referencias.some((atual) => atual.equals(referencia))) {
      return err(
        new ErroValidacao(
          "PRODUTO_REFERENCIA_DUPLICADA",
          `A referência ${referencia.valor} já está cadastrada.`,
          { referencia: referencia.valor },
        ),
      );
    }

    this.#referencias.push(referencia);
    return ok(undefined);
  }

  removerReferencia(referencia: ReferenciaProduto): boolean {
    const posicao = this.#referencias.findIndex((atual) => atual.equals(referencia));
    if (posicao === -1) return false;

    this.#referencias.splice(posicao, 1);
    return true;
  }

  adicionarEmbalagem(embalagem: Embalagem): Result<void, ErroValidacao> {
    if (embalagem.unidade.codigo === this.#unidadeBase.codigo) {
      return err(
        new ErroValidacao(
          "PRODUTO_EMBALAGEM_IGUAL_A_BASE",
          `A embalagem não pode usar a mesma unidade do produto (${this.#unidadeBase.descricao.toLowerCase()}).`,
          { unidade: embalagem.unidade.codigo },
        ),
      );
    }

    if (this.#embalagens.some((atual) => atual.equals(embalagem))) {
      return err(
        new ErroValidacao(
          "PRODUTO_EMBALAGEM_DUPLICADA",
          `Já existe uma embalagem em ${embalagem.unidade.descricao.toLowerCase()}.`,
          { unidade: embalagem.unidade.codigo },
        ),
      );
    }

    this.#embalagens.push(embalagem);
    return ok(undefined);
  }

  /**
   * Desativa o produto.
   *
   * Nunca apaga: venda antiga e documento fiscal continuam apontando para ele.
   * O que muda é que o PDV deixa de oferecê-lo.
   */
  desativar(agora: Date): void {
    if (!this.#ativo) return;

    this.#ativo = false;
    this.registrarEvento({
      tipo: "ProdutoDesativado",
      agregadoId: this.id,
      ocorridoEm: agora,
    });
  }

  ativar(agora: Date): void {
    if (this.#ativo) return;

    this.#ativo = true;
    this.registrarEvento({
      tipo: "ProdutoAtivado",
      agregadoId: this.id,
      ocorridoEm: agora,
    });
  }

  /**
   * Corrige o código interno.
   *
   * Trocar SKU é raro e legítimo: quem digitou errado no cadastro descobre no
   * dia seguinte. O que **não** muda depois de criado é tipo e unidade base —
   * o produto já tem saldo de estoque e itens de venda naquela unidade, e
   * trocá-la reinterpretaria todo o histórico sem converter nada.
   */
  alterarSku(sku: string): Result<void, ErroValidacao> {
    const limpo = sku.trim();

    if (limpo === "") {
      return err(new ErroValidacao("PRODUTO_SKU_VAZIO", "Informe o código do produto."));
    }

    if (limpo.length > TAMANHO_MAXIMO_SKU) {
      return err(
        new ErroValidacao(
          "PRODUTO_SKU_LONGO",
          `O código deve ter no máximo ${String(TAMANHO_MAXIMO_SKU)} caracteres.`,
          { tamanho: limpo.length },
        ),
      );
    }

    this.#sku = limpo;

    return ok(undefined);
  }

  alterarDescricao(
    descricao: string,
    descricaoPdv?: string,
  ): Result<void, ErroValidacao> {
    const limpa = descricao.trim();

    if (limpa === "") {
      return err(
        new ErroValidacao("PRODUTO_DESCRICAO_VAZIA", "Informe a descrição do produto."),
      );
    }

    if (limpa.length > TAMANHO_MAXIMO_DESCRICAO) {
      return err(
        new ErroValidacao(
          "PRODUTO_DESCRICAO_LONGA",
          `A descrição deve ter no máximo ${String(TAMANHO_MAXIMO_DESCRICAO)} caracteres.`,
          { tamanho: limpa.length },
        ),
      );
    }

    this.#descricao = limpa;
    this.#descricaoBusca = normalizarParaBusca(limpa);
    this.#descricaoPdv = (descricaoPdv ?? limpa)
      .trim()
      .slice(0, TAMANHO_MAXIMO_DESCRICAO_PDV);

    return ok(undefined);
  }

  definirCategoria(categoriaId: Identificador | undefined): void {
    this.#categoriaId = categoriaId;
  }

  /**
   * Substitui os dados fiscais por inteiro: o que não vier, sai.
   *
   * Sempre válido, inclusive vazio — o que falta para emitir é assunto do módulo
   * fiscal (`pendenciasFiscais`), e nunca impede de cadastrar ou vender.
   */
  definirDadosFiscais(dados: DadosFiscaisDoProduto): void {
    this.#ncm = dados.ncm;
    this.#cest = dados.cest;
    this.#origem = dados.origem;
    this.#perfilTributarioId = dados.perfilTributarioId;
  }

  definirCodigoBarras(codigoBarras: CodigoBarras | undefined): void {
    this.#codigoBarras = codigoBarras;
  }

  definirEstoqueMinimo(minimo: Quantidade | undefined): Result<void, ErroValidacao[]> {
    const problemas = conferirEstoqueMinimo(minimo, this.#unidadeBase);
    if (problemas.length > 0) return err(problemas);

    this.#estoqueMinimo = minimo;

    return ok(undefined);
  }

  definirFornecedor(fornecedorId: Identificador | undefined): void {
    this.#fornecedorId = fornecedorId;
  }

  definirImagem(imagemId: Identificador | undefined): void {
    this.#imagemId = imagemId;
  }

  definirBotaoRapido(botaoRapido: boolean): void {
    this.#botaoRapido = botaoRapido;
  }

  definirCodigoBalanca(codigo: string | undefined): Result<void, ErroValidacao[]> {
    const problemas = conferirCodigoBalanca(codigo, this.#tipo);
    if (problemas.length > 0) return err(problemas);

    const limpo = codigo?.trim();
    this.#codigoBalanca = limpo === undefined || limpo === "" ? undefined : limpo;

    return ok(undefined);
  }

  /**
   * Troca a lista inteira de referências.
   *
   * Existe porque a tela de cadastro é um formulário que se abre, edita e
   * salva: o que chega é o estado final, não "adicione esta e remova aquela".
   * Reconstruir a diferença no cliente é onde esse tipo de tela apaga uma
   * referência sem ninguém perceber — e em autopeças a referência apagada é a
   * peça que o balconista deixa de encontrar.
   *
   * Só substitui se a lista inteira for válida: metade aplicada seria pior que
   * nada aplicado.
   */
  substituirReferencias(
    referencias: readonly ReferenciaProduto[],
  ): Result<void, ErroValidacao[]> {
    const problemas = conferirReferencias(referencias);
    if (problemas.length > 0) return err(problemas);

    this.#referencias.splice(0, this.#referencias.length, ...referencias);

    return ok(undefined);
  }

  /** Troca a lista inteira de embalagens. Mesmo raciocínio das referências. */
  substituirEmbalagens(embalagens: readonly Embalagem[]): Result<void, ErroValidacao[]> {
    const problemas = conferirEmbalagens(embalagens, this.#unidadeBase);
    if (problemas.length > 0) return err(problemas);

    this.#embalagens.splice(0, this.#embalagens.length, ...embalagens);

    return ok(undefined);
  }
}

// ── Invariantes compartilhadas ───────────────────────────────────────────
//
// Moram fora da classe porque valem tanto na criação quanto na substituição da
// lista inteira. Duplicá-las nos dois lugares é como as duas cópias divergem no
// dia em que uma regra muda.

function conferirReferencias(referencias: readonly ReferenciaProduto[]): ErroValidacao[] {
  const erros: ErroValidacao[] = [];

  // `entries()` em vez de índice: a leitura por índice viria tipada como
  // possivelmente ausente e exigiria um `continue` que jamais executa.
  for (const [i, atual] of referencias.entries()) {
    const duplicada = referencias.slice(0, i).some((anterior) => anterior.equals(atual));

    if (duplicada) {
      erros.push(
        new ErroValidacao(
          "PRODUTO_REFERENCIA_DUPLICADA",
          `A referência ${atual.valor} está repetida.`,
          { referencia: atual.valor, tipo: atual.tipo },
        ),
      );
    }
  }

  return erros;
}

function conferirEmbalagens(
  embalagens: readonly Embalagem[],
  unidadeBase: UnidadeMedida,
): ErroValidacao[] {
  const erros: ErroValidacao[] = [];

  for (const [i, atual] of embalagens.entries()) {
    if (atual.unidade.codigo === unidadeBase.codigo) {
      erros.push(
        new ErroValidacao(
          "PRODUTO_EMBALAGEM_IGUAL_A_BASE",
          `A embalagem não pode usar a mesma unidade do produto (${unidadeBase.descricao.toLowerCase()}).`,
          { unidade: unidadeBase.codigo },
        ),
      );
    }

    const duplicada = embalagens.slice(0, i).some((anterior) => anterior.equals(atual));

    if (duplicada) {
      erros.push(
        new ErroValidacao(
          "PRODUTO_EMBALAGEM_DUPLICADA",
          `Já existe uma embalagem em ${atual.unidade.descricao.toLowerCase()}.`,
          { unidade: atual.unidade.codigo },
        ),
      );
    }
  }

  return erros;
}

/**
 * O código da balança é o miolo da etiqueta, e a balança só imprime dígitos.
 * Letra ou separador aqui produz uma etiqueta que nenhum leitor encontra — e o
 * operador descobre no balcão, com fila.
 */
function conferirCodigoBalanca(
  bruto: string | undefined,
  tipo: TipoProduto,
): ErroValidacao[] {
  const codigo = bruto?.trim();
  if (codigo === undefined || codigo === "") return [];

  const erros: ErroValidacao[] = [];

  if (!/^\d+$/.test(codigo)) {
    erros.push(
      new ErroValidacao(
        "PRODUTO_CODIGO_BALANCA_INVALIDO",
        "O código da balança deve conter apenas números.",
        { codigoBalanca: codigo },
      ),
    );
  }

  if (tipo !== "PESAVEL") {
    erros.push(
      new ErroValidacao(
        "PRODUTO_CODIGO_BALANCA_SEM_PESAGEM",
        "Só produto pesável tem código de balança.",
        { tipo },
      ),
    );
  }

  return erros;
}

/**
 * O mínimo vive na unidade do estoque. Em outra, o alerta compararia caixas
 * com unidades — e avisaria reposição com 11 refrigerantes na prateleira.
 */
function conferirEstoqueMinimo(
  minimo: Quantidade | undefined,
  unidade: UnidadeMedida,
): ErroValidacao[] {
  if (minimo === undefined) return [];

  const erros: ErroValidacao[] = [];

  if (minimo.unidade.codigo !== unidade.codigo) {
    erros.push(
      new ErroValidacao(
        "PRODUTO_ESTOQUE_MINIMO_UNIDADE",
        `O estoque mínimo deve estar em ${unidade.descricao.toLowerCase()}, a unidade do produto.`,
        { esperada: unidade.codigo, recebida: minimo.unidade.codigo },
      ),
    );
  }

  if (minimo.ehNegativa()) {
    erros.push(
      new ErroValidacao(
        "PRODUTO_ESTOQUE_MINIMO_NEGATIVO",
        "O estoque mínimo não pode ser negativo.",
      ),
    );
  }

  return erros;
}
