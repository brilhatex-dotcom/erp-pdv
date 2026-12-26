import type { ItemConferido } from "@erp/application";
import {
  contagensDeEstoque,
  nomesDaContagem,
  produtosNaoContados,
  produtosParaContar,
  resultadoDaContagem,
} from "@erp/database";
import {
  type ContagemDeEstoque,
  contagemPorProduto,
  Dinheiro,
  ehCodigoUnidade,
  type Identificador,
  maioresPerdasPrimeiro,
  type ResumoDasDiferencas,
  resumirDiferencas,
  valorDaDiferenca,
} from "@erp/domain";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { Container } from "../composicao/container.js";
import {
  autenticadoTem,
  exigirAutenticacao,
  exigirPermissao,
} from "../http/autenticacao.js";
import {
  identificadorDaRota,
  identificadorValidado,
  identificadorValidadoOpcional,
  recusar,
  usuarioAutenticado,
  zInteiroNaoNegativo,
} from "../http/entrada.js";
import { responderErro } from "../http/erros.js";

/**
 * A contagem de estoque (ADR-0038).
 *
 * ### Duas permissões, dois grupos de rotas
 *
 * `estoque:inventario` conta; `estoque:confirmar_inventario` vê a diferença e
 * corrige o estoque. Nenhuma rota do primeiro grupo devolve saldo, esperado ou
 * diferença: contar às cegas é o que faz o número contado valer alguma coisa.
 */

const CAMINHO = "/api/estoque/contagens";

const CONTAGENS_NA_LISTA = 30;
/** O bastante para achar o último engano, sem descarregar a loja no celular. */
const LANCAMENTOS_NA_TELA = 30;
const NAO_CONTADOS_NA_TELA = 200;

const corpoAbertura = z.object({ categoriaId: z.uuid().optional() });
const corpoLancamento = z.object({
  id: z.uuid(),
  produtoId: z.uuid(),
  quantidade: zInteiroNaoNegativo,
  unidade: z.string().refine(ehCodigoUnidade),
  contadoEm: z.iso.datetime().optional(),
});
const consultaProdutos = z.object({ termo: z.string().max(120) });
const corpoRecontagem = z.object({ produtoId: z.uuid() });
const corpoAusentes = z.object({
  produtoIds: z.array(z.uuid()).min(1).max(NAO_CONTADOS_NA_TELA),
});
const corpoConfirmacao = z.object({ versao: z.number().int().min(0) });

