import { randomBytes } from "node:crypto";

import { NOME_DO_BANCO, NOME_DO_BANCO_DE_TREINO } from "./banco.js";

/**
 * O arquivo de configuração que a instalação gera.
 *
 * ### Nada aqui é digitado pelo lojista
 *
 * Senha de banco, segredo de token e segredo do Agente são **gerados na
 * instalação**, com `randomBytes`. Pedir para o lojista escolher produziria
 * `123456` em metade da base instalada — e um segredo fraco no servidor da loja
 * é a chave de todas as sessões.
 *
 * ### Por que porta não-padrão no PostgreSQL
 *
 * A máquina do cliente pode já ter um Postgres — de outro sistema, de um
 * técnico que testou algo. Subir na 5432 conflitaria, e o instalador falharia
 * numa mensagem que ninguém entende. A porta dedicada isola por construção
 * (ARQUITETURA.md §5.2.1).
 */

/** Porta do servidor da loja. As estações apontam para cá. */
export const PORTA_SERVIDOR_PADRAO = 3000;

/** Porta dedicada do PostgreSQL embarcado, longe da 5432. */
export const PORTA_POSTGRES_PADRAO = 55433;

export interface Segredos {
  readonly senhaBanco: string;
  readonly segredoToken: string;
  /** Entre a tela do caixa e o Agente. O servidor o entrega a quem entrou. */
  readonly segredoAgente: string;
  /** Entre o Agente e o servidor. Nunca chega ao navegador (ADR-0030). */
  readonly credencialAgente: string;
}

/**
 * Gera os segredos da instalação.
 *
 * 256 bits em `base64url` para cada um. `randomBytes` é o gerador
 * criptográfico do sistema — `Math.random` aqui seria previsível a partir de
 * uma amostra, e a amostra é o próprio token que o servidor devolve.
 *
 * A senha do banco não leva `:` `@` `/` porque entra numa URL de conexão, e
 * escapar isso corretamente em três lugares diferentes é onde o defeito mora.
 * `base64url` já não tem nenhum dos três.
 */
export function gerarSegredos(
  aleatorios: (bytes: number) => Buffer = randomBytes,
): Segredos {
  return {
    senhaBanco: aleatorios(32).toString("base64url"),
    segredoToken: aleatorios(32).toString("base64url"),
    segredoAgente: aleatorios(32).toString("base64url"),
    credencialAgente: aleatorios(32).toString("base64url"),
  };
}

/**
 * Recupera os segredos de um `.env` que já existe.
 *
 * ### Por que isto não é opcional
 *
 * Reinstalar por cima de uma loja em operação é caso real: atualização de
 * versão, técnico refazendo um passo, instalador rodado duas vezes. Se a
 * segunda instalação gerasse segredos novos, a senha do `.env` deixaria de
 * casar com a do cluster que já existe — e o sistema subiria sem conseguir
 * abrir o banco, com todas as vendas intactas e inalcançáveis. É o pior
 * defeito possível num instalador: destrói o acesso sem destruir o dado, então
 * nem o backup ajuda.
 *
 * Devolve `undefined` quando o arquivo não tem os três primeiros segredos —
 * instalação nova, ou `.env` truncado por queda de energia no meio da escrita.
 * Nos dois casos o certo é gerar de novo, porque não há o que preservar.
 *
 * A credencial do Agente é a exceção: ela não existia até a versão 0.3, e a
 * falta **só dela** é atualização, não arquivo truncado. Gera-se ela, e mais
 * nenhuma.
 */
export function lerSegredosDoEnv(
  conteudo: string,
  aleatorios: (bytes: number) => Buffer = randomBytes,
): Segredos | undefined {
  const senhaBanco = /^DATABASE_URL=postgresql:\/\/[^:]+:([^@]+)@/m.exec(conteudo)?.[1];
  const segredoToken = /^SEGREDO_TOKEN=(.+)$/m.exec(conteudo)?.[1];
  const segredoAgente = /^SEGREDO_AGENTE=(.+)$/m.exec(conteudo)?.[1];
  const credencialAgente = /^CREDENCIAL_AGENTE=(.+)$/m.exec(conteudo)?.[1];

  if (
    senhaBanco === undefined ||
    segredoToken === undefined ||
    segredoAgente === undefined
  ) {
    return undefined;
  }

  return {
    senhaBanco,
    segredoToken,
    segredoAgente,
    credencialAgente: credencialAgente ?? aleatorios(32).toString("base64url"),
  };
}

