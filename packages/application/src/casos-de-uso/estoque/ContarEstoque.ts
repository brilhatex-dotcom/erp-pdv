import {
  type CodigoUnidade,
  ContagemDeEstoque,
  type DomainError,
  err,
  ErroConflito,
  ErroNaoAutorizado,
  ErroNaoEncontrado,
  type Identificador,
  LancamentoDeContagem,
  ok,
  Quantidade,
  type Result,
} from "@erp/domain";

import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";

export interface EntradaContar {
  /**
   * Gerado na tela, um por lançamento.
   *
   * No fundo do depósito o Wi-Fi cai entre o servidor gravar e o celular saber
   * disso. Quem está contando toca de novo, e sem este identificador os 10 da
   * prateleira virariam 20.
   */
  readonly id: Identificador;
  readonly contagemId: Identificador;
  readonly produtoId: Identificador;
  /** Milésimos, na unidade abaixo. */
  readonly quantidade: bigint;
  /** A do produto ou a de uma embalagem dele. */
  readonly unidade: CodigoUnidade;
  readonly contadoEm: Date | undefined;
  readonly usuarioId: Identificador;
}

/**
 * Abrir uma contagem e ir contando (ADR-0038).
 *
 * Nada aqui diz a quem conta quanto o sistema esperava: quem lê "20" na tela
 * acha 20 na prateleira.
 */
export class ContarEstoque {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly relogio: Relogio,
    private readonly geradorId: GeradorId,
  ) {}

  /** Sem categoria, é a loja inteira. */
  async abrir(entrada: {
    readonly categoriaId: Identificador | undefined;
    readonly usuarioId: Identificador;
  }): Promise<Result<ContagemDeEstoque, DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const { categoriaId } = entrada;
      const categoria =
        categoriaId === undefined
          ? undefined
          : await repositorios.categorias.porId(categoriaId);

      if (categoriaId !== undefined && categoria === undefined) {
        return err(
          new ErroNaoEncontrado("CATEGORIA_NAO_ENCONTRADA", "Categoria não encontrada."),
        );
      }

      const contagem = ContagemDeEstoque.abrir({
        id: this.geradorId.proximo(),
        categoria: categoria && { id: categoria.id, nome: categoria.nome },
        abertaEm: this.relogio.agora(),
        abertaPorId: entrada.usuarioId,
      });

      // Duas da mesma coisa dividiriam a loja ao meio: cada pessoa contaria
      // numa, e as duas mostrariam falta de tudo.
      const abertas = await repositorios.contagens.abertas();
      if (
        abertas.some(
          (outra) => outra.categoria?.id.valor === contagem.categoria?.id.valor,
        )
      ) {
        return err(
          new ErroConflito(
            "CONTAGEM_JA_ABERTA",
            `Já existe uma contagem aberta: ${contagem.nome}. Continue nela.`,
          ),
        );
      }

      await repositorios.contagens.salvar(contagem);

      return ok(contagem);
    });
  }

  async contar(
    entrada: EntradaContar,
  ): Promise<Result<LancamentoDeContagem, DomainError>> {
    const informada = Quantidade.deMilesimos(entrada.quantidade, entrada.unidade);
    if (informada.isErr()) return err(informada.error);

    return this.unitOfWork.transacao(async (repositorios) => {
      const contagem = await repositorios.contagens.paraLancar(entrada.contagemId);
      if (contagem === undefined) return err(contagemNaoEncontrada());

      const gravado = await repositorios.contagens.lancamento(entrada.id);
      if (gravado !== undefined) {
        return repetido(gravado, entrada.produtoId, informada.unwrap());
      }

      const aberta = contagem.exigirAberta();
      if (aberta.isErr()) return err(aberta.error);

      const produto = await repositorios.produtos.porId(entrada.produtoId);
      if (produto === undefined) {
        return err(
          new ErroNaoEncontrado("PRODUTO_NAO_ENCONTRADO", "Produto não encontrado."),
        );
      }

      const daqui = contagem.exigirProduto(produto);
      if (daqui.isErr()) return err(daqui.error);

      const convertida = produto.converterParaUnidadeBase(informada.unwrap());
      if (convertida.isErr()) return err(convertida.error);

      const lancamento = LancamentoDeContagem.contar({
        id: entrada.id,
        contagemId: contagem.id,
        produtoId: produto.id,
        quantidade: convertida.unwrap(),
        informada: informada.unwrap(),
        contadoEm: entrada.contadoEm,
        registradoEm: this.relogio.agora(),
        usuarioId: entrada.usuarioId,
      });
      if (lancamento.isErr()) return err(lancamento.error);

      await repositorios.contagens.lancar([lancamento.unwrap()]);

      return lancamento;
    });
  }

  async desfazer(entrada: {
    readonly contagemId: Identificador;
    readonly lancamentoId: Identificador;
    readonly usuarioId: Identificador;
    /** Quem confere pode desfazer o que os outros contaram. */
    readonly deQualquerUm: boolean;
  }): Promise<Result<void, DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const contagem = await repositorios.contagens.paraLancar(entrada.contagemId);
      const lancamento = await repositorios.contagens.lancamento(entrada.lancamentoId);

      if (
        contagem === undefined ||
        lancamento?.tipo !== "CONTAGEM" ||
        !lancamento.contagemId.equals(contagem.id)
      ) {
        return err(
          new ErroNaoEncontrado(
            "LANCAMENTO_NAO_ENCONTRADO",
            "Lançamento não encontrado.",
          ),
        );
      }

      const aberta = contagem.exigirAberta();
      if (aberta.isErr()) return err(aberta.error);

      if (!entrada.deQualquerUm && !lancamento.usuarioId.equals(entrada.usuarioId)) {
        return err(
          new ErroNaoAutorizado(
            "LANCAMENTO_DE_OUTRO",
            "Só quem contou pode desfazer. Peça a essa pessoa ou ao gerente.",
          ),
        );
      }

      await repositorios.contagens.lancar([
        lancamento.anular({
          id: this.geradorId.proximo(),
          registradoEm: this.relogio.agora(),
          usuarioId: entrada.usuarioId,
        }),
      ]);

      return ok(undefined);
    });
  }
}

export function contagemNaoEncontrada(): ErroNaoEncontrado {
  return new ErroNaoEncontrado("CONTAGEM_NAO_ENCONTRADA", "Contagem não encontrada.");
}

/**
 * O mesmo identificador de novo: o envio chegou, e a resposta se perdeu no Wi-Fi.
 *
 * Igual, é a repetição, e já está feito. Diferente, a pessoa corrigiu o número
 * antes de mandar de novo: responder "ok" guardaria o errado e diria que não.
 */
function repetido(
  gravado: LancamentoDeContagem,
  produtoId: Identificador,
  informada: Quantidade,
): Result<LancamentoDeContagem, DomainError> {
  const antes = gravado.informada;

  if (
    gravado.produtoId.equals(produtoId) &&
    antes?.milesimos === informada.milesimos &&
    antes.unidade.codigo === informada.unidade.codigo
  ) {
    return ok(gravado);
  }

  return err(
    new ErroConflito(
      "LANCAMENTO_JA_REGISTRADO",
      "A quantidade anterior já tinha sido registrada. Confira a lista abaixo: se ela estiver errada, desfaça e conte de novo.",
    ),
  );
}
