import { CABECALHO_SEGREDO, PORTA_AGENTE, ROTAS } from "@erp/agente-contrato";

import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  argumentosDaConsultaDeBanco,
  NOME_DO_BANCO,
  NOME_DO_BANCO_DE_TREINO,
  argumentosDoCreatedb,
  bancoExiste,
} from "./banco.js";
import { caminhosDeDados, PASTA_DE_DADOS_PADRAO } from "./caminhos.js";
import {
  configuracaoDoAgente,
  conteudoDoEnv,
  lerSegredosDoEnv,
  segredosParaInstalar,
  PORTA_POSTGRES_PADRAO,
  PORTA_SERVIDOR_PADRAO,
  type Segredos,
} from "./configuracao.js";
import {
  acharSchema,
  ambienteDoPrisma,
  argumentosDaMigracao,
  bancosParaMigrar,
} from "./migrar.js";
import { esperarAgente, esperarServidor, portaLivre, resumir } from "./verificacao.js";

/**
 * Linha de comando do instalador.
 *
 * É chamada pelo script NSIS em seis momentos, **nesta ordem**: `preparar`
 * (pastas, segredos e configuração), `conferir` (as portas estão livres?),
 * `criar-banco`, `migrar` (tabelas), `verificar` (o sistema respondeu?) e
 * `verificar-agente` (o caixa vende sem o servidor?).
 *
 * A ordem importa: `preparar` roda **antes** do `initdb` porque é ele quem
 * escolhe a senha do banco e a deixa no arquivo que o `initdb` lê. Gerar a
 * senha depois produziria um `.env` que não abre o cluster recém-criado.
 *
 * Não decide nada — só lê argumentos e chama os módulos, que é onde estão os
 * testes. Sai com código diferente de zero quando falha, porque é assim que o
 * NSIS sabe interromper e mostrar uma mensagem em vez de dizer "concluído"
 * sobre um sistema que não sobe.
 */

function argumento(nome: string, padrao: string): string {
  const indice = process.argv.indexOf(`--${nome}`);

  return indice === -1 ? padrao : (process.argv[indice + 1] ?? padrao);
}

function caminhoDoEnv(raiz: string): string {
  return join(raiz, "servidor", ".env");
}

/**
 * Onde o serviço escreve.
 *
 * Fora de `Program Files`, por decisão registrada em `caminhos.ts`: é o token
 * restrito do `initdb` que obriga a isso.
 */
function caminhosDaInstalacao(): ReturnType<typeof caminhosDeDados> {
  return caminhosDeDados(argumento("dados", PASTA_DE_DADOS_PADRAO), path);
}

/** O código que o `erp-pdv.nsi` reconhece para explicar este caso ao técnico. */
const SEM_A_SENHA_DO_BANCO = 3;

class SemASenhaDoBanco extends Error {}

function lerSeExiste(arquivo: string): string | undefined {
  return existsSync(arquivo) ? readFileSync(arquivo, "utf8") : undefined;
}

function preparar(): void {
  const raiz = argumento("raiz", process.cwd());
  const portaServidor = Number(argumento("porta", String(PORTA_SERVIDOR_PADRAO)));
  const portaPostgres = Number(
    argumento("porta-postgres", String(PORTA_POSTGRES_PADRAO)),
  );

  const caminhos = caminhosDaInstalacao();

  // Antes de gravar qualquer coisa: se a senha se perdeu, nada aqui muda.
  const segredos = segredosParaInstalar({
    juntoDoBanco: lerSeExiste(caminhos.segredos),
    doPrograma: lerSeExiste(caminhoDoEnv(raiz)),
    bancoExiste: existsSync(join(caminhos.cluster, "PG_VERSION")),
  });

  if (segredos === undefined) {
    throw new SemASenhaDoBanco(
      "O banco da loja está nesta máquina, mas a senha que o abre não foi encontrada.",
    );
  }

  // O cluster **não** entra aqui: quem o cria é o `initdb`, e é preciso que o
  // token restrito dele seja o dono da pasta. Criá-la antes, com o instalador
  // elevado, é o que produz o "alterando permissões no diretório existente"
  // seguido de falha.
  for (const pasta of [caminhos.log, caminhos.backup, dirname(caminhos.segredos)]) {
    mkdirSync(pasta, { recursive: true });
  }

  const env = conteudoDoEnv({
    raiz,
    pastaDeCopias: caminhos.backup,
    portaServidor,
    portaPostgres,
    segredos,
    estacao: hostname(),
  });

  // Primeiro a que fica com o banco: se a luz acabar entre as duas, a outra ainda
  // tem os mesmos segredos.
  writeFileSync(caminhos.segredos, env, { mode: 0o600 });

  // No `servidor/`, e não na raiz: é de lá que o processo sobe, e é lá que ele
  // procura o `.env`.
  writeFileSync(caminhoDoEnv(raiz), env, { mode: 0o600 });

  // O `initdb` lê a senha daqui — ele não a aceita por argumento, de propósito:
  // argumento aparece na lista de processos da máquina. O NSIS apaga o arquivo
  // assim que o `initdb` termina.
  writeFileSync(caminhos.senhaInicial, segredos.senhaBanco, { mode: 0o600 });

  // O Agente nunca impede a loja de abrir: sem ele o caixa vende com o servidor
  // no ar, que é o que já fazia antes de o Agente existir.
  try {
    prepararAgente(caminhos.agente, portaServidor, segredos);
  } catch (causa) {
    process.stdout.write(
      `Aviso: a configuração do Agente do caixa não pôde ser gravada (${causa instanceof Error ? causa.message : String(causa)}).\n`,
    );
  }
}

