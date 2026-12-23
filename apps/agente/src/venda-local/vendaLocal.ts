import {
  Dinheiro,
  ehCodigoDeBalanca,
  ehCodigoFormaPagamento,
  ehCodigoUnidade,
  interpretarCodigoBalanca,
  Quantidade,
} from "@erp/domain";

import type {
  ItemNoAgente,
  ResultadoFinalizacaoNoAgente,
  ResultadoItemNoAgente,
  ResultadoPagamentoNoAgente,
  VendaNoAgente,
} from "@erp/agente-contrato";
import type { FilaDeVendas, VendaPendente } from "../armazenamento-local/filaDeVendas.js";
import type {
  ProdutoReplicado,
  ReplicaCatalogo,
} from "../armazenamento-local/replicaCatalogo.js";

/**
 * A venda quando o servidor não responde.
 *
 * ### Por que isto existe no processo principal, e não na tela
 *
 * A réplica do catálogo mora aqui — ela lê disco. Somar o total na tela exigiria
 * ou levar o domínio para dentro do navegador, ou reescrever a aritmética de
 * dinheiro num segundo lugar. O primeiro caminho põe regra de negócio onde um
 * cliente adulterado a contorna; o segundo é duplicação vetada por `CLAUDE.md`
 * §9. Calculando aqui, a tela recebe o **mesmo formato** que a API devolve e não
 * sabe se está online ou offline — que é o que a mantém simples.
 *
 * ### O preço daqui é o que vale
 *
 * O cliente paga o total que esta tela mostra e vai embora. A venda sobe com o
 * preço cobrado, e o servidor o registra como foi (ADR-0030): recalcular com o
 * preço de agora faria a gaveta e o relatório discordarem.
 *
 * ### Sem número de venda
 *
 * Numerar é do servidor: duas estações offline escolhendo números sozinhas
 * produziriam duas vendas 47 no mesmo dia. Enquanto a venda não sobe, ela não
 * tem número — e a tela mostra isso ao operador em vez de inventar um.
 */

export type {
  EstadoConexaoNoAgente,
  ItemNoAgente as ItemLocal,
  ResultadoFinalizacaoNoAgente as ResultadoFinalizacao,
  ResultadoItemNoAgente as ResultadoItem,
  ResultadoPagamentoNoAgente as ResultadoPagamento,
  VendaNoAgente as VendaLocalNaTela,
} from "@erp/agente-contrato";

export interface PagamentoLocal {
  readonly forma: string;
  readonly valor: string;
}

/** Uma venda que começou no servidor e segue sem ele. */
export interface VendaAssumida {
  readonly estacaoId: string;
  readonly operadorId: string;
  /** O identificador dela no servidor. */
  readonly continuaDe: string;
  readonly itens: readonly {
    readonly produtoId: string;
    readonly quantidade: { readonly milesimos: string; readonly unidade: string };
  }[];
  readonly pagamentos: readonly PagamentoLocal[];
}

interface ItemEmAndamento extends ItemNoAgente {
  readonly produtoId: string;
}

interface EmAndamento {
  readonly id: string;
  readonly continuaDe?: string | undefined;
  readonly estacaoId: string;
  readonly operadorId: string;
  readonly itens: ItemEmAndamento[];
  readonly pagamentos: PagamentoLocal[];
}

export interface OpcoesVendaLocal {
  readonly replica: ReplicaCatalogo;
  readonly fila: FilaDeVendas;
  readonly novoId: () => string;
  readonly agora?: () => Date;
}

export class VendaLocal {
  readonly #replica: ReplicaCatalogo;
  readonly #fila: FilaDeVendas;
  readonly #novoId: () => string;
  readonly #agora: () => Date;

  #atual: EmAndamento | undefined;
  /** A última concluída, para a tela que repete o pedido por não ter ouvido. */
  #ultima: { readonly id: string; readonly troco: string } | undefined;

  constructor(opcoes: OpcoesVendaLocal) {
    this.#replica = opcoes.replica;
    this.#fila = opcoes.fila;
    this.#novoId = opcoes.novoId;
    this.#agora = opcoes.agora ?? ((): Date => new Date());
  }

  /** Abre a venda offline. Chamada na primeira bipada, como no caminho online. */
  iniciar(estacaoId: string, operadorId: string): VendaNoAgente {
    this.#atual = {
      id: this.#novoId(),
      estacaoId,
      operadorId,
      itens: [],
      pagamentos: [],
    };

