import { relatorioDeMargem, relatorioDeVendas } from "@erp/database";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import type { Container } from "../composicao/container.js";
import { exigirAutenticacao, exigirPermissao } from "../http/autenticacao.js";
import { consultaPeriodo, interpretarPeriodo, type Periodo } from "../http/periodo.js";

/**
 * Relatórios da retaguarda.
 *
 * Vendas e margem são **rotas separadas** porque são segredos diferentes. O
 * supervisor confere o faturamento do turno; quanto a loja paga pela mercadoria
 * é informação que muitos donos não dividem nem com o gerente. Uma rota só, com
 * o custo omitido conforme a permissão, deixaria a proteção dependendo de alguém
 * lembrar de apagar um campo.
 */
export function rotasDeRelatorios(servidor: FastifyInstance, container: Container): void {
  const autenticado = exigirAutenticacao(container);
  const fuso = container.ambiente.FUSO_HORARIO;

  const periodoDe = (requisicao: FastifyRequest): Periodo | undefined => {
    const entrada = consultaPeriodo.safeParse(requisicao.query);

    return entrada.success
      ? interpretarPeriodo(entrada.data, container.relogio.agora(), fuso)
      : undefined;
  };

  servidor.get(
    "/api/relatorios/vendas",
    { preHandler: [autenticado, exigirPermissao(container, "relatorio:vendas")] },
    async (requisicao, resposta) => {
      const periodo = periodoDe(requisicao);
      if (periodo === undefined) return recusar(resposta);

      const { de, ate, primeiroDia, ultimoDia } = periodo;
      const relatorio = await relatorioDeVendas(container.prisma, { de, ate, fuso });

      return resposta.send({ de: primeiroDia, ate: ultimoDia, ...relatorio });
    },
  );

  servidor.get(
    "/api/relatorios/margem",
    { preHandler: [autenticado, exigirPermissao(container, "relatorio:margem")] },
    async (requisicao, resposta) => {
      const periodo = periodoDe(requisicao);
      if (periodo === undefined) return recusar(resposta);

      const { de, ate, primeiroDia, ultimoDia } = periodo;
      const relatorio = await relatorioDeMargem(container.prisma, { de, ate, fuso });

      return resposta.send({ de: primeiroDia, ate: ultimoDia, ...relatorio });
    },
  );
}

function recusar(resposta: FastifyReply) {
  return resposta.status(400).send({
    erro: {
      codigo: "PERIODO_INVALIDO",
      mensagem: "Confira as datas: a primeira vem antes da última, e o limite é um ano.",
    },
  });
}
