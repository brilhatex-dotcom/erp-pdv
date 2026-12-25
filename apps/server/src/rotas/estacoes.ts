import type { CodigoOferecido } from "@erp/application";
import { ErroNaoEncontrado, ErroRegraNegocio, type EstacaoDeCaixa } from "@erp/domain";
import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { hostname, networkInterfaces } from "node:os";
import { z } from "zod";

import type { Container } from "../composicao/container.js";
import { exigirAutenticacao, exigirPermissao } from "../http/autenticacao.js";
import { identificadorDaRota, recusar, usuarioAutenticado } from "../http/entrada.js";
import { responderErro } from "../http/erros.js";

/**
 * Os outros computadores de caixa: ligar, trocar e desligar (ADR-0036).
 *
 * Quem administra usuários administra também os computadores: nos dois casos é
 * dar a alguém um caminho para dentro da loja.
 *
 * Só da loja, nunca do treino — um caixa ligado a um banco de mentira venderia
 * de mentira.
 */

/** O que se digita no navegador do outro computador para baixar o instalador. */
export const CAMINHO_DO_INSTALADOR = "/caixa";

/** O mínimo que o Agente aceita ao subir (`apps/agente/src/configuracao.ts`). */
const TAMANHO_MINIMO_SEGREDO = 16;

const corpoNovo = z.object({ nome: z.string().max(200) });
const corpoLigacao = z.object({ codigo: z.string().max(40) });