    return this.#comoTela(this.#atual);
  }

  /**
   * Assume a venda que o servidor deixou pela metade ao cair.
   *
   * Tudo ou nada: se um item não puder vir, a venda em andamento continua como
   * estava e a tela decide. Metade dos itens aqui cobraria o cliente a menos.
   *
   * O preço é o do catálogo da estação, e não um que a tela informe: quem fala
   * com o Agente é o navegador, e preço vindo dele seria preço escolhido por
   * quem está no caixa.
   */
  assumir(dados: VendaAssumida): ResultadoItemNoAgente {
    const anterior = this.#atual;

    this.#atual = {
      id: this.#novoId(),
      continuaDe: dados.continuaDe,
      estacaoId: dados.estacaoId,
      operadorId: dados.operadorId,
      itens: [],
      pagamentos: [],
    };

    const falha = this.#preencher(this.#atual, dados);

    if (falha !== undefined) {
      this.#atual = anterior;
      return { tipo: "ERRO", mensagem: falha };
    }

    return { tipo: "OK", venda: this.#comoTela(this.#atual) };
  }

  #preencher(venda: EmAndamento, dados: VendaAssumida): string | undefined {
    for (const { produtoId, quantidade } of dados.itens) {
      const produto = this.#replica.porId(produtoId);
      if (produto === undefined) {
        return "Um dos itens não está no catálogo desta estação. Aguarde o servidor voltar.";
      }

      const lida =
        ehCodigoUnidade(quantidade.unidade) && quantidade.unidade === produto.unidade
          ? centavosDe(quantidade.milesimos)
          : undefined;
      if (lida === undefined || lida === 0n || !ehCodigoUnidade(produto.unidade)) {
        return "Quantidade inválida em um dos itens.";
      }

      const falha = this.#lancar(
        venda,
        produto.sku,
        produto,
        Quantidade.deMilesimos(lida, produto.unidade).unwrap(),
      );
      if (falha !== undefined) return falha;
    }

    for (const { forma, valor } of dados.pagamentos) {
      const pago = this.registrarPagamento(forma, valor);
      if (pago.tipo === "ERRO") return pago.mensagem;
    }

    return undefined;
  }

  adicionarItem(codigo: string): ResultadoItemNoAgente {
    const venda = this.#atual;

    if (venda === undefined) {
      return { tipo: "ERRO", mensagem: "Nenhuma venda aberta." };
    }

    const achado = this.#localizar(codigo);

    if (achado.tipo === "ERRO") return achado;

    const falha = this.#lancar(venda, codigo, achado.produto, achado.quantidade);

    return falha === undefined
      ? { tipo: "OK", venda: this.#comoTela(venda) }
      : { tipo: "ERRO", mensagem: falha };
  }

  /** Põe o item na venda, ou diz por que não dá. */
  #lancar(
    venda: EmAndamento,
    codigo: string,
    produto: ProdutoReplicado,
    quantidade: Quantidade,
  ): string | undefined {
    const centavos = centavosDe(produto.precoVenda);
    const preco = centavos === undefined ? undefined : Dinheiro.deCentavos(centavos);

    if (preco?.isOk() !== true) return "Preço inválido no catálogo local.";

    // `escalar` com escala de milésimos é como o domínio multiplica preço por
    // peso sem passar por ponto flutuante — 1,235 kg é `1235n / 1000n`.
    const total = preco.unwrap().escalar(quantidade.milesimos, 1000n);

    venda.itens.push({
      numero: venda.itens.length + 1,
      produtoId: produto.id,
      codigo,
      descricao: produto.descricaoPdv,
      quantidade: {
        milesimos: quantidade.milesimos.toString(),
        unidade: quantidade.unidade.codigo,
      },
      precoUnitario: produto.precoVenda,
      total: total.centavos.toString(),
    });

    return undefined;
  }

  registrarPagamento(forma: string, valorEmCentavos: string): ResultadoPagamentoNoAgente {
    const venda = this.#atual;

    if (venda === undefined) {
      return { tipo: "ERRO", mensagem: "Nenhuma venda aberta." };
    }

    if (venda.itens.length === 0) {
      return { tipo: "ERRO", mensagem: "Venda sem itens." };
    }

    // Fiado depende do cliente identificado e do limite dele, que só o servidor
    // sabe. Aceitar aqui seria uma dívida sem devedor.
    if (!ehCodigoFormaPagamento(forma) || forma === "CREDIARIO") {
      return {
        tipo: "ERRO",
        mensagem: "Esta forma de pagamento precisa do servidor. Escolha outra.",
      };
    }

    if (!/^[1-9]\d*$/.test(valorEmCentavos)) {
      return { tipo: "ERRO", mensagem: "Valor inválido." };
    }

    // As mesmas duas regras da venda no servidor (`Venda.registrarPagamento`):
    // offline e online o operador não pode notar diferença, e um pagamento que
    // o servidor recusaria na importação seria uma venda perdida depois de o
    // cliente já ter ido embora.
    const falta = this.#faltaPagar(venda);

    if (falta <= 0n) {
      return {
        tipo: "ERRO",
        mensagem: "O pagamento já cobre o total da venda. Conclua a venda.",
      };
    }

    if (forma !== "DINHEIRO" && BigInt(valorEmCentavos) > falta) {
      return {
        tipo: "ERRO",
        mensagem: `Fora do dinheiro, o valor não pode passar do que falta (${formatarCentavos(falta)}). Só dinheiro tem troco.`,
      };
    }

    venda.pagamentos.push({ forma, valor: valorEmCentavos });

    // Zero quando entrou a mais, como no servidor: a tela conclui a venda ao
    // ver "0", e um "-510" deixaria a venda com troco parada na tela de
    // pagamento — com o cliente esperando o troco.
    const restante = this.#faltaPagar(venda);

    return { tipo: "OK", faltaPagar: (restante > 0n ? restante : 0n).toString() };
  }

  /**
   * Grava a venda na fila e só então retorna.
   *
   * Quando esta função retorna, o disco já confirmou (`FilaDeVendas`). É o que
   * permite ao operador entregar o cupom sabendo que a venda existe em algum
   * lugar mesmo que falte energia no segundo seguinte.
   *
   * Repetir a conclusão da mesma venda devolve o mesmo troco: a tela que não
   * ouviu a primeira resposta tenta de novo, e "nenhuma venda aberta" faria o
   * operador registrar outra vez o que já foi vendido.
   */
  finalizar(vendaId?: string): ResultadoFinalizacaoNoAgente {
    if (vendaId !== undefined && this.#ultima?.id === vendaId) {
      return { tipo: "OK", troco: this.#ultima.troco };
    }

    const venda = this.#atual;

    if (venda === undefined) {
      return { tipo: "ERRO", mensagem: "Nenhuma venda aberta." };
    }

    const falta = this.#faltaPagar(venda);

    if (falta > 0n) {
      return { tipo: "ERRO", mensagem: "Ainda falta receber." };
    }

    const pendente: VendaPendente = {
      id: venda.id,
      estacaoId: venda.estacaoId,
      operadorId: venda.operadorId,
      // A hora da conclusão, como no servidor: a venda começada às 23h58 e paga
      // à 0h02 é do dia em que foi paga.
      registradaEm: this.#agora().toISOString(),
      ...(venda.continuaDe === undefined ? {} : { continuaDe: venda.continuaDe }),
      itens: venda.itens.map((item) => ({
        codigo: item.codigo,
        produtoId: item.produtoId,
        quantidade: item.quantidade,
        precoUnitario: item.precoUnitario,
      })),
      pagamentos: venda.pagamentos,
      total: this.#total(venda).toString(),
    };

    this.#fila.enfileirar(pendente);
    this.#atual = undefined;
    // Falta negativa é troco. O sinal se inverte porque `faltaPagar` mede o que
    // ainda não entrou.
    this.#ultima = { id: venda.id, troco: (-falta).toString() };

    return { tipo: "OK", troco: this.#ultima.troco };
  }

  /** Descarta a venda em aberto — o operador cancelou antes de receber. */
  cancelar(): void {
    this.#atual = undefined;
  }

  #localizar(
    codigo: string,
  ):
    | { readonly tipo: "OK"; produto: ProdutoReplicado; quantidade: Quantidade }
    | { readonly tipo: "ERRO"; readonly mensagem: string } {
    if (ehCodigoDeBalanca(codigo, this.#replica.layoutBalanca)) {
      return this.#localizarPorBalanca(codigo);
    }

    const produto = this.#replica.porCodigo(codigo);

    if (produto === undefined) {
      return { tipo: "ERRO", mensagem: "Produto não encontrado no catálogo local." };
    }

    // A unidade é **conferida**, não convertida à força. Uma réplica gravada
    // por um servidor mais novo pode trazer unidade que esta estação ainda não
    // conhece, e o domínio a procura numa tabela: afirmar o tipo sem checar
    // troca uma recusa clara por tela branca no meio do atendimento.
    if (!ehCodigoUnidade(produto.unidade)) {
      return { tipo: "ERRO", mensagem: "Unidade inválida no catálogo local." };
    }

    // Pesado pelo código entraria como 1 kg — o queijo de 350 g cobrado por um
    // quilo. Online, a tela pede o peso; aqui não há como: a venda offline só
    // recebe o código. A etiqueta da balança traz o peso e continua valendo.
    if (produto.unidade === "KG" || produto.unidade === "G") {
      return {
        tipo: "ERRO",
        mensagem: `${produto.descricaoPdv} é vendido por peso. Sem conexão com o servidor, use a etiqueta da balança.`,
      };
    }

    const quantidade = Quantidade.de("1", produto.unidade);

    return quantidade.isErr()
      ? { tipo: "ERRO", mensagem: "Unidade inválida no catálogo local." }
      : { tipo: "OK", produto, quantidade: quantidade.unwrap() };
  }

  #localizarPorBalanca(
    codigo: string,
  ):
    | { readonly tipo: "OK"; produto: ProdutoReplicado; quantidade: Quantidade }
    | { readonly tipo: "ERRO"; readonly mensagem: string } {
    const leitura = interpretarCodigoBalanca(codigo, this.#replica.layoutBalanca);

    if (leitura.isErr()) {
      return { tipo: "ERRO", mensagem: "Etiqueta de balança inválida." };
    }

    const { codigoProduto, peso, preco } = leitura.unwrap();
    const produto = this.#replica.porCodigoBalanca(codigoProduto);

    if (produto === undefined) {
      return {
        tipo: "ERRO",
        mensagem: "Produto da etiqueta não está no catálogo local.",
      };
    }

    if (!ehCodigoUnidade(produto.unidade)) {
      return { tipo: "ERRO", mensagem: "Unidade inválida no catálogo local." };
    }

    if (peso !== undefined) {
      // A etiqueta traz quilo; o preço é por unidade do produto. Sem converter,
      // um produto cadastrado em gramas sairia mil vezes mais barato.
      const convertido = peso.converterMedida(produto.unidade);

      return convertido.isErr()
        ? { tipo: "ERRO", mensagem: "Este produto não é vendido por peso." }
        : { tipo: "OK", produto, quantidade: convertido.unwrap() };
    }

    const precoUnitario = centavosDe(produto.precoVenda);

    // Etiqueta que embute preço em vez de peso: a quantidade sai da divisão.
    // Sem preço unitário não há divisão possível, e adivinhar cobraria errado —
    // o defeito mais caro do balcão.
    if (preco === undefined || precoUnitario === undefined || precoUnitario <= 0n) {
      return {
        tipo: "ERRO",
        mensagem: "Não foi possível calcular o peso da etiqueta. Registre manualmente.",
      };
    }

    const quantidade = Quantidade.deMilesimos(
      (preco.centavos * 1000n) / precoUnitario,
      produto.unidade,
    );

    return quantidade.isErr()
      ? { tipo: "ERRO", mensagem: "Peso da etiqueta fora do aceito." }
      : { tipo: "OK", produto, quantidade: quantidade.unwrap() };
  }

  #total(venda: EmAndamento): bigint {
    return venda.itens.reduce((soma, item) => soma + BigInt(item.total), 0n);
  }

  #faltaPagar(venda: EmAndamento): bigint {
    const pago = venda.pagamentos.reduce((soma, atual) => soma + BigInt(atual.valor), 0n);

    return this.#total(venda) - pago;
  }

  #comoTela(venda: EmAndamento): VendaNoAgente {
    const falta = this.#faltaPagar(venda);

    return {
      id: venda.id,
      offline: true,
      total: this.#total(venda).toString(),
      // A tela mostra o que falta receber; quando já entrou demais, falta zero
      // e a diferença vira troco na finalização.
      faltaPagar: (falta > 0n ? falta : 0n).toString(),
      itens: venda.itens,
    };
  }
}

/**
 * Lê centavos vindos do catálogo em disco.
 *
 * `BigInt("abc")` **lança**, e o arquivo é gravado por outro processo — basta
 * uma versão futura mudar o formato para a bipada estourar. Preço negativo é
 * catálogo corrompido: recusar o item é degradação, cobrar errado não é.
 */
function centavosDe(texto: string): bigint | undefined {
  if (!/^\d+$/.test(texto)) return undefined;

  return BigInt(texto);
}

/** `2480n` → "R$ 24,80", como a mensagem do servidor. */
function formatarCentavos(centavos: bigint): string {
  return Dinheiro.deCentavos(centavos).unwrapOr(Dinheiro.zero()).formatar();
}
