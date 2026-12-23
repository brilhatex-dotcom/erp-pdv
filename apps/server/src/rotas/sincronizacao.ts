import { catalogoParaReplica } from "@erp/database";
import {
  type CodigoFormaPagamento,
  Dinheiro,
  ehCodigoFormaPagamento,
  type Quantidade,
} from "@erp/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { Container } from "../composicao/container.js";
import { exigirAgente } from "../http/agente.js";
import {
  identificadorValidado,
  identificadorValidadoOpcional,
  interpretarQuantidade,
  recusar,
  zInteiroNaoNegativo,
  zInteiroPositivo,
  zQuantidadeNoFio,
} from "../http/entrada.js";
import { responderErro } from "../http/erros.js";

/**
 * O que o Agente Local troca com o servidor da loja (ADR-0030): baixa o
 * catálogo enquanto há servidor e entrega as vendas que registrou sem ele.
 *
 * Só da loja, nunca do treino: a venda de treino não chega à fila do Agente
 * (ADR-0026).
 *
 * ### Reenviar não pode duplicar
 *
 * A resposta desta rota pode se perder na rede **depois** de a venda ter sido
 * gravada. A estação, sem receber confirmação, reenvia. A `chave` é o
 * identificador que ela gerou antes de qualquer ida ao servidor, gravada na
 * mesma transação da venda (`ImportarVendaOffline`).
 *
 * ### O operador e o preço vêm no corpo
 *
 * Quem chama é o Agente, com credencial própria, e não um operador logado: a
 * venda leva quem a fez e quanto cobrou, como estavam na hora. O preço vem do
 * catálogo replicado que o Agente guarda — a tela nunca o informa.
 */

const corpoImportacao = z.object({
  /** Identificador gerado na estação. */
  chave: z.string().min(8).max(64),
  estacaoId: z.uuid(),
  operadorId: z.uuid(),
  registradaEm: z.iso.datetime(),
  continuaDe: z.uuid().optional(),
  itens: z
    .array(
      z.object({
        codigo: z.string().min(1).max(60),
        produtoId: z.uuid().optional(),
        quantidade: zQuantidadeNoFio.optional(),
        precoUnitario: zInteiroNaoNegativo.optional(),
      }),
    )
    .min(1),
  pagamentos: z
    .array(
      z.object({
        forma: z.string().min(1).max(30),
        valor: zInteiroPositivo,
        parcelas: z.number().int().positive().max(36).optional(),
      }),
    )
    .min(1),
});

export function rotasDeSincronizacao(
  servidor: FastifyInstance,
  container: Container,
): void {
  const doAgente = { preHandler: [exigirAgente(container)] };

  /**
   * O catálogo que a estação replica para vender sem servidor.
   *
   * Só o Agente baixa: a resposta é a tabela de preços inteira da loja. Vem
   * inteira, e não o que mudou — com 50 mil produtos são poucos megabytes na
   * rede local, e a réplica substituída de uma vez não tem estado
   * intermediário para dar errado.
   *
   * O formato da etiqueta de balança vai junto: sem ele, a loja que mudou o
   * formato cobraria outro peso justamente quando está sem servidor.
   */
  servidor.get("/api/catalogo/replica", doAgente, async (_requisicao, resposta) => {
    const [catalogo, { configuracao }] = await Promise.all([
      catalogoParaReplica(container.prisma, container.relogio.agora()),
      container.obterConfiguracao.executar(),
    ]);

    return resposta.send({ ...catalogo, layoutBalanca: configuracao.layoutBalanca });
  });

  servidor.post("/api/sincronizacao/vendas", doAgente, async (requisicao, resposta) => {
    const entrada = corpoImportacao.safeParse(requisicao.body);
    if (!entrada.success) return recusar(resposta, "Venda offline malformada.");

    const dados = entrada.data;

    const itens = interpretarItens(dados.itens);
    if (itens === "INVALIDA") return recusar(resposta, "Quantidade inválida.");

    const pagamentos = interpretarPagamentos(dados.pagamentos);
    if (pagamentos === "INVALIDA") {
      return recusar(resposta, "Forma de pagamento não reconhecida.");
    }

    const importada = await container.importarVendaOffline.executar({
      chave: dados.chave,
      estacaoId: identificadorValidado(dados.estacaoId),
      operadorId: identificadorValidado(dados.operadorId),
      registradaEm: new Date(dados.registradaEm),
      continuaDe: identificadorValidadoOpcional(dados.continuaDe),
      itens,
      pagamentos,
    });

    if (importada.isErr()) {
      // A tela já mostrou "venda concluída" há tempo: o rastro da recusa só
      // existe aqui e no log do Agente.
      requisicao.log.warn(
        { chave: dados.chave, codigo: importada.error.codigo },
        "venda sem conexão não entrou",
      );
      return responderErro(resposta, importada.error);
    }

    const { vendaId, jaExistia } = importada.unwrap();

    return resposta
      .status(jaExistia ? 200 : 201)
      .send({ jaExistia, vendaId: vendaId.valor });
  });
}

function interpretarItens(brutos: z.infer<typeof corpoImportacao>["itens"]) {
  const itens = [];

  for (const bruto of brutos) {
    const quantidade: Quantidade | undefined | "INVALIDA" = interpretarQuantidade(
      bruto.quantidade,
    );
    if (quantidade === "INVALIDA") return "INVALIDA";

    itens.push({
      codigo: bruto.codigo,
      produtoId: identificadorValidadoOpcional(bruto.produtoId),
      quantidade,
      precoCobrado:
        bruto.precoUnitario === undefined ? undefined : dinheiro(bruto.precoUnitario),
    });
  }

  return itens;
}

function interpretarPagamentos(brutos: z.infer<typeof corpoImportacao>["pagamentos"]) {
  const pagamentos: {
    readonly forma: CodigoFormaPagamento;
    readonly valor: Dinheiro;
    readonly parcelas: number | undefined;
  }[] = [];

  for (const { forma, valor, parcelas } of brutos) {
    if (!ehCodigoFormaPagamento(forma)) return "INVALIDA";
    pagamentos.push({ forma, valor: dinheiro(valor), parcelas });
  }

  return pagamentos;
}

/** O esquema já só deixou passar inteiro dentro do limite. */
function dinheiro(centavos: string): Dinheiro {
  return Dinheiro.deCentavos(BigInt(centavos)).unwrap();
}