/**
 * De onde vêm os segredos desta instalação.
 *
 * A cópia que fica **junto do banco** vale mais que o `.env` do programa: é ela que
 * acompanha a pasta de dados, e desinstalar leva o `.env` embora (ADR-0035).
 *
 * `undefined` quando o banco existe e ninguém sabe a senha dele. Gerar outra não o
 * abriria: só esconderia o problema atrás de um erro de conexão.
 */
export function segredosParaInstalar(dados: {
  readonly juntoDoBanco: string | undefined;
  readonly doPrograma: string | undefined;
  readonly bancoExiste: boolean;
}): Segredos | undefined {
  const guardados =
    lerSegredosDoEnv(dados.juntoDoBanco ?? "") ??
    lerSegredosDoEnv(dados.doPrograma ?? "");

  return guardados ?? (dados.bancoExiste ? undefined : gerarSegredos());
}

export interface DadosDaInstalacao {
  /** Onde o sistema foi instalado. */
  readonly raiz: string;
  /** Onde ficam as cópias de segurança: na pasta de dados, e não na do programa. */
  readonly pastaDeCopias: string;
  readonly portaServidor: number;
  readonly portaPostgres: number;
  readonly segredos: Segredos;
  /** Nome da máquina, para o operador saber a qual servidor está ligado. */
  readonly estacao: string;
}

/**
 * Monta a URL de conexão.
 *
 * `localhost` e não `127.0.0.1`: o Postgres embarcado escuta em ambos, e em
 * máquina com IPv6 desligado por política o nome resolve e o número nem sempre.
 */
export function urlDoBanco(dados: {
  readonly portaPostgres: number;
  readonly senhaBanco: string;
  readonly banco?: string;
}): string {
  return `postgresql://erp:${dados.senhaBanco}@localhost:${String(dados.portaPostgres)}/${dados.banco ?? NOME_DO_BANCO}?schema=public`;
}

/**
 * Gera o conteúdo do `.env` da instalação.
 *
 * Texto simples, e não JSON: é o que o Node lê sem biblioteca, e é o que o
 * suporte consegue ler e corrigir por telefone com o lojista abrindo no
 * Bloco de Notas.
 *
 * As origens permitidas incluem o próprio servidor pelo nome e pelo IP local —
 * a estação do balcão acessa por um, o computador da retaguarda pelo outro, e
 * uma origem faltando aparece como tela em branco sem explicação.
 */
export function conteudoDoEnv(dados: DadosDaInstalacao): string {
  const porta = String(dados.portaServidor);

  return [
    "# Gerado pelo instalador. Não edite à mão sem falar com o suporte:",
    "# os segredos abaixo autenticam o sistema inteiro.",
    "NODE_ENV=production",
    `PORTA=${porta}`,
    // `0.0.0.0` e não `127.0.0.1`: as estações do balcão precisam alcançar o
    // servidor pela rede da loja. O firewall do Windows é quem restringe.
    "ENDERECO=0.0.0.0",
    `DATABASE_URL=${urlDoBanco({ portaPostgres: dados.portaPostgres, senhaBanco: dados.segredos.senhaBanco })}`,
    // O banco do treino (ADR-0026): o caixa treina nele, e nada do que
    // acontece lá chega ao banco da loja. Apagar esta linha só desliga o treino.
    `DATABASE_URL_TREINAMENTO=${urlDoBanco({ portaPostgres: dados.portaPostgres, senhaBanco: dados.segredos.senhaBanco, banco: NOME_DO_BANCO_DE_TREINO })}`,
    `SEGREDO_TOKEN=${dados.segredos.segredoToken}`,
    // Os dois precisam casar com os da configuração do Agente, que o `preparar`
    // grava na mesma passada. Sem o primeiro a tela não fala com o Agente; sem o
    // segundo as vendas feitas sem servidor não entram.
    `SEGREDO_AGENTE=${dados.segredos.segredoAgente}`,
    `CREDENCIAL_AGENTE=${dados.segredos.credencialAgente}`,
    `ORIGENS_PERMITIDAS=http://localhost:${porta},http://${dados.estacao}:${porta}`,
    `PASTA_PDV=${caminhoDeTela(dados.raiz, "pdv")}`,
    `PASTA_RETAGUARDA=${caminhoDeTela(dados.raiz, "retaguarda")}`,
    // As cópias usam o `pg_dump` embarcado, da mesma versão do servidor de
    // banco: um `pg_dump` mais velho que o servidor se recusa a copiar.
    `PASTA_COPIAS=${barraNormal(dados.pastaDeCopias)}`,
    `PASTA_BINARIOS_POSTGRES=${barraNormal(dados.raiz)}/postgres/bin`,
    "",
  ].join("\n");
}