export function rotasDeContagem(servidor: FastifyInstance, container: Container): void {
  const autenticado = exigirAutenticacao(container);
  const paraContar = {
    preHandler: [autenticado, exigirPermissao(container, "estoque:inventario")],
  };
  const paraConfirmar = {
    preHandler: [autenticado, exigirPermissao(container, "estoque:confirmar_inventario")],
  };
  const { contarEstoque, conferirContagem, encerrarContagem, leitura, prisma } =
    container;

  // ── Contar ───────────────────────────────────────────────────────────────

  servidor.get(CAMINHO, paraContar, async (_requisicao, resposta) =>
    resposta.send({ itens: await contagensDeEstoque(prisma, CONTAGENS_NA_LISTA) }),
  );

  servidor.post(CAMINHO, paraContar, async (requisicao, resposta) => {
    const entrada = corpoAbertura.safeParse(requisicao.body);
    if (!entrada.success) return recusar(resposta, "Escolha o que vai ser contado.");

    const aberta = await contarEstoque.abrir({
      categoriaId: identificadorValidadoOpcional(entrada.data.categoriaId),
      usuarioId: autor(requisicao),
    });
    if (aberta.isErr()) return responderErro(resposta, aberta.error);

    return resposta.status(201).send({ id: aberta.unwrap().id.valor });
  });

  servidor.get(`${CAMINHO}/:id`, paraContar, async (requisicao, resposta) => {
    const contagem = await daRota(requisicao);
    if (contagem === undefined) return naoEncontrada(resposta);

    const lancamentos = await leitura.contagens.lancamentos(contagem.id);
    const produtos = contagemPorProduto(lancamentos);
    const vigentes = new Set(
      produtos.flatMap((produto) => produto.lancamentos.map((atual) => atual.id.valor)),
    );
    const ultimos = lancamentos
      .filter((atual) => vigentes.has(atual.id.valor))
      .slice(-LANCAMENTOS_NA_TELA)
      .reverse();
    const aRecontar = produtos.filter((produto) => produto.lancamentos.length === 0);

    const nomes = await nomesDaContagem(prisma, {
      produtos: [...ultimos, ...aRecontar].map((atual) => atual.produtoId.valor),
      usuarios: ultimos.map((atual) => atual.usuarioId.valor),
    });
    const descricao = (id: Identificador): string | undefined =>
      nomes.produtos.get(id.valor)?.descricao;

    return resposta.send({
      ...cabecalho(contagem),
      produtosContados: produtos.length - aRecontar.length,
      aRecontar: aRecontar.map((atual) => descricao(atual.produtoId)),
      ultimos: ultimos.map((atual) => ({
        id: atual.id.valor,
        descricao: descricao(atual.produtoId),
        quantidade: atual.informada?.milesimos.toString(),
        unidade: atual.informada?.unidade.codigo,
        contadoEm: atual.contadoEm.toISOString(),
        quem: nomes.usuarios.get(atual.usuarioId.valor),
        meu: atual.usuarioId.equals(autor(requisicao)),
      })),
    });
  });

  servidor.get(`${CAMINHO}/:id/produtos`, paraContar, async (requisicao, resposta) => {
    const consulta = consultaProdutos.safeParse(requisicao.query);
    if (!consulta.success) return recusar(resposta, "Informe o código ou o nome.");
    const contagem = await daRota(requisicao);
    if (contagem === undefined) return naoEncontrada(resposta);

    const [achados, lancamentos] = await Promise.all([
      produtosParaContar(prisma, consulta.data.termo),
      leitura.contagens.lancamentos(contagem.id),
    ]);
    const jaContado = new Map(
      contagemPorProduto(lancamentos).map((produto) => [
        produto.produtoId.valor,
        produto.lancamentos,
      ]),
    );

    return resposta.send({
      ...achados,
      itens: achados.itens.map((item) => {
        const vigentes = jaContado.get(item.id) ?? [];

        return {
          ...item,
          // Para quem chega ao depósito saber que a prateleira já entrou — e não
          // contar tudo de novo por cima. É o que contaram, nunca o esperado.
          ...(vigentes.length === 0
            ? {}
            : {
                jaContado: vigentes
                  .reduce((soma, atual) => soma + (atual.quantidade?.milesimos ?? 0n), 0n)
                  .toString(),
              }),
        };
      }),
    });
  });

  servidor.post(
    `${CAMINHO}/:id/lancamentos`,
    paraContar,
    async (requisicao, resposta) => {
      const contagemId = identificadorDaRota(requisicao);
      const entrada = corpoLancamento.safeParse(requisicao.body);
      if (!entrada.success || contagemId === undefined) {
        return recusar(resposta, "Confira o produto e a quantidade.");
      }

      const { id, produtoId, quantidade, unidade, contadoEm } = entrada.data;
      const lancado = await contarEstoque.contar({
        id: identificadorValidado(id),
        contagemId,
        produtoId: identificadorValidado(produtoId),
        quantidade: BigInt(quantidade),
        unidade,
        contadoEm: contadoEm === undefined ? undefined : new Date(contadoEm),
        usuarioId: autor(requisicao),
      });
      if (lancado.isErr()) return responderErro(resposta, lancado.error);

      return resposta.status(201).send({ id });
    },
  );

  servidor.post(
    `${CAMINHO}/:id/lancamentos/:lancamento/anulacao`,
    paraContar,
    async (requisicao, resposta) => {
      const contagemId = identificadorDaRota(requisicao);
      const lancamentoId = identificadorDaRota(requisicao, "lancamento");
      if (contagemId === undefined || lancamentoId === undefined) {
        return recusar(resposta, "Lançamento inválido.");
      }

      return semConteudo(
        resposta,
        await contarEstoque.desfazer({
          contagemId,
          lancamentoId,
          usuarioId: autor(requisicao),
          deQualquerUm: await podeConfirmar(requisicao),
        }),
      );
    },
  );

  servidor.post(
    `${CAMINHO}/:id/cancelamento`,
    paraContar,
    async (requisicao, resposta) => {
      const contagemId = identificadorDaRota(requisicao);
      if (contagemId === undefined) return naoEncontrada(resposta);

      return semConteudo(
        resposta,
        await encerrarContagem.cancelar({
          contagemId,
          usuarioId: autor(requisicao),
          podeConfirmar: await podeConfirmar(requisicao),
        }),
      );
    },
  );

  // ── Conferir e confirmar ─────────────────────────────────────────────────

  servidor.get(
    `${CAMINHO}/:id/conferencia`,
    paraConfirmar,
    async (requisicao, resposta) => {
      const contagem = await daRota(requisicao);
      if (contagem === undefined) return naoEncontrada(resposta);

      const { versao, itens, aRecontar } = await conferirContagem.conferir(contagem.id);
      const [naoContados, estacoes, comCusto] = await Promise.all([
        produtosNaoContados(prisma, {
          categoriaId: contagem.categoria?.id.valor,
          contados: [...itens.map((item) => item.produto), ...aRecontar].map(
            (produto) => produto.id.valor,
          ),
          limite: NAO_CONTADOS_NA_TELA,
        }),
        leitura.estacoes.todas(),
        podeVerCusto(requisicao),
      ]);
      const agora = new Date();

      return resposta.send({
        ...cabecalho(contagem),
        versao,
        ...apresentarDiferencas(itens.flatMap(conferido), comCusto),
        duvidas: itens.flatMap(emDuvida),
        aRecontar: aRecontar.map((produto) => produto.descricao),
        naoContados,
        caixasSemSinal: estacoes
          .filter((estacao) => estacao.semSinal(agora))
          .map((estacao) => ({
            nome: estacao.nome,
            vistaEm: estacao.vistaEm?.toISOString(),
          })),
      });
    },
  );

  servidor.get(
    `${CAMINHO}/:id/resultado`,
    paraConfirmar,
    async (requisicao, resposta) => {
      const contagem = await daRota(requisicao);
      if (contagem === undefined) return naoEncontrada(resposta);

      const itens = await resultadoDaContagem(prisma, contagem.id.valor);
      const comparados = itens.map((item) => {
        const diferenca = item.contado - item.esperado;
        const custo =
          item.custo === undefined ? undefined : Dinheiro.deCentavos(item.custo).unwrap();

        return { ...item, diferenca, valor: valorDaDiferenca(diferenca, custo) };
      });

      return resposta.send({
        ...cabecalho(contagem),
        ...apresentarDiferencas(comparados, await podeVerCusto(requisicao)),
      });
    },
  );

  servidor.post(
    `${CAMINHO}/:id/recontagens`,
    paraConfirmar,
    async (requisicao, resposta) => {
      const contagemId = identificadorDaRota(requisicao);
      const entrada = corpoRecontagem.safeParse(requisicao.body);
      if (!entrada.success || contagemId === undefined) {
        return recusar(resposta, "Escolha o produto a recontar.");
      }

      return semConteudo(
        resposta,
        await conferirContagem.recontar({
          contagemId,
          produtoId: identificadorValidado(entrada.data.produtoId),
          usuarioId: autor(requisicao),
        }),
      );
    },
  );

  servidor.post(
    `${CAMINHO}/:id/ausentes`,
    paraConfirmar,
    async (requisicao, resposta) => {
      const contagemId = identificadorDaRota(requisicao);
      const entrada = corpoAusentes.safeParse(requisicao.body);
      if (!entrada.success || contagemId === undefined) {
        return recusar(resposta, "Escolha os produtos que não existem mais.");
      }

      return semConteudo(
        resposta,
        await conferirContagem.darPorAusentes({
          contagemId,
          produtoIds: entrada.data.produtoIds.map(identificadorValidado),
          usuarioId: autor(requisicao),
        }),
      );
    },
  );

  servidor.post(
    `${CAMINHO}/:id/confirmacao`,
    paraConfirmar,
    async (requisicao, resposta) => {
      const contagemId = identificadorDaRota(requisicao);
      const entrada = corpoConfirmacao.safeParse(requisicao.body);
      if (!entrada.success || contagemId === undefined) {
        return recusar(resposta, "Confira a contagem antes de confirmar.");
      }

      const confirmada = await encerrarContagem.confirmar({
        contagemId,
        versao: entrada.data.versao,
        usuarioId: autor(requisicao),
      });
      if (confirmada.isErr()) return responderErro(resposta, confirmada.error);

      return resposta.send(confirmada.unwrap());
    },
  );

  // ── Auxiliares ───────────────────────────────────────────────────────────

  async function daRota(
    requisicao: FastifyRequest,
  ): Promise<ContagemDeEstoque | undefined> {
    const id = identificadorDaRota(requisicao);
    return id === undefined ? undefined : leitura.contagens.porId(id);
  }

  function podeConfirmar(requisicao: FastifyRequest): Promise<boolean> {
    return autenticadoTem(container, requisicao, "estoque:confirmar_inventario");
  }

  function podeVerCusto(requisicao: FastifyRequest): Promise<boolean> {
    return autenticadoTem(container, requisicao, "produto:ver_custo");
  }
}