export function rotasDeEstacoes(servidor: FastifyInstance, container: Container): void {
  const deAdministrador = {
    preHandler: [
      exigirAutenticacao(container),
      exigirPermissao(container, "usuario:criar"),
    ],
  };
  const { ligarEstacao, ambiente } = container;

  servidor.get("/api/estacoes", deAdministrador, async (_requisicao, resposta) => {
    const [estacoes, instalador] = await Promise.all([
      container.leitura.estacoes.todas(),
      tamanhoDoInstalador(ambiente.INSTALADOR_DO_CAIXA),
    ]);

    return resposta.send({
      servidor: { nome: hostname(), enderecos: enderecosNaRede(), porta: ambiente.PORTA },
      instalador: instalador === undefined ? undefined : CAMINHO_DO_INSTALADOR,
      estacoes: estacoes.map(apresentar),
    });
  });

  servidor.post("/api/estacoes", deAdministrador, async (requisicao, resposta) => {
    const entrada = corpoNovo.safeParse(requisicao.body);
    if (!entrada.success) return recusar(resposta, "Dê um nome ao caixa.");

    const usuarioId = usuarioAutenticado(requisicao);
    /* v8 ignore next -- inalcançável: o preHandler garante o autenticado */
    if (usuarioId === undefined) return resposta.status(401).send();

    const oferecido = await ligarEstacao.adicionar({ ...entrada.data, usuarioId });
    if (oferecido.isErr()) return responderErro(resposta, oferecido.error);

    return resposta.status(201).send(apresentarCodigo(oferecido.unwrap()));
  });

  servidor.post(
    "/api/estacoes/:id/codigo",
    deAdministrador,
    async (requisicao, resposta) => {
      const id = identificadorDaRota(requisicao);
      const usuarioId = usuarioAutenticado(requisicao);
      if (id === undefined || usuarioId === undefined) {
        return recusar(resposta, "Caixa inválido.");
      }

      const oferecido = await ligarEstacao.novoCodigo({ id, usuarioId });
      if (oferecido.isErr()) return responderErro(resposta, oferecido.error);

      return resposta.send(apresentarCodigo(oferecido.unwrap()));
    },
  );

  servidor.post(
    "/api/estacoes/:id/desligamento",
    deAdministrador,
    async (requisicao, resposta) => {
      const id = identificadorDaRota(requisicao);
      const usuarioId = usuarioAutenticado(requisicao);
      if (id === undefined || usuarioId === undefined) {
        return recusar(resposta, "Caixa inválido.");
      }

      const desligada = await ligarEstacao.desligar({ id, usuarioId });
      if (desligada.isErr()) return responderErro(resposta, desligada.error);

      return resposta.send({ estacao: apresentar(desligada.unwrap()) });
    },
  );

  /**
   * O outro computador troca o código pela chave dele.
   *
   * Sem login: quem prova que pode é o código, que alguém da loja acabou de
   * gerar. O limite por minuto é o do login, e torna inútil adivinhar.
   */
  servidor.post(
    "/api/estacoes/ligacao",
    {
      config: {
        rateLimit: { max: ambiente.LIMITE_LOGIN_MINUTO, timeWindow: "1 minute" },
      },
    },
    async (requisicao, resposta) => {
      const entrada = corpoLigacao.safeParse(requisicao.body);
      if (!entrada.success) return recusar(resposta, "Digite o código do caixa.");

      // Antes de gastar o código: com o segredo faltando, o caixa não subiria.
      if (ambiente.SEGREDO_AGENTE.length < TAMANHO_MINIMO_SEGREDO) {
        return responderErro(
          resposta,
          new ErroRegraNegocio(
            "SERVIDOR_SEM_AGENTE",
            "O servidor da loja precisa ser atualizado antes de ligar outro caixa.",
          ),
        );
      }

      const ligada = await ligarEstacao.ligar(entrada.data.codigo);
      if (ligada.isErr()) return responderErro(resposta, ligada.error);
      const { estacao, credencial } = ligada.unwrap();

      return resposta.send({
        estacaoId: estacao.id.valor,
        nome: estacao.nome,
        credencial,
        segredo: ambiente.SEGREDO_AGENTE,
      });
    },
  );

  /**
   * O instalador dos outros caixas, baixado do próprio servidor da loja.
   *
   * Sem login: não tem segredo nenhum dentro, e o endereço é digitado num
   * computador em que ainda não há nada.
   */
  servidor.get(CAMINHO_DO_INSTALADOR, async (_requisicao, resposta) => {
    const arquivo = ambiente.INSTALADOR_DO_CAIXA;
    const tamanho = await tamanhoDoInstalador(arquivo);

    if (tamanho === undefined) {
      return responderErro(
        resposta,
        new ErroNaoEncontrado(
          "SEM_INSTALADOR_DO_CAIXA",
          "Este servidor não tem o instalador do caixa.",
        ),
      );
    }

    return resposta
      .header("content-type", "application/octet-stream")
      .header("content-length", tamanho)
      .header("content-disposition", 'attachment; filename="instalador-do-caixa.exe"')
      .header("cache-control", "no-store")
      .send(createReadStream(arquivo));
  });
}

async function tamanhoDoInstalador(arquivo: string): Promise<number | undefined> {
  if (arquivo === "") return undefined;

  return stat(arquivo).then(
    ({ size }) => size,
    () => undefined,
  );
}

/** Para quando o Windows do outro computador não encontra o servidor pelo nome. */
function enderecosNaRede(): readonly string[] {
  return Object.values(networkInterfaces())
    .flatMap((enderecos) => enderecos ?? [])
    .filter(
      ({ family, internal, address }) =>
        // `169.254`: a placa sem rede, que ninguém alcança.
        family === "IPv4" && !internal && !address.startsWith("169.254."),
    )
    .map(({ address }) => address);
}

function apresentarCodigo({ estacao, codigo, expiraEm }: CodigoOferecido) {
  return { estacao: apresentar(estacao), codigo, expiraEm: expiraEm.toISOString() };
}

function apresentar(estacao: EstacaoDeCaixa) {
  return {
    id: estacao.id.valor,
    nome: estacao.nome,
    situacao: estacao.situacao,
    ligadaEm: estacao.ligadaEm?.toISOString(),
    desligadaEm: estacao.desligadaEm?.toISOString(),
    vistaEm: estacao.vistaEm?.toISOString(),
  };
}
