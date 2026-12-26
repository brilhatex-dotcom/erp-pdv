import {
  conferirProduto,
  type ContagemDeEstoque,
  contagemPorProduto,
  type Dinheiro,
  type DomainError,
  err,
  ErroNaoEncontrado,
  type Identificador,
  inicioDaConferencia,
  LancamentoDeContagem,
  ok,
  Quantidade,
  type Result,
  type ResultadoDoProduto,
  valorDaDiferenca,
} from "@erp/domain";

import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";
import type {
  ContagemRepository,
  PosicaoDeEstoque,
} from "../../portas/repositorios/RepositoriosContagem.js";

import { contagemNaoEncontrada } from "./ContarEstoque.js";

export interface ItemConferido {
  readonly produto: PosicaoDeEstoque["produto"];
  readonly resultado: ResultadoDoProduto;
  /** Congelado junto com o resultado. Ausente é "não informado". */
  readonly custo: Dinheiro | undefined;
  /** Da diferença, com o sinal dela. */
  readonly valor: Dinheiro | undefined;
  /** O instante a que a contagem se refere: o do último lugar contado. */
  readonly contadoEm: Date;
}

export interface Conferencia {
  /**
   * Quantos lançamentos esta conferência leu.
   *
   * Volta na confirmação: se alguém contou mais alguma coisa entre o gerente
   * ler a tela e apertar o botão, ele estaria confirmando o que não viu.
   */
  readonly versao: number;
  readonly itens: readonly ItemConferido[];
  /** Mandados recontar, e que ninguém contou de novo ainda. */
  readonly aRecontar: readonly PosicaoDeEstoque["produto"][];
}

/**
 * Monta a conferência com o que está no banco agora.
 *
 * Função, e não método, porque a confirmação a refaz **dentro da transação
 * dela**: entre a tela e o botão a loja vendeu, e o que se grava tem de sair
 * dos números daquele instante.
 */
export async function montarConferencia(
  contagens: ContagemRepository,
  contagemId: Identificador,
): Promise<Conferencia> {
  const lancamentos = await contagens.lancamentos(contagemId);
  const contados = new Map(
    contagemPorProduto(lancamentos).map((atual) => [atual.produtoId.valor, atual]),
  );
  const posicoes = await contagens.posicoes(
    [...contados.values()].map((atual) => ({
      produtoId: atual.produtoId,
      desde: inicioDaConferencia(atual.lancamentos),
    })),
  );

  const itens: ItemConferido[] = [];
  const aRecontar: PosicaoDeEstoque["produto"][] = [];

  for (const { produto, saldo, custo, movimentos } of posicoes) {
    const vigentes = contados.get(produto.id.valor)?.lancamentos ?? [];

    if (vigentes.length === 0) {
      aRecontar.push(produto);
      continue;
    }

    const resultado = conferirProduto({ lancamentos: vigentes, saldo, movimentos });

    itens.push({
      produto,
      resultado,
      custo,
      valor:
        resultado.situacao === "CONFERIDO"
          ? valorDaDiferenca(resultado.diferenca, custo)
          : undefined,
      contadoEm: new Date(Math.max(...vigentes.map((atual) => +atual.contadoEm))),
    });
  }

  return { versao: lancamentos.length, itens, aRecontar };
}

/**
 * Comparar a contagem com o sistema, e resolver o que ficou em dúvida.
 *
 * Quem chama já conferiu a permissão: é aqui que o saldo esperado aparece.
 */
export class ConferirContagem {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly contagens: ContagemRepository,
    private readonly relogio: Relogio,
    private readonly geradorId: GeradorId,
  ) {}

  async conferir(contagemId: Identificador): Promise<Conferencia> {
    return montarConferencia(this.contagens, contagemId);
  }

  /** Descarta o que se contou do produto: alguém vai contar de novo. */
  async recontar(entrada: {
    readonly contagemId: Identificador;
    readonly produtoId: Identificador;
    readonly usuarioId: Identificador;
  }): Promise<Result<void, DomainError>> {
    return this.#lancar(entrada.contagemId, async ({ contagem, repositorios }) => {
      const produto = await repositorios.produtos.porId(entrada.produtoId);
      if (produto === undefined) return err(produtoNaoEncontrado());

      return ok([
        LancamentoDeContagem.recontar({
          id: this.geradorId.proximo(),
          contagemId: contagem.id,
          produtoId: produto.id,
          registradoEm: this.relogio.agora(),
          usuarioId: entrada.usuarioId,
        }),
      ]);
    });
  }

  /**
   * O gerente olhou a lista do que ninguém contou e diz que não há nenhum.
   *
   * É um lançamento de zero, com o nome dele, e não uma opção da confirmação:
   * "zerar o resto" num botão só apagaria o estoque do corredor que faltou
   * contar. O que alguém já contou nesse meio-tempo fica como está.
   */
  async darPorAusentes(entrada: {
    readonly contagemId: Identificador;
    readonly produtoIds: readonly Identificador[];
    readonly usuarioId: Identificador;
  }): Promise<Result<void, DomainError>> {
    return this.#lancar(entrada.contagemId, async ({ contagem, repositorios }) => {
      const contados = new Set(
        contagemPorProduto(await repositorios.contagens.lancamentos(contagem.id))
          .filter((atual) => atual.lancamentos.length > 0)
          .map((atual) => atual.produtoId.valor),
      );
      const agora = this.relogio.agora();
      const ausentes: LancamentoDeContagem[] = [];

      for (const produtoId of entrada.produtoIds) {
        if (contados.has(produtoId.valor)) continue;

        const produto = await repositorios.produtos.porId(produtoId);
        if (produto === undefined) return err(produtoNaoEncontrado());

        const daqui = contagem.exigirProduto(produto);
        if (daqui.isErr()) return err(daqui.error);

        const nenhum = Quantidade.zero(produto.unidadeBase.codigo);
        const lancamento = LancamentoDeContagem.contar({
          id: this.geradorId.proximo(),
          contagemId: contagem.id,
          produtoId,
          quantidade: nenhum,
          informada: nenhum,
          contadoEm: undefined,
          registradoEm: agora,
          usuarioId: entrada.usuarioId,
        });
        /* v8 ignore next -- inalcançável: zero, agora, é sempre aceito */
        if (lancamento.isErr()) return err(lancamento.error);

        ausentes.push(lancamento.unwrap());
      }

      return ok(ausentes);
    });
  }

  async #lancar(
    contagemId: Identificador,
    montar: (contexto: {
      readonly contagem: ContagemDeEstoque;
      readonly repositorios: Parameters<Parameters<UnitOfWork["transacao"]>[0]>[0];
    }) => Promise<Result<readonly LancamentoDeContagem[], DomainError>>,
  ): Promise<Result<void, DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const contagem = await repositorios.contagens.paraLancar(contagemId);
      if (contagem === undefined) return err(contagemNaoEncontrada());

      const aberta = contagem.exigirAberta();
      if (aberta.isErr()) return err(aberta.error);

      const lancamentos = await montar({ contagem, repositorios });
      if (lancamentos.isErr()) return err(lancamentos.error);

      await repositorios.contagens.lancar(lancamentos.unwrap());

      return ok(undefined);
    });
  }
}

function produtoNaoEncontrado(): ErroNaoEncontrado {
  return new ErroNaoEncontrado("PRODUTO_NAO_ENCONTRADO", "Produto não encontrado.");
}