/** Um produto comparado, venha da conferência ou do que ficou guardado. */
interface Comparado {
  readonly produtoId: string;
  readonly sku: string;
  readonly descricao: string;
  readonly unidade: string;
  readonly contado: bigint;
  readonly esperado: bigint;
  readonly diferenca: bigint;
  readonly valor: Dinheiro | undefined;
}

function identificado({ produto }: ItemConferido) {
  return {
    produtoId: produto.id.valor,
    sku: produto.sku,
    descricao: produto.descricao,
    unidade: produto.unidade,
  };
}

function conferido(item: ItemConferido): readonly Comparado[] {
  const { resultado, valor } = item;
  if (resultado.situacao !== "CONFERIDO") return [];

  const { contado, esperado, diferenca } = resultado;
  return [{ ...identificado(item), contado, esperado, diferenca, valor }];
}

function emDuvida(item: ItemConferido) {
  const { resultado } = item;
  if (resultado.situacao !== "RECONTAR") return [];

  return [
    {
      ...identificado(item),
      contado: resultado.contado.toString(),
      motivo: resultado.motivo,
    },
  ];
}

function apresentarDiferencas(itens: readonly Comparado[], comCusto: boolean) {
  const resumo = resumirDiferencas(itens);

  return {
    conferidos: itens.length,
    comDiferenca: resumo.comDiferenca,
    ...(comCusto ? { valores: apresentarValores(resumo) } : {}),
    // Os que bateram são só um número: ninguém confere uma lista do que está certo.
    diferencas: itens
      .filter((item) => item.diferenca !== 0n)
      .sort(maioresPerdasPrimeiro)
      .map(({ contado, esperado, diferenca, valor, ...produto }) => ({
        produtoId: produto.produtoId,
        sku: produto.sku,
        descricao: produto.descricao,
        unidade: produto.unidade,
        contado: contado.toString(),
        esperado: esperado.toString(),
        diferenca: diferenca.toString(),
        ...(comCusto && valor !== undefined ? { valor: valor.centavos.toString() } : {}),
      })),
  };
}

