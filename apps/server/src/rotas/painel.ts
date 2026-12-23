import { copiasPedemAtencao } from "@erp/application";
import {
  caixasAbertos,
  contasDoDia,
  estoquePedindoAtencao,
  painelDeVendas,
  relatorioDeMargem,
} from "@erp/database";
import type { FastifyInstance } from "fastify";

import type { Container } from "../composicao/container.js";
import {
  autenticadoTem,
  exigirAutenticacao,
  exigirPermissao,
} from "../http/autenticacao.js";
import { diaCivil, periodosDoPainel } from "../http/periodo.js";

/**
 * O painel de abertura da retaguarda.
 *
 * ### Uma rota, e cada parte só é consultada por quem pode vê-la
 *
 * O lucro e as contas não são calculados e depois apagados da resposta: sem a
 * permissão, a consulta **não roda**. É a diferença entre esquecer uma linha e
 * vazar a margem da loja, e esquecer uma linha e faltar um quadro na tela.
 *
 * ### Aviso é código e número, sem frase
 *
 * Quem escreve a frase e sabe para que tela levar é a retaguarda.
 */

export type TipoDeAviso =
  | "COPIA_DE_SEGURANCA"
  | "PAGAR_VENCIDAS"
  | "PAGAR_HOJE"
  | "RECEBER_VENCIDAS"
  | "CAIXA_DE_OUTRO_DIA"
  | "ESTOQUE_NEGATIVO"
  | "ESTOQUE_ABAIXO_DO_MINIMO";

interface Aviso {
  readonly tipo: TipoDeAviso;
  readonly quantidade: number;
  /** Centavos, como texto. Só nos avisos de conta. */
  readonly total?: string;
}

export function rotasDePainel(servidor: FastifyInstance, container: Container): void {
  const autenticado = exigirAutenticacao(container);
  const { prisma } = container;
  const fuso = container.ambiente.FUSO_HORARIO;

  servidor.get(
    "/api/painel",
    { preHandler: [autenticado, exigirPermissao(container, "relatorio:vendas")] },
    async (requisicao, resposta) => {
      const agora = container.relogio.agora();
      const hoje = diaCivil(agora, fuso);
      const periodos = periodosDoPainel(agora, fuso);

      const [veMargem, veContas, veCopias] = await Promise.all([
        autenticadoTem(container, requisicao, "relatorio:margem"),
        autenticadoTem(container, requisicao, "financeiro:ver"),
        autenticadoTem(container, requisicao, "backup:executar"),
      ]);

      const [vendas, margem, abertos, estoque, contas, copiaRuim] = await Promise.all([
        painelDeVendas(prisma, periodos),
        veMargem ? relatorioDeMargem(prisma, { ...periodos.hoje, fuso }) : undefined,
        caixasAbertos(prisma),
        estoquePedindoAtencao(prisma),
        veContas ? contasDoDia(prisma, hoje) : [],
        veCopias ? copiasComProblema(container, agora) : false,
      ]);

      const caixas = abertos.map((caixa) => ({
        ...caixa,
        deOutroDia: diaCivil(caixa.abertaEm, fuso) !== hoje,
      }));
      const contasDe = (tipo: "PAGAR" | "RECEBER") =>
        contas.find((conta) => conta.tipo === tipo);

      // Do que custa mais caro ignorar para o que pode esperar a tarde.
      const avisos: readonly Aviso[] = [
        { tipo: "COPIA_DE_SEGURANCA", quantidade: copiaRuim ? 1 : 0 },
        { tipo: "PAGAR_VENCIDAS", ...(contasDe("PAGAR")?.vencidas ?? NENHUMA) },
        { tipo: "PAGAR_HOJE", ...(contasDe("PAGAR")?.vencemHoje ?? NENHUMA) },
        { tipo: "RECEBER_VENCIDAS", ...(contasDe("RECEBER")?.vencidas ?? NENHUMA) },
        {
          tipo: "CAIXA_DE_OUTRO_DIA",
          quantidade: caixas.filter((caixa) => caixa.deOutroDia).length,
        },
        { tipo: "ESTOQUE_NEGATIVO", quantidade: estoque.negativos },
        { tipo: "ESTOQUE_ABAIXO_DO_MINIMO", quantidade: estoque.abaixoDoMinimo },
      ];

      return resposta.send({
        hoje,
        atualizadoEm: agora,
        vendas,
        lucroDeHoje: margem?.resumo,
        caixasAbertos: caixas,
        avisos: avisos.filter((aviso) => aviso.quantidade > 0),
      });
    },
  );
}

const NENHUMA = { quantidade: 0 } as const;

/**
 * Cópia ausente, falha ou pasta que não abre: para o dono é a mesma notícia, e a
 * tela de cópias explica qual das três é.
 */
async function copiasComProblema(container: Container, agora: Date): Promise<boolean> {
  if (container.copias === undefined) return true;

  const situacao = await container.copias.consultar.executar();
  if (situacao.isErr()) return true;

  const ligadoDesde = new Date(agora.getTime() - process.uptime() * 1000);

  return copiasPedemAtencao(situacao.value, agora, ligadoDesde);
}
