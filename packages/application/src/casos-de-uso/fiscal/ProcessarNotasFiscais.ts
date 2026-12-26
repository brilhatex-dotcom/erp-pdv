import {
  DocumentoFiscal,
  type DomainError,
  err,
  ErroFiscal,
  type Identificador,
  montarNota,
  type NotaDeConsumidor,
  ok,
  type PassoFiscal,
  type Result,
} from "@erp/domain";

import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";
import type { Repositorios } from "../../portas/repositorios/Repositorios.js";
import type { ProvedorFiscal } from "../../portas/servicos/ProvedorFiscal.js";
import { contextoFiscal } from "./ConfigurarModuloFiscal.js";

const EVENTOS_POR_VEZ = 100;
const NOTAS_POR_VEZ = 100;
/** Bem mais do que a maior espera entre duas tentativas. */
const MAIOR_ESPERA_MS = 24 * 60 * 60 * 1000;

/** O que falar com o provedor, já gravado, antes de falar. */
interface Pedido {
  readonly passo: PassoFiscal;
  readonly documento: DocumentoFiscal;
  /** Só para `EMITIR`. */
  readonly nota?: NotaDeConsumidor | undefined;
}

/**
 * Leva as notas até o desfecho, sem que a venda espere por isso (ADR-0006).
 *
 * ### Duas transações por passo, e a conversa no meio
 *
 * A primeira grava que o pedido vai sair; a segunda, o que voltou. Falar com o
 * provedor **dentro** de uma transação seguraria o banco da loja pelo tempo da
 * internet dela.
 *
 * ### Uma execução por vez
 *
 * Quem chama garante isso: duas juntas pediriam a mesma nota ao mesmo tempo.
 */
