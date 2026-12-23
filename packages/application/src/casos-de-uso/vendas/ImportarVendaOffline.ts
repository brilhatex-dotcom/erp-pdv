import {
  type CodigoFormaPagamento,
  type Dinheiro,
  type DomainError,
  err,
  ErroNaoEncontrado,
  type Identificador,
  ok,
  type Quantidade,
  type Result,
  type Venda,
} from "@erp/domain";

import { auditar } from "../../auditoria/RegistroAuditoria.js";
import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";
import type { Repositorios } from "../../portas/repositorios/Repositorios.js";
import type { AutorizarOperacao } from "../acesso/AutorizarOperacao.js";
import { AdicionarItemPorCodigo } from "./AdicionarItemPorCodigo.js";
import { FinalizarVenda } from "./FinalizarVenda.js";
import { IniciarVenda } from "./IniciarVenda.js";
import { RegistrarPagamento } from "./RegistrarPagamento.js";

export interface ItemVendidoOffline {
  readonly codigo: string;
  /** O produto que a estação vendeu, mesmo que o código dele tenha mudado depois. */
  readonly produtoId?: Identificador | undefined;
  readonly quantidade?: Quantidade | undefined;
  /** O preço que o cliente pagou. Ausente, vale o do cadastro. */
  readonly precoCobrado?: Dinheiro | undefined;
}

export interface EntradaImportarVendaOffline {
  /** Identificador gerado na estação, antes de qualquer ida ao servidor. */
  readonly chave: string;
  readonly estacaoId: Identificador;
  readonly operadorId: Identificador;
  readonly registradaEm: Date;
  readonly itens: readonly ItemVendidoOffline[];
  readonly pagamentos: readonly {
    readonly forma: CodigoFormaPagamento;
    readonly valor: Dinheiro;
    readonly parcelas?: number | undefined;
  }[];
  /**
   * A venda do servidor que esta continua.
   *
   * O servidor sumiu no meio de um atendimento, e a tela levou os itens para a
   * fila da estação. O que ficou aqui é a mesma compra pela metade — ou
   * inteira, quando só a resposta da conclusão se perdeu.
   */
  readonly continuaDe?: Identificador | undefined;
}

export interface SaidaImportarVendaOffline {
  readonly vendaId: Identificador;
  readonly jaExistia: boolean;
}

/**
 * Registra uma venda que a estação fez sem o servidor.
 *
 * ### Ela já aconteceu
 *
 * O cliente pagou e levou a mercadoria. Por isso entra com o **preço cobrado**,
 * na **hora em que foi feita**, em nome de **quem vendeu**: reescrever qualquer
 * um dos três com o que o cadastro diz hoje faria a gaveta e o relatório
 * discordarem, e um preço que subiu durante a queda recusaria a venda inteira.
 *
 * ### Uma transação só
 *
 * Os casos de uso são os mesmos do balcão, rodando dentro da mesma transação:
 * a regra de negócio continua num lugar só, e a venda entra inteira ou não
 * entra. Em transações separadas, um servidor que caísse no meio deixaria a
 * venda gravada sem a marca de importada — e o reenvio criaria outra.
 */
