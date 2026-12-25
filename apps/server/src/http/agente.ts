import { ErroNaoAutorizado } from "@erp/domain";
import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { Container } from "../composicao/container.js";
import { segredosDeEstacao } from "../composicao/segredosDeEstacao.js";
import { responderErro } from "./erros.js";

const ESQUEMA = "Agente ";

/**
 * Exige que quem chama seja o Agente Local desta loja (ADR-0030).
 *
 * ### Por que não é o token do operador
 *
 * O Agente entrega vendas de madrugada, com a tela fechada e a sessão vencida:
 * não há operador logado de quem pegar um token. Ele se identifica com uma
 * credencial própria, gravada pelo instalador nos dois lados.
 *
 * ### Por que não é o segredo que a tela usa para falar com o Agente
 *
 * Aquele segredo vai para o navegador, e o que vai para o navegador qualquer
 * operador consegue ler. Com ele valendo aqui, bastaria abrir as ferramentas do
 * navegador para lançar venda em nome de outra pessoa. Esta credencial nunca
 * sai do servidor nem do disco da estação.
 *
 * ### Duas origens para a mesma porta
 *
 * O Agente do computador do servidor usa a credencial da instalação; o de cada
 * outro caixa, a chave que recebeu ao ser ligado, e que a retaguarda pode matar
 * (ADR-0036). Sem nenhuma das duas a porta fica fechada.
 */
export function exigirAgente(container: Container) {
  const esperada = container.ambiente.CREDENCIAL_AGENTE;

  return async function autenticarAgente(
    requisicao: FastifyRequest,
    resposta: FastifyReply,
  ): Promise<void> {
    const cabecalho = requisicao.headers.authorization ?? "";
    const recebida = cabecalho.startsWith(ESQUEMA)
      ? cabecalho.slice(ESQUEMA.length)
      : undefined;

    if (recebida !== undefined) {
      if (esperada !== "" && iguais(esperada, recebida)) return;

      const { leitura, relogio } = container;
      const resumo = segredosDeEstacao.resumo(recebida);
      if (await leitura.estacoes.reconhecer(resumo, relogio.agora())) return;
    }

    requisicao.log.warn(
      { configurada: esperada !== "", apresentada: recebida !== undefined },
      "agente da estação não reconhecido",
    );

    await responderErro(
      resposta,
      new ErroNaoAutorizado("AGENTE_NAO_RECONHECIDO", "Estação não reconhecida."),
    );
  };
}

/** O resumo antes da comparação iguala os tamanhos, que `timingSafeEqual` exige. */
function iguais(esperada: string, recebida: string): boolean {
  const resumo = (texto: string): Buffer => createHash("sha256").update(texto).digest();

  return timingSafeEqual(resumo(esperada), resumo(recebida));
}