function configDoAgente(pasta: string): string {
  return join(pasta, "config.json");
}

function prepararAgente(pasta: string, portaServidor: number, segredos: Segredos): void {
  const arquivo = configDoAgente(pasta);
  const anterior = existsSync(arquivo) ? readFileSync(arquivo, "utf8") : undefined;

  const { conteudo, anteriorIlegivel } = configuracaoDoAgente({
    pasta,
    portaServidor,
    estacao: hostname(),
    segredos,
    anterior,
  });

  mkdirSync(pasta, { recursive: true });

  if (anteriorIlegivel) {
    // Pode ser só uma vírgula a mais, com o endereço da impressora ali dentro.
    copyFileSync(arquivo, join(pasta, "config-anterior.json"));
    process.stdout.write(
      "Aviso: a configuração anterior do Agente do caixa não pôde ser lida e ficou em config-anterior.json. Aponte a impressora de novo.\n",
    );
  }

  writeFileSync(arquivo, conteudo, { mode: 0o600 });
}

/**
 * Roda um binário do PostgreSQL embarcado.
 *
 * A senha vai por `PGPASSWORD` no ambiente do filho, e não na linha de comando,
 * porque a linha de comando é legível por qualquer processo da máquina.
 */
function executarPostgres(
  raiz: string,
  binario: string,
  argumentos: readonly string[],
  senha: string,
): string {
  return execFileSync(join(raiz, "postgres", "bin", binario), [...argumentos], {
    env: { ...process.env, PGPASSWORD: senha },
    encoding: "utf8",
  });
}

function segredosGravados(raiz: string): Segredos {
  const segredos = lerSegredosDoEnv(readFileSync(caminhoDoEnv(raiz), "utf8"));

  if (segredos === undefined) {
    throw new Error(
      "A configuração do servidor está incompleta. Rode o passo `preparar` antes.",
    );
  }

  return segredos;
}

function criarBanco(): void {
  const raiz = argumento("raiz", process.cwd());
  const porta = Number(argumento("porta-postgres", String(PORTA_POSTGRES_PADRAO)));
  const senha = segredosGravados(raiz).senhaBanco;

  const criar = (banco: string): void => {
    const consulta = executarPostgres(
      raiz,
      "psql.exe",
      argumentosDaConsultaDeBanco(porta, banco),
      senha,
    );

    if (bancoExiste(consulta)) {
      process.stdout.write(`O banco ${banco} já existe; mantido como está.\n`);
      return;
    }

    executarPostgres(raiz, "createdb.exe", argumentosDoCreatedb(porta, banco), senha);
  };

  criar(NOME_DO_BANCO);

  // O treino nunca impede a loja de abrir (ADR-0026): sem o banco dele, o
  // servidor sobe sem o treino e avisa no log.
  try {
    criar(NOME_DO_BANCO_DE_TREINO);
  } catch {
    process.stdout.write(
      "Aviso: o banco do treinamento não pôde ser criado. O caixa funciona normalmente; o treino fica indisponível.\n",
    );
  }
}

function migrar(): void {
  const raiz = argumento("raiz", process.cwd());
  const aqui = fileURLToPath(new URL(".", import.meta.url));

  const schema = acharSchema(
    [
      join(raiz, "servidor", "prisma", "schema.prisma"),
      fileURLToPath(
        new URL("../../../packages/database/prisma/schema.prisma", import.meta.url),
      ),
    ],
    existsSync,
  );

  const cli = join(aqui, "node_modules", "prisma", "build", "index.js");
  const motor = join(aqui, "engines", "schema-engine-windows.exe");
  const ambiente = ambienteDoPrisma(process.env, motor, existsSync);
  const bancos = bancosParaMigrar(readFileSync(caminhoDoEnv(raiz), "utf8"));

  const migrarBanco = (url: string): void => {
    execFileSync(process.execPath, [...argumentosDaMigracao(cli, schema)], {
      cwd: join(raiz, "servidor"),
      env: { ...ambiente, DATABASE_URL: url },
      stdio: "inherit",
    });
  };

  migrarBanco(bancos.loja);

  // As mesmas migrações no banco do treino, depois do da loja e sem poder
  // derrubá-lo: o treino que não migrou fica indisponível, e só ele.
  if (bancos.treino !== undefined) {
    try {
      migrarBanco(bancos.treino);
    } catch {
      process.stdout.write(
        "Aviso: o banco do treinamento não pôde ser atualizado. O caixa funciona normalmente; o treino fica indisponível.\n",
      );
    }
  }
}

