import { type NotaFiscalNaLista, notaDaVenda, notasDaEstacao } from "@erp/database";
import { type DocumentoFiscal, faltasParaANota } from "@erp/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { Container } from "../composicao/container.js";
import type { EmissorDeNotas } from "../fiscal/EmissorDeNotas.js";
import { exigirAutenticacao, exigirPermissao } from "../http/autenticacao.js";
import {
  identificadorDaRota,
  identificadorValidado,
  recusar,
  usuarioAutenticado,
} from "../http/entrada.js";
import { responderErro } from "../http/erros.js";
import { diaCivil } from "../http/periodo.js";

const NOTAS_NA_TELA = 20;

const consultaNotas = z.object({ estacaoId: z.uuid() });
const corpoInternet = z.object({ ligada: z.boolean() });
const corpoCorrecao = z.object({
  correcoes: z
    .array(z.object({ produtoId: z.uuid(), ncm: z.string().trim().min(1).max(20) }))
    .min(1)
    .max(100),
});

/**
 * As notas do caixa (ADR-0040). Por enquanto só existem no treinamento, e por
 * isso só o servidor dele registra estas rotas.
 *
 * Nenhuma rota emite: a venda concluída entra na fila, e o emissor a leva.
 */
export function rotasDeNotas(
  servidor: FastifyInstance,
  container: Container,
  notas: NonNullable<Container["notasFiscais"]>,
  emissor: EmissorDeNotas,
): void {
  const { prisma, leitura } = container;
  const autenticado = exigirAutenticacao(container);
  const doCaixa = {
    preHandler: [autenticado, exigirPermissao(container, "fiscal:emitir")],
  };

  servidor.get("/api/fiscal/notas", doCaixa, async (requisicao, resposta) => {
    const consulta = consultaNotas.safeParse(requisicao.query);
    if (!consulta.success) return recusar(resposta, "Consulta inválida.");

    return resposta.send({
      internetLigada: notas.provedor.internetLigada,
      itens: (await notasDaEstacao(prisma, consulta.data.estacaoId, NOTAS_NA_TELA)).map(
        apresentar,
      ),
    });
  });

  /** Sem nota ainda, responde vazio: a venda acabou de entrar na fila. */
  servidor.get(
    "/api/fiscal/notas/da-venda/:id",
    doCaixa,
    async (requisicao, resposta) => {
      const vendaId = identificadorDaRota(requisicao);
      if (vendaId === undefined) return recusar(resposta, "Venda inválida.");

      const nota = await notaDaVenda(prisma, vendaId.valor);

      return resposta.send({ nota: nota === undefined ? undefined : apresentar(nota) });
    },
  );

  /** Os produtos da nota, com o NCM de cada um e o que falta: para corrigir. */
  servidor.get(
    "/api/fiscal/notas/:id/produtos",
    doCaixa,
    async (requisicao, resposta) => {
      const id = identificadorDaRota(requisicao);
      if (id === undefined) return recusar(resposta, "Nota inválida.");

      const documento = await leitura.documentosFiscais.porId(id);
      if (documento === undefined) return naoEncontrada(resposta);

      return resposta.send({ itens: await produtosDaNota(documento) });
    },
  );

  servidor.post(
    "/api/fiscal/notas/:id/reenviar",
    doCaixa,
    async (requisicao, resposta) => {
      const id = identificadorDaRota(requisicao);
      if (id === undefined) return recusar(resposta, "Nota inválida.");

      const reenviada = await notas.reenviar.executar(id);
      if (reenviada.isErr()) return responderErro(resposta, reenviada.error);

      return resposta.status(204).send();
    },
  );

  /**
   * Corrige o NCM dos produtos e manda a nota de novo.
   *
   * A correção é do **produto**: a próxima venda dele já sai certa. Por isso
   * pede a permissão de editar produto, e não a de emitir.
   */
  servidor.post(
    "/api/fiscal/notas/:id/corrigir",
    { preHandler: [autenticado, exigirPermissao(container, "produto:editar")] },
    async (requisicao, resposta) => {
      const id = identificadorDaRota(requisicao);
      if (id === undefined) return recusar(resposta, "Nota inválida.");

      const entrada = corpoCorrecao.safeParse(requisicao.body);
      if (!entrada.success) return recusar(resposta, "Digite o NCM do produto.");

      const usuarioId = usuarioAutenticado(requisicao);
      /* v8 ignore next -- inalcançável: o preHandler garante o autenticado */
      if (usuarioId === undefined) return resposta.status(401).send();

      const documento = await leitura.documentosFiscais.porId(id);
      if (documento === undefined) return naoEncontrada(resposta);

      const daNota = new Set((await produtosDaNota(documento)).map(({ id }) => id));
      const { correcoes } = entrada.data;
      if (correcoes.some(({ produtoId }) => !daNota.has(produtoId))) {
        return recusar(resposta, "Este produto não está nesta nota.");
      }

      for (const { produtoId, ncm } of correcoes) {
        const corrigido = await container.classificarProdutos.executar({
          produtoIds: [identificadorValidado(produtoId)],
          ncm,
          usuarioId,
        });
        if (corrigido.isErr()) return responderErro(resposta, corrigido.error);
      }

      const reenviada = await notas.reenviar.executar(id);
      if (reenviada.isErr()) return responderErro(resposta, reenviada.error);

      return resposta.status(204).send();
    },
  );

  /** O botão que faz a loja de treino ficar sem internet, e voltar. */
  servidor.put("/api/fiscal/internet", doCaixa, async (requisicao, resposta) => {
    const entrada = corpoInternet.safeParse(requisicao.body);
    if (!entrada.success) return recusar(resposta, "Diga se é para ligar ou desligar.");

    notas.provedor.internetLigada = entrada.data.ligada;
    // Voltou: o que esperava vai agora, e a tela já mostra o resultado.
    if (entrada.data.ligada) await emissor.acordar({ semEsperar: true });

    return resposta.status(204).send();
  });

  async function produtosDaNota(documento: DocumentoFiscal) {
    const venda = await leitura.vendas.porId(documento.vendaId);
    const ids = new Map(
      (venda?.itens ?? []).map((item) => [item.produtoId.valor, item.produtoId]),
    );
    const [achados, perfis, { contexto }] = await Promise.all([
      Promise.all([...ids.values()].map((id) => leitura.produtos.porId(id))),
      leitura.perfisTributarios.listar(),
      container.obterSituacaoFiscal.executar(
        diaCivil(container.relogio.agora(), container.ambiente.FUSO_HORARIO),
      ),
    ]);
    const produtos = achados.flatMap((produto) => produto ?? []);
    const comFalta = new Set(
      (contexto === undefined ? [] : faltasParaANota({ produtos, perfis, contexto })).map(
        (falta) => falta.produtoId.valor,
      ),
    );

    return produtos.map((produto) => ({
      id: produto.id.valor,
      descricao: produto.descricao,
      ncm: produto.ncm?.formatar(),
      incompleto: comFalta.has(produto.id.valor),
    }));
  }
}

function naoEncontrada(resposta: Parameters<typeof recusar>[0]) {
  return resposta
    .status(404)
    .send({ erro: { codigo: "NOTA_NAO_ENCONTRADA", mensagem: "Nota não encontrada." } });
}

function apresentar(nota: NotaFiscalNaLista) {
  return { ...nota, criadaEm: nota.criadaEm.toISOString() };
}
