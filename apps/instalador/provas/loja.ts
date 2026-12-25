import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/**
 * Uma loja de mentira que atravessa a atualização e a restauração.
 *
 * Fala só HTTP com o sistema instalado, como a tela faz: serve para qualquer
 * versão, inclusive a antiga, que não conhece este arquivo. É chamada pelo
 * `atualizacao.ps1` e pelo `segundo-caixa.ps1`, uma etapa de cada vez:
 *
 * | Etapa | Com qual versão no ar | O que faz |
 * |---|---|---|
 * | `antes` | a antiga | cadastra, vende, fecha o caixa e faz uma cópia |
 * | `intacta` | a antiga: depois de uma atualização recusada, ou de voltar | confere que está como foi deixada, e vende |
 * | `depois` | a nova, instalada por cima | confere que nada mudou, vende e restaura |
 * | `reinstalada` | a nova, depois de desinstalar a antiga | confere que nada mudou, e vende |
 *
 * As do segundo caixa, só com a nova (ADR-0036):
 *
 * | Etapa | Servidor | O que faz |
 * |---|---|---|
 * | `adicionar-caixa` | no ar | cadastra a loja e pede o código do "Caixa 2" |
 * | `abrir-caixa` | no ar | entra e abre o caixa **pela tela do segundo computador** |
 * | `vender-sem-servidor` | **parado** | vende pelo Agente do segundo computador |
 * | `conferir-guardada` | **parado** | a venda continua na fila |
 * | `conferir-entregue` | de volta | a venda chegou, no caixa certo, e a gaveta bate |
 *
 * Sem dependência nenhuma, para rodar com o Node puro numa máquina que não tem o
 * projeto montado.
 */

const API = process.env["ERP_PROVA_API"] ?? "http://localhost:3000/api";
/** O que a etapa seguinte precisa saber da anterior. */
const ANOTACOES =
  process.env["ERP_PROVA_ANOTACOES"] ??
  fileURLToPath(new URL("anotacoes.json", import.meta.url));

const ESTACAO = "018f3a2b-7c1d-7e4f-8a9b-1c2d3ea00001";
const ADMIN = { matricula: "1", senha: "girafa violino janela", pin: "860412" } as const;
const OPERADORA = { matricula: "42", pinRecebido: "419273", pinDela: "975310" } as const;
const FUNDO = 10_000n;
const PRECO = 1_250n;
const CODIGO = "7890000001014";

type Corpo = Readonly<Record<string, unknown>>;
type Contexto = "PDV" | "RETAGUARDA";

interface Resposta {
  readonly status: number;
  readonly corpo: Corpo;
}

interface Anotacoes {
  readonly venda: string;
}

/** O computador que não é o servidor: a tela e o Agente dele. */
const API_DO_CAIXA = process.env["ERP_PROVA_CAIXA"] ?? "http://localhost:3100";
const AGENTE = "http://127.0.0.1:9787";

function provar(condicao: boolean, oQue: string): void {
  if (!condicao) throw new Error(`Não aconteceu: ${oQue}`);
  process.stdout.write(`  ✓ ${oQue}\n`);
}