function apresentarValores({ falta, sobra, semCusto }: ResumoDasDiferencas) {
  return {
    falta: falta.centavos.toString(),
    sobra: sobra.centavos.toString(),
    semCusto,
  };
}

function cabecalho(contagem: ContagemDeEstoque) {
  return {
    id: contagem.id.valor,
    nome: contagem.nome,
    situacao: contagem.situacao,
    abertaEm: contagem.abertaEm.toISOString(),
    encerradaEm: contagem.encerramento?.em.toISOString(),
  };
}

function autor(requisicao: FastifyRequest): Identificador {
  const usuarioId = usuarioAutenticado(requisicao);
  /* v8 ignore next -- inalcançável: toda rota daqui passa pelo `preHandler` */
  if (usuarioId === undefined) throw new Error("rota de contagem sem autenticação");

  return usuarioId;
}

function naoEncontrada(resposta: FastifyReply): FastifyReply {
  return resposta.status(404).send({
    erro: { codigo: "CONTAGEM_NAO_ENCONTRADA", mensagem: "Contagem não encontrada." },
  });
}

async function semConteudo(
  resposta: FastifyReply,
  resultado: Awaited<ReturnType<Container["contarEstoque"]["desfazer"]>>,
): Promise<void> {
  if (resultado.isErr()) await responderErro(resposta, resultado.error);
  else await resposta.status(204).send();
}