export class ProcessarNotasFiscais {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly provedor: ProvedorFiscal,
    private readonly geradorId: GeradorId,
    private readonly relogio: Relogio,
    /** `AAAA-MM-DD` no calendário da loja. */
    private readonly diaDe: (instante: Date) => string,
  ) {}

  /**
   * Trata o que está na fila e devolve quando é preciso voltar.
   *
   * `semEsperar` ignora a espera entre tentativas: a internet acabou de voltar.
   */
  async executar(
    opcoes: { readonly semEsperar?: boolean } = {},
  ): Promise<Result<Date | undefined, DomainError>> {
    const abertos = await this.#abrirDocumentos();
    if (abertos.isErr()) return err(abertos.error);

    const agora = this.relogio.agora();
    const ate =
      opcoes.semEsperar === true ? new Date(agora.getTime() + MAIOR_ESPERA_MS) : agora;
    const fila = await this.unitOfWork.transacao(async ({ documentosFiscais }) =>
      ok(await documentosFiscais.aProcessar(ate, NOTAS_POR_VEZ)),
    );
    if (fila.isErr()) return err(fila.error);

    for (const id of fila.unwrap()) {
      const levado = await this.#levar(id);
      if (levado.isErr()) return err(levado.error);
    }

    return this.unitOfWork.transacao(async ({ documentosFiscais }) =>
      ok(await documentosFiscais.proximaTentativa()),
    );
  }

  /** Das vendas concluídas e canceladas desde a última vez. */
  async #abrirDocumentos(): Promise<Result<void, DomainError>> {
    for (;;) {
      const lote = await this.unitOfWork.transacao(async (repositorios) => {
        const eventos = await repositorios.outbox.pendentes(EVENTOS_POR_VEZ);
        if (eventos.length === 0) return ok(0);

        const agora = this.relogio.agora();
        const ligado = (await repositorios.configuracaoFiscal.atual())?.ativo ?? false;

        for (const evento of eventos) {
          if (evento.tipo === "VendaFinalizada" && ligado) {
            await this.#abrir(repositorios, evento.agregadoId, agora);
          } else if (evento.tipo === "VendaCancelada") {
            await acompanharCancelamento(repositorios, evento.agregadoId, agora);
          }
        }

        // Os outros tipos também: a fila é uma, e o que ninguém trata não pode
        // ficar para sempre na frente do que importa.
        await repositorios.outbox.entregar(eventos, agora);

        return ok(eventos.length);
      });

      if (lote.isErr()) return err(lote.error);
      if (lote.unwrap() < EVENTOS_POR_VEZ) return ok(undefined);
    }
  }

  async #abrir(
    repositorios: Repositorios,
    vendaId: Identificador,
    agora: Date,
  ): Promise<void> {
    const venda = await repositorios.vendas.porId(vendaId);
    if (venda === undefined) return;
    if ((await repositorios.documentosFiscais.porVenda(vendaId)) !== undefined) return;

    await repositorios.documentosFiscais.salvar(
      DocumentoFiscal.abrir(
        { id: this.geradorId.proximo(), vendaId, estacaoId: venda.estacaoId },
        agora,
      ),
    );
  }

  /** Passo a passo, até a nota terminar ou ter de esperar. */
  async #levar(id: Identificador): Promise<Result<void, DomainError>> {
    for (;;) {
      const preparado = await this.unitOfWork.transacao((repositorios) =>
        this.#preparar(repositorios, id),
      );
      if (preparado.isErr()) return err(preparado.error);

      const pedido = preparado.unwrap();
      if (pedido === undefined) return ok(undefined);

      const anotar = await this.#pedir(pedido);
      const gravado = await this.unitOfWork.transacao(async ({ documentosFiscais }) => {
        const documento = await documentosFiscais.porId(id);
        // Recomeçaram o treino no meio da conversa: a nota não existe mais.
        if (documento === undefined) return ok(false);

        const agora = this.relogio.agora();
        anotar(documento, agora);
        await documentosFiscais.salvar(documento);

        const { proximaTentativaEm } = documento;

        return ok(proximaTentativaEm !== undefined && proximaTentativaEm <= agora);
      });

      if (gravado.isErr()) return err(gravado.error);
      if (!gravado.unwrap()) return ok(undefined);
    }
  }

  async #preparar(
    repositorios: Repositorios,
    id: Identificador,
  ): Promise<Result<Pedido | undefined, DomainError>> {
    const { documentosFiscais } = repositorios;
    const documento = await documentosFiscais.porId(id);
    const passo = documento?.passo;
    if (documento === undefined || passo === undefined) return ok(undefined);
    if (passo !== "EMITIR") return ok({ passo, documento });

    const montada = await this.#montar(repositorios, documento);
    if (montada.isErr()) {
      documento.registrarFalha(montada.error, this.relogio.agora());
      await documentosFiscais.salvar(documento);

      return ok(undefined);
    }

    documento.iniciarEnvio(
      documento.numeracao ??
        (await documentosFiscais.reservarNumero(documento.estacaoId)),
    );
    await documentosFiscais.salvar(documento);

    return ok({ passo, documento, nota: montada.unwrap() });
  }

  async #montar(
    repositorios: Repositorios,
    documento: DocumentoFiscal,
  ): Promise<Result<NotaDeConsumidor, ErroFiscal>> {
    const contexto = await contextoFiscal(repositorios, this.diaDe(this.relogio.agora()));
    if (contexto.isErr()) {
      return err(new ErroFiscal("REJEICAO_CADASTRAL", contexto.error.mensagem));
    }

    const empresa = await repositorios.empresa.atual();
    const venda = await repositorios.vendas.porId(documento.vendaId);
    /* v8 ignore next 3 -- inalcançável: há chave estrangeira, e sem empresa não há contexto */
    if (empresa === undefined || venda === undefined) {
      return err(new ErroFiscal("REJEICAO_CADASTRAL", "Venda não encontrada."));
    }

    const ids = new Map(
      venda.itens.map((item) => [item.produtoId.valor, item.produtoId]),
    );
    const produtos = [];
    for (const produtoId of ids.values()) {
      const produto = await repositorios.produtos.porId(produtoId);
      /* v8 ignore else -- produto vendido nunca é apagado, só desativado */
      if (produto !== undefined) produtos.push(produto);
    }

    return montarNota({
      venda,
      empresa,
      produtos,
      cliente:
        venda.clienteId === undefined
          ? undefined
          : await repositorios.clientes.porId(venda.clienteId),
      perfis: await repositorios.perfisTributarios.listar(),
      contexto: contexto.unwrap(),
    });
  }

  /** Fala com o provedor e devolve como anotar a resposta. */
  async #pedir({
    passo,
    documento,
    nota,
  }: Pedido): Promise<(documento: DocumentoFiscal, agora: Date) => void> {
    const { id: referencia, justificativa } = documento;

    switch (passo) {
      case "EMITIR": {
        const retorno = await this.provedor.emitir({
          referencia,
          ...exigir(documento.numeracao),
          emitidaEm: this.relogio.agora(),
          nota: exigir(nota),
        });

        return (atual, agora) => {
          if (retorno.isErr()) atual.registrarFalha(retorno.error, agora);
          else atual.registrarRetorno(retorno.unwrap(), agora);
        };
      }

      case "CONSULTAR": {
        const retorno = await this.provedor.consultar(referencia);

        return (atual, agora) => {
          if (retorno.isErr()) {
            atual.registrarFalha(retorno.error, agora);
            return;
          }

          const encontrada = retorno.unwrap();
          if (encontrada === undefined) atual.registrarNaoEncontrada(agora);
          else atual.registrarRetorno(encontrada, agora);
        };
      }

      case "CANCELAR": {
        const retorno = await this.provedor.cancelar({
          referencia,
          chave: exigir(documento.chave),
          protocolo: exigir(documento.protocolo),
          justificativa,
        });

        return (atual, agora) => {
          if (retorno.isErr()) atual.registrarFalha(retorno.error, agora);
          else atual.registrarCancelamento(retorno.unwrap(), agora);
        };
      }

      case "INUTILIZAR": {
        const retorno = await this.provedor.inutilizar({
          referencia,
          ...exigir(documento.numeracao),
          justificativa,
        });

        return (atual, agora) => {
          if (retorno.isErr()) atual.registrarFalha(retorno.error, agora);
          else atual.registrarInutilizacao(retorno.unwrap(), agora);
        };
      }
    }
  }
}

async function acompanharCancelamento(
  repositorios: Repositorios,
  vendaId: Identificador,
  agora: Date,
): Promise<void> {
  const documento = await repositorios.documentosFiscais.porVenda(vendaId);
  const venda = await repositorios.vendas.porId(vendaId);
  if (documento === undefined || venda?.cancelamento === undefined) return;

  documento.acompanharCancelamento(venda.cancelamento.motivo, agora);
  await repositorios.documentosFiscais.salvar(documento);
}

/** O que o passo garante existir. Faltar é defeito nosso, não da loja. */
function exigir<T>(valor: T | undefined): T {
  /* v8 ignore next -- inalcançável: o passo só existe com o dado dele */
  if (valor === undefined) throw new Error("Passo fiscal sem o dado que ele exige.");

  return valor;
}