function ehCorpo(valor: unknown): valor is Corpo {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function texto(corpo: Corpo, campo: string): string {
  const valor = corpo[campo];
  if (typeof valor !== "string") {
    throw new Error(`Faltou "${campo}" em ${JSON.stringify(corpo)}`);
  }
  return valor;
}

function parte(corpo: Corpo, campo: string): Corpo {
  const valor = corpo[campo];
  if (!ehCorpo(valor)) throw new Error(`Faltou "${campo}" em ${JSON.stringify(corpo)}`);
  return valor;
}

function lista(corpo: Corpo, campo: string): readonly Corpo[] {
  const valor = corpo[campo];
  return Array.isArray(valor) ? valor.filter(ehCorpo) : [];
}

function codigoDoErro({ corpo }: Resposta): unknown {
  return ehCorpo(corpo["erro"]) ? corpo["erro"]["codigo"] : undefined;
}

async function pedir(
  metodo: "GET" | "POST" | "PUT",
  rota: string,
  corpo?: Corpo,
  token?: string,
  api = API,
): Promise<Resposta> {
  const resposta = await fetch(`${api}${rota}`, {
    method: metodo,
    headers: {
      ...(corpo === undefined ? {} : { "content-type": "application/json" }),
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
  });
  const lido = await resposta.text();
  const json: unknown = lido === "" ? {} : JSON.parse(lido);

  return { status: resposta.status, corpo: ehCorpo(json) ? json : {} };
}

/** O pedido que tem de dar certo: o que vier diferente interrompe a prova. */
async function exigir(...pedido: Parameters<typeof pedir>): Promise<Corpo> {
  const resposta = await pedir(...pedido);
  if (resposta.status >= 300) {
    throw new Error(
      `${pedido[0]} ${pedido[1]} respondeu ${String(resposta.status)}: ${JSON.stringify(resposta.corpo)}`,
    );
  }
  return resposta.corpo;
}

function entrar(
  matricula: string,
  segredo: string,
  contexto: Contexto,
): Promise<Resposta> {
  return pedir("POST", "/acesso/login", {
    matricula,
    segredo,
    contexto,
    dispositivoId: randomUUID(),
  });
}

async function tokenDe(
  matricula: string,
  segredo: string,
  contexto: Contexto,
): Promise<string> {
  const entrada = await entrar(matricula, segredo, contexto);
  if (entrada.status !== 200) {
    throw new Error(
      `A matrícula ${matricula} não entrou: ${JSON.stringify(entrada.corpo)}`,
    );
  }
  return texto(entrada.corpo, "token");
}

const doAdministrador = (): Promise<string> =>
  tokenDe(ADMIN.matricula, ADMIN.senha, "RETAGUARDA");

/** Um dia de caixa com uma venda: abre, vende, fecha e confere a gaveta. */
async function diaDeCaixa(operadora: string): Promise<string> {
  await exigir(
    "POST",
    "/caixa/abrir",
    { estacaoId: ESTACAO, fundoTroco: String(FUNDO) },
    operadora,
  );
  const venda = texto(
    await exigir("POST", "/vendas", { estacaoId: ESTACAO }, operadora),
    "id",
  );
  await exigir("POST", `/vendas/${venda}/itens`, { codigo: CODIGO }, operadora);
  await exigir(
    "POST",
    `/vendas/${venda}/pagamentos`,
    { forma: "DINHEIRO", valor: String(PRECO) },
    operadora,
  );
  await exigir("POST", `/vendas/${venda}/finalizar`, {}, operadora);

  const conferencia = await exigir(
    "POST",
    "/caixa/fechar",
    { estacaoId: ESTACAO, contadoEmDinheiro: String(FUNDO + PRECO) },
    operadora,
  );
  provar(
    texto(conferencia, "divergenciaEmDinheiro") === "0",
    "o caixa fechou e a gaveta bateu",
  );

  return venda;
}

/**
 * O sistema faz uma operação de cópia de cada vez, e o fechamento do caixa dispara
 * a dele: a recusa por "em andamento" é esperada, e basta tentar de novo.
 */
async function naSuaVez(pedido: () => Promise<Resposta>): Promise<Resposta> {
  for (let tentativa = 0; tentativa < 90; tentativa += 1) {
    const resposta = await pedido();
    if (codigoDoErro(resposta) !== "COPIA_EM_ANDAMENTO") return resposta;
    await new Promise((resolver) => setTimeout(resolver, 1_000));
  }
  throw new Error("A cópia em andamento não terminou em um minuto e meio.");
}

async function copiar(administrador: string): Promise<Corpo> {
  const feita = await naSuaVez(() =>
    pedir("POST", "/copias-de-seguranca", {}, administrador),
  );
  if (feita.status !== 201) {
    throw new Error(`A cópia falhou: ${JSON.stringify(feita.corpo)}`);
  }
  return parte(feita.corpo, "copia");
}

function restaurar(nome: string, administrador: string): Promise<Resposta> {
  return naSuaVez(() =>
    pedir(
      "POST",
      `/copias-de-seguranca/${encodeURIComponent(nome)}/restauracao`,
      { confirmacao: "RESTAURAR" },
      administrador,
    ),
  );
}

async function cadastrarAdministrador(): Promise<string> {
  await exigir("POST", "/instalacao/primeiro-administrador", {
    matricula: ADMIN.matricula,
    nome: "Dona da loja",
    senha: ADMIN.senha,
    pin: ADMIN.pin,
  });

  return doAdministrador();
}

async function cadastrarBolo(administrador: string): Promise<void> {
  await exigir(
    "POST",
    "/produtos",
    {
      sku: "BOLO",
      descricao: "Bolo de fubá",
      tipo: "UNITARIO",
      unidadeBase: "UN",
      precoVenda: String(PRECO),
      custo: "500",
      codigoBarras: CODIGO,
    },
    administrador,
  );
}

async function antes(): Promise<void> {
  const administrador = await cadastrarAdministrador();

  await exigir(
    "POST",
    "/usuarios",
    {
      matricula: OPERADORA.matricula,
      nome: "Maria",
      papel: "OPERADOR_CAIXA",
      pin: OPERADORA.pinRecebido,
    },
    administrador,
  );
  await cadastrarBolo(administrador);

  const venda = await diaDeCaixa(
    await tokenDe(OPERADORA.matricula, OPERADORA.pinRecebido, "PDV"),
  );
  const copia = await copiar(administrador);
  provar(copia["conferida"] === true, "a cópia da versão antiga foi feita e conferida");

  const anotacoes: Anotacoes = { venda };
  await writeFile(ANOTACOES, JSON.stringify(anotacoes));
}

async function lerAnotacoes(): Promise<Anotacoes> {
  const lido: unknown = JSON.parse(await readFile(ANOTACOES, "utf8"));
  if (!ehCorpo(lido)) throw new Error("Anotações da etapa anterior ilegíveis.");
  return { venda: texto(lido, "venda") };
}

/** A credencial que ela recebeu na versão antiga passa a exigir troca (ADR-0032). */
async function escolherPin(): Promise<string> {
  const comRecebido = await tokenDe(OPERADORA.matricula, OPERADORA.pinRecebido, "PDV");
  const barrada = await pedir("GET", "/pdv/contexto", undefined, comRecebido);
  provar(
    codigoDoErro(barrada) === "TROCA_DE_CREDENCIAL_OBRIGATORIA",
    "o PIN criado antes da atualização só serve para escolher outro",
  );

  return texto(
    await exigir(
      "PUT",
      "/acesso/minha-credencial",
      { nova: OPERADORA.pinDela },
      comRecebido,
    ),
    "token",
  );
}

async function vendaIntacta(
  id: string,
  operadora: string,
  quando: string,
): Promise<void> {
  const venda = await exigir("GET", `/vendas/${id}`, undefined, operadora);
  provar(
    venda["status"] === "FINALIZADA" && venda["total"] === String(PRECO),
    `a venda da versão antiga está inteira ${quando}`,
  );
}

/** A versão antiga, com os dados dela: nada da nova pode ter ficado para trás. */
async function intacta(): Promise<void> {
  const { venda } = await lerAnotacoes();
  const operadora = await tokenDe(OPERADORA.matricula, OPERADORA.pinRecebido, "PDV");

  await vendaIntacta(venda, operadora, "na versão antiga");
  await diaDeCaixa(operadora);
}

async function depois(): Promise<void> {
  const { venda: vendaAntiga } = await lerAnotacoes();

  let administrador = await doAdministrador();
  provar(true, "a senha do administrador continua valendo");
  let operadora = await escolherPin();
  await vendaIntacta(vendaAntiga, operadora, "depois de atualizar");

  const deAntes = lista(
    await exigir("GET", "/copias-de-seguranca", undefined, administrador),
    "copias",
  ).find((item) => item["origem"] === "ANTES_DE_ATUALIZAR");
  if (deAntes === undefined) throw new Error("Faltou a cópia de antes de atualizar.");
  provar(
    deAntes["conferida"] === true && parte(deAntes, "resumo")["vendas"] === 2,
    "o instalador fez uma cópia conferida antes de atualizar",
  );

  // O esquema da cópia antiga não é o do sistema novo: trocar o banco por ela
  // deixaria a loja sem abrir. Tem de aparecer na lista, e ser recusada.
  const recusada = await restaurar(texto(deAntes, "nome"), administrador);
  provar(
    codigoDoErro(recusada) === "COPIA_DE_OUTRA_VERSAO",
    "a cópia da versão antiga é recusada com explicação, e não quebra o banco",
  );

  const copia = await copiar(administrador);
  provar(
    copia["conferida"] === true && parte(copia, "resumo")["vendas"] === 2,
    "a cópia da versão nova foi conferida, com as vendas dentro",
  );

  const vendaPerdida = await diaDeCaixa(operadora);

  const restaurada = await restaurar(texto(copia, "nome"), administrador);
  if (restaurada.status !== 200) {
    throw new Error(`A restauração falhou: ${JSON.stringify(restaurada.corpo)}`);
  }
  provar(true, "a cópia foi restaurada");

  // As sessões voltam a ser as da cópia: entra-se de novo, como na loja.
  administrador = await doAdministrador();
  operadora = await tokenDe(OPERADORA.matricula, OPERADORA.pinDela, "PDV");
  await vendaIntacta(vendaAntiga, operadora, "depois de restaurar");

  const sumida = await pedir("GET", `/vendas/${vendaPerdida}`, undefined, operadora);
  provar(
    sumida.status === 404,
    "o que foi vendido depois da cópia saiu, como a tela avisa",
  );

  const situacao = await exigir("GET", "/copias-de-seguranca", undefined, administrador);
  provar(
    lista(situacao, "copias").some((item) => item["origem"] === "ANTES_DE_RESTAURAR"),
    "o banco de antes da restauração ficou guardado",
  );

  await diaDeCaixa(operadora);
  provar(true, "a loja continua vendendo depois de restaurar");
}

async function reinstalada(): Promise<void> {
  const { venda } = await lerAnotacoes();

  await doAdministrador();
  provar(true, "a senha do administrador vale depois de desinstalar e instalar");
  const operadora = await escolherPin();
  await vendaIntacta(venda, operadora, "depois de desinstalar e instalar");
  await diaDeCaixa(operadora);
}

/** O que as etapas do segundo caixa passam adiante. O `codigo` é o PowerShell quem lê. */
async function anotar(novas: Corpo): Promise<void> {
  const lidas: unknown = await readFile(ANOTACOES, "utf8").then(JSON.parse, () => ({}));
  await writeFile(
    ANOTACOES,
    JSON.stringify({ ...(ehCorpo(lidas) ? lidas : {}), ...novas }),
  );
}

async function anotado(campo: string): Promise<string> {
  const lidas: unknown = JSON.parse(await readFile(ANOTACOES, "utf8"));
  if (!ehCorpo(lidas)) throw new Error("Anotações da etapa anterior ilegíveis.");
  return texto(lidas, campo);
}

/** Como a tela fala com o Agente: a origem é a dela, e é o que ele confere. */
async function aoAgente(rota: string, corpo?: Corpo): Promise<Corpo> {
  const resposta = await fetch(`${AGENTE}${rota}`, {
    method: corpo === undefined ? "GET" : "POST",
    headers: {
      origin: API_DO_CAIXA,
      "x-erp-agente": await anotado("segredo"),
      ...(corpo === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
  });
  const lido: unknown = await resposta.json();
  if (!resposta.ok || !ehCorpo(lido) || lido["tipo"] === "ERRO") {
    throw new Error(
      `O Agente recusou ${rota}: ${String(resposta.status)} ${JSON.stringify(lido)}`,
    );
  }
  return lido;
}

async function adicionarCaixa(): Promise<void> {
  const administrador = await cadastrarAdministrador();
  await cadastrarBolo(administrador);

  const oferta = await exigir("POST", "/estacoes", { nome: "Caixa 2" }, administrador);
  await anotar({
    codigo: texto(oferta, "codigo"),
    estacao: texto(parte(oferta, "estacao"), "id"),
  });
}

async function abrirCaixa(): Promise<void> {
  const api = `${API_DO_CAIXA}/api`;
  const entrada = await exigir(
    "POST",
    "/acesso/login",
    {
      matricula: ADMIN.matricula,
      segredo: ADMIN.pin,
      contexto: "PDV",
      dispositivoId: randomUUID(),
    },
    undefined,
    api,
  );
  const token = texto(entrada, "token");
  provar(true, "o PIN entra pela tela do segundo caixa");

  const contexto = await exigir("GET", "/pdv/contexto", undefined, token, api);
  await exigir(
    "POST",
    "/caixa/abrir",
    { estacaoId: await anotado("estacao"), fundoTroco: String(FUNDO) },
    token,
    api,
  );
  await anotar({
    segredo: texto(parte(contexto, "agente"), "segredo"),
    operador: texto(parte(contexto, "operador"), "id"),
  });

  // O que a tela faz ao abrir. Baixa o catálogo, de onde sai o preço sem servidor.
  await aoAgente("/sincronizar", {});
  provar(
    (await aoAgente("/estado"))["tipo"] === "CONECTADO",
    "a chave que o instalador recebeu abre o servidor",
  );
}

async function venderSemServidor(): Promise<void> {
  const tela = await fetch(`${API_DO_CAIXA}/api/pdv/contexto`).catch(() => undefined);
  provar(tela === undefined, "o servidor da loja está mesmo fora");

  const venda = await aoAgente("/venda/iniciar", {
    estacaoId: await anotado("estacao"),
    operadorId: await anotado("operador"),
  });
  const id = texto(venda, "id");
  await aoAgente("/venda/item", { codigo: CODIGO });
  await aoAgente("/venda/pagamento", { forma: "DINHEIRO", valor: String(PRECO) });
  await aoAgente("/venda/finalizar", { vendaId: id });
  await conferirGuardada();
}

async function conferirGuardada(): Promise<void> {
  provar(
    (await aoAgente("/estado"))["pendentes"] === 1,
    "a venda está guardada no segundo caixa",
  );
}

async function conferirEntregue(): Promise<void> {
  const administrador = await tokenDe(ADMIN.matricula, ADMIN.pin, "PDV");

  for (let tentativa = 0; tentativa < 30; tentativa += 1) {
    if ((await aoAgente("/estado"))["pendentes"] === 0) break;
    await aoAgente("/sincronizar", {});
    await new Promise((resolver) => setTimeout(resolver, 1_000));
  }
  const fila = await aoAgente("/estado");
  provar(
    fila["pendentes"] === 0 && fila["recusadas"] === 0,
    "o servidor recebeu a venda, e não recusou nenhuma",
  );

  // No servidor ela ganha outro identificador; quem a encontra é a gaveta.
  const conferencia = await exigir(
    "POST",
    "/caixa/fechar",
    {
      estacaoId: await anotado("estacao"),
      contadoEmDinheiro: String(FUNDO + PRECO),
    },
    administrador,
  );
  provar(
    texto(conferencia, "divergenciaEmDinheiro") === "0",
    "o segundo caixa fechou, e a gaveta bateu com a venda feita sem servidor",
  );
}

const etapas: Readonly<Record<string, () => Promise<void>>> = {
  antes,
  intacta,
  depois,
  reinstalada,
  "adicionar-caixa": adicionarCaixa,
  "abrir-caixa": abrirCaixa,
  "vender-sem-servidor": venderSemServidor,
  "conferir-guardada": conferirGuardada,
  "conferir-entregue": conferirEntregue,
};
const etapa = etapas[process.argv[2] ?? ""];

if (etapa === undefined) {
  console.error(`Use: node loja.ts <${Object.keys(etapas).join("|")}>`);
  process.exitCode = 2;
} else {
  await etapa();
}