/**
 * Confere as portas **antes** de registrar os serviços.
 *
 * Sem este passo, uma porta ocupada por outro programa só apareceria no fim,
 * como "o sistema não respondeu" — e o técnico, que já instalou tudo, não teria
 * como saber que o problema é um conflito de porta e não a instalação.
 *
 * Roda depois de copiar os arquivos porque é o `node.exe` embarcado que o
 * executa: antes da cópia, ele ainda não existe na máquina.
 */
async function conferir(): Promise<void> {
  const portaServidor = Number(argumento("porta", String(PORTA_SERVIDOR_PADRAO)));
  const portaPostgres = Number(
    argumento("porta-postgres", String(PORTA_POSTGRES_PADRAO)),
  );

  const resumo = resumir(
    await Promise.all([
      portaLivre(portaServidor, tentarEscutar),
      portaLivre(portaPostgres, tentarEscutar),
    ]),
  );

  if (!resumo.tudoCerto) {
    for (const problema of resumo.problemas) process.stderr.write(`${problema}\n`);

    process.exitCode = 1;
  }
}

/** Abrir e fechar é a única forma honesta de saber se a porta aceita escuta. */
async function tentarEscutar(porta: number): Promise<boolean> {
  const { createServer } = await import("node:net");

  return new Promise((resolver) => {
    const servidor = createServer();

    servidor.once("error", () => {
      resolver(false);
    });
    servidor.once("listening", () => {
      servidor.close(() => {
        resolver(true);
      });
    });
    servidor.listen(porta, "127.0.0.1");
  });
}

async function verificar(): Promise<void> {
  const porta = argumento("porta", String(PORTA_SERVIDOR_PADRAO));

  const resultado = await esperarServidor(`http://localhost:${porta}/saude`, {
    buscar: async (url) => fetch(url),
    agora: () => Date.now(),
    esperar: async (ms) => new Promise((pronto) => setTimeout(pronto, ms)),
  });

  const resumo = resumir([resultado]);

  if (!resumo.tudoCerto) {
    for (const problema of resumo.problemas) process.stderr.write(`${problema}\n`);

    process.exitCode = 1;
    return;
  }

  process.stdout.write("Sistema respondeu. Instalação concluída.\n");
}

/**
 * Pergunta ao Agente com o segredo do arquivo que o instalador gravou.
 *
 * Responder prova três coisas de uma vez: o serviço subiu, leu a configuração
 * certa e a porta é dele.
 */
async function verificarAgente(): Promise<void> {
  const arquivo = configDoAgente(caminhosDaInstalacao().agente);
  const { segredo } = JSON.parse(readFileSync(arquivo, "utf8")) as { segredo: string };

  const resumo = resumir([
    await esperarAgente(`http://127.0.0.1:${String(PORTA_AGENTE)}${ROTAS.estado}`, {
      buscar: async (url) => fetch(url, { headers: { [CABECALHO_SEGREDO]: segredo } }),
      agora: () => Date.now(),
      esperar: async (ms) => new Promise((pronto) => setTimeout(pronto, ms)),
    }),
  ]);

  if (!resumo.tudoCerto) {
    for (const problema of resumo.problemas) process.stderr.write(`${problema}\n`);

    process.exitCode = 1;
    return;
  }

  process.stdout.write("O Agente do caixa respondeu.\n");
}

const comando = process.argv[2];

try {
  if (comando === "preparar") preparar();
  else if (comando === "conferir") await conferir();
  else if (comando === "criar-banco") criarBanco();
  else if (comando === "migrar") migrar();
  else if (comando === "verificar") await verificar();
  else if (comando === "verificar-agente") await verificarAgente();
  else {
    process.stderr.write(
      "Uso: instalador <preparar|conferir|criar-banco|migrar|verificar|verificar-agente>\n",
    );
    process.exitCode = 2;
  }
} catch (causa) {
  process.stderr.write(`${causa instanceof Error ? causa.message : String(causa)}\n`);
  process.exitCode = causa instanceof SemASenhaDoBanco ? SEM_A_SENHA_DO_BANCO : 1;
}