export class ImportarVendaOffline {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly geradorId: GeradorId,
    private readonly relogio: Relogio,
    private readonly autorizar: AutorizarOperacao,
  ) {}

  async executar(
    entrada: EntradaImportarVendaOffline,
  ): Promise<Result<SaidaImportarVendaOffline, DomainError>> {
    return this.unitOfWork.transacao<SaidaImportarVendaOffline, DomainError>(
      async (repositorios) => {
        const jaImportada = await repositorios.vendasImportadas.porChave(entrada.chave);
        if (jaImportada !== undefined) {
          return ok({ vendaId: jaImportada, jaExistia: true });
        }

        const operador = await repositorios.usuarios.porId(entrada.operadorId);
        if (operador === undefined) {
          return err(
            new ErroNaoEncontrado(
              "OPERADOR_NAO_ENCONTRADO",
              "Quem fez esta venda não está mais no cadastro de usuários.",
              { operadorId: entrada.operadorId.valor },
            ),
          );
        }

        const anterior = await this.#anterior(repositorios, entrada);

        if (anterior?.status === "FINALIZADA") {
          // A conclusão chegou ao servidor e só a resposta se perdeu: a venda da
          // fila é esta mesma, e criar outra cobraria o cliente duas vezes.
          await repositorios.vendasImportadas.registrar({
            chave: entrada.chave,
            vendaId: anterior.id,
            estacaoId: entrada.estacaoId,
          });
          return ok({ vendaId: anterior.id, jaExistia: true });
        }

        if (anterior?.status === "ABERTA") {
          const descartada = await this.#descartar(repositorios, anterior, entrada);
          if (descartada.isErr()) return err(descartada.error);
        }

        const remontada = await this.#remontar(repositorios, entrada);
        if (remontada.isErr()) return err(remontada.error);

        const vendaId = remontada.unwrap();

        await repositorios.vendasImportadas.registrar({
          chave: entrada.chave,
          vendaId,
          estacaoId: entrada.estacaoId,
        });

        return ok({ vendaId, jaExistia: false });
      },
    );
  }

  async #anterior(
    repositorios: Repositorios,
    entrada: EntradaImportarVendaOffline,
  ): Promise<Venda | undefined> {
    if (entrada.continuaDe === undefined) return undefined;

    const venda = await repositorios.vendas.porId(entrada.continuaDe);

    // De outra estação não é continuação: é engano, e descartá-la mexeria no
    // atendimento do caixa ao lado.
    return venda?.estacaoId.equals(entrada.estacaoId) === true ? venda : undefined;
  }

  /**
   * Tira de cena a venda que ficou aberta no servidor.
   *
   * Aberta, ela voltaria sozinha para a tela do caixa — a mesma compra, para
   * ser cobrada de novo — e impediria o fechamento.
   */
  async #descartar(
    repositorios: Repositorios,
    venda: Venda,
    entrada: EntradaImportarVendaOffline,
  ): Promise<Result<void, DomainError>> {
    const agora = this.relogio.agora();
    const motivo = "Concluída na estação durante a queda do servidor";

    const cancelada = venda.cancelar({
      motivo,
      solicitadoPorId: entrada.operadorId,
      agora,
    });
    /* v8 ignore next -- inalcançável: a venda está aberta e o motivo é fixo */
    if (cancelada.isErr()) return err(cancelada.error);

    await auditar(repositorios, this.geradorId, {
      ocorridoEm: agora,
      acao: "VENDA_DESCARTADA",
      usuarioId: entrada.operadorId,
      descricao: `Venda ${String(venda.numero)} substituída pela que foi concluída sem conexão (${venda.total.formatar()})`,
      entidade: "venda",
      entidadeId: venda.id,
      dados: { total: venda.total.centavos.toString(), itens: venda.quantidadeItens },
    });

    await repositorios.vendas.salvar(venda);

    return ok(undefined);
  }

  /** Passa a venda pelos casos de uso do balcão, na transação já aberta. */
  async #remontar(
    repositorios: Repositorios,
    entrada: EntradaImportarVendaOffline,
  ): Promise<Result<Identificador, DomainError>> {
    const dentro: UnitOfWork = { transacao: (trabalho) => trabalho(repositorios) };
    const naHora = this.#relogioDaVenda(entrada.registradaEm);
    const { estacaoId, operadorId } = entrada;

    const iniciada = await new IniciarVenda(dentro, naHora, this.geradorId).executar({
      estacaoId,
      operadorId,
    });
    if (iniciada.isErr()) return err(iniciada.error);

    const vendaId = iniciada.unwrap().id;

    const adicionar = new AdicionarItemPorCodigo(
      dentro,
      this.geradorId,
      naHora,
      this.autorizar,
    );

    for (const item of entrada.itens) {
      const adicionado = await adicionar.executar({
        ...item,
        vendaId,
        operadorId,
        origem: "IMPORTACAO",
      });
      if (adicionado.isErr()) return err(adicionado.error);
    }

    const pagar = new RegistrarPagamento(dentro, this.geradorId, naHora, this.autorizar, {
      permiteSimulacao: false,
    });

    for (const pagamento of entrada.pagamentos) {
      const registrado = await pagar.executar({
        ...pagamento,
        vendaId,
        operadorId,
        origem: "IMPORTACAO",
      });
      if (registrado.isErr()) return err(registrado.error);
    }

    const finalizada = await new FinalizarVenda(dentro, naHora, this.geradorId).executar({
      vendaId,
    });

    return finalizada.isErr() ? err(finalizada.error) : ok(vendaId);
  }

  /**
   * O relógio parado na hora da venda.
   *
   * Nunca no futuro: a estação com a hora adiantada lançaria a venda num dia
   * que ainda não chegou, e ela sumiria do fechamento de hoje.
   */
  #relogioDaVenda(registradaEm: Date): Relogio {
    const agora = this.relogio.agora();
    const momento = registradaEm > agora ? agora : registradaEm;

    return { agora: () => momento };
  }
}