/**
 * As telas ficam dentro da pasta instalada.
 *
 * Barra normal mesmo no Windows: o Node aceita as duas, e a barra invertida no
 * `.env` viraria escape na primeira vez que alguém lesse o arquivo com uma
 * biblioteca que interpreta `\n`.
 */
function caminhoDeTela(raiz: string, qual: string): string {
  return `${barraNormal(raiz)}/telas/${qual}`;
}

function barraNormal(caminho: string): string {
  return caminho.replaceAll("\\", "/");
}

export interface ConfiguracaoDoAgente {
  /** O arquivo, pronto para gravar. */
  readonly conteudo: string;
  /** Havia um arquivo que não deu para ler: guardar antes de escrever por cima. */
  readonly anteriorIlegivel: boolean;
}

/**
 * Gera a configuração do Agente Local desta máquina.
 *
 * JSON, porque é o formato que o Agente lê (`apps/agente/src/configuracao.ts`).
 *
 * ### A impressora sobrevive à reinstalação
 *
 * É a única parte que alguém preenche à mão. Perdê-la numa atualização pararia
 * a impressão e a gaveta da loja sem ninguém ter mexido nelas. O resto é
 * regravado sempre: segredo que não casa com o do servidor é Agente mudo.
 *
 * `127.0.0.1` e não `localhost`: o servidor escuta em IPv4, e o nome pode
 * resolver primeiro para o endereço IPv6 da própria máquina.
 */
export function configuracaoDoAgente(dados: {
  readonly pasta: string;
  readonly portaServidor: number;
  readonly estacao: string;
  readonly segredos: Segredos;
  /** O conteúdo do arquivo que já existe, se existe. */
  readonly anterior?: string | undefined;
}): ConfiguracaoDoAgente {
  const porta = String(dados.portaServidor);
  const anterior = lerObjeto(dados.anterior);

  const configuracao = {
    api: `http://127.0.0.1:${porta}`,
    segredo: dados.segredos.segredoAgente,
    credencial: dados.segredos.credencialAgente,
    pastaDados: barraNormal(dados.pasta),
    // O navegador manda o nome da máquina em minúsculas, e a comparação do
    // Agente é exata: `BALCAO-01` nunca casaria.
    origensPermitidas: ["localhost", "127.0.0.1", dados.estacao.toLowerCase()].map(
      (maquina) => `http://${maquina}:${porta}`,
    ),
    impressora: anterior?.["impressora"] ?? { tipo: "NENHUMA" },
    colunas: anterior?.["colunas"] ?? 48,
  };

  return {
    conteudo: `${JSON.stringify(configuracao, null, 2)}\n`,
    anteriorIlegivel: dados.anterior !== undefined && anterior === undefined,
  };
}

/** Tolera a marca que o Bloco de Notas põe no começo do arquivo. */
function lerObjeto(texto: string | undefined): Record<string, unknown> | undefined {
  try {
    const lido: unknown = JSON.parse((texto ?? "").replace(/^\uFEFF/, ""));

    return typeof lido === "object" && lido !== null
      ? (lido as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
