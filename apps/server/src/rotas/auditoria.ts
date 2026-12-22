import { registrosDeAuditoria } from "@erp/database";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { Container } from "../composicao/container.js";
import { exigirAutenticacao, exigirPermissao } from "../http/autenticacao.js";
import { recusar } from "../http/entrada.js";
import { consultaPeriodo, interpretarPeriodo } from "../http/periodo.js";

/**
 * O que foi feito, por quem e com a liberação de quem.
 *
 * Exige `auditoria:consultar`, do gerente: a lista mostra os descontos e os
 * cancelamentos de cada operador, e quem pode lê-la pode cobrar por eles.
 */

const consulta = consultaPeriodo.extend({
  acao: z
    .string()
    .regex(/^[A-Z_]{3,40}$/)
    .optional(),
  usuarioId: z.uuid().optional(),
  limite: z.coerce.number().int().min(1).max(200).optional(),
});

export function rotasDeAuditoria(servidor: FastifyInstance, container: Container): void {
  servidor.get(
    "/api/auditoria",
    {
      preHandler: [
        exigirAutenticacao(container),
        exigirPermissao(container, "auditoria:consultar"),
      ],
    },
    async (requisicao, resposta) => {
      const entrada = consulta.safeParse(requisicao.query);
      if (!entrada.success) return recusar(resposta, "Filtro inválido.");

      // O padrão é **hoje**: ninguém abre a auditoria querendo o ano inteiro,
      // e a consulta sem filtro numa loja com dois anos de uso seria lenta.
      const periodo = interpretarPeriodo(
        entrada.data,
        container.relogio.agora(),
        container.ambiente.FUSO_HORARIO,
      );
      if (periodo === undefined) {
        return recusar(
          resposta,
          "Confira as datas: a primeira vem antes da última, e o limite é um ano.",
        );
      }

      const registros = await registrosDeAuditoria(container.prisma, {
        de: periodo.de,
        ate: periodo.ate,
        acao: entrada.data.acao,
        usuarioId: entrada.data.usuarioId,
        limite: entrada.data.limite,
      });

      return resposta.send({ registros });
    },
  );
}
