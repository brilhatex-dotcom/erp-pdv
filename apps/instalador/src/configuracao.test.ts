import { describe, expect, it } from "vitest";

import {
  configuracaoDoAgente,
  conteudoDoEnv,
  type DadosDaInstalacao,
  gerarSegredos,
  lerSegredosDoEnv,
  segredosParaInstalar,
  PORTA_POSTGRES_PADRAO,
  PORTA_SERVIDOR_PADRAO,
  urlDoBanco,
} from "./configuracao.js";

/**
 * A configuração que a instalação gera.
 *
 * Nada aqui é digitado pelo lojista, e é essa a defesa: senha escolhida por
 * humano no servidor da loja produz `123456` em metade da base instalada — e um
 * segredo fraco ali é a chave de todas as sessões.
 */

function dados(sobrescritas: Partial<DadosDaInstalacao> = {}): DadosDaInstalacao {
  return {
    raiz: "C:\\Program Files\\ERP PDV",
    pastaDeCopias: "C:\\ProgramData\\ERP PDV\\backup",
    portaServidor: PORTA_SERVIDOR_PADRAO,
    portaPostgres: PORTA_POSTGRES_PADRAO,
    segredos: {
      senhaBanco: "senha-de-teste",
      segredoToken: "token-de-teste-com-mais-de-32-caracteres",
      segredoAgente: "agente-de-teste",
      credencialAgente: "credencial-de-teste-com-mais-de-32-caracteres",
    },
    estacao: "BALCAO-01",
    ...sobrescritas,
  };
}

describe("segredos", () => {
  it("🔑 gera segredos diferentes a cada instalação", () => {
    // Segredo igual em toda a base instalada significa que quem comprar uma
    // licença consegue forjar sessão na loja do vizinho.
    const primeira = gerarSegredos();
    const segunda = gerarSegredos();

    expect(primeira.segredoToken).not.toBe(segunda.segredoToken);
    expect(primeira.senhaBanco).not.toBe(segunda.senhaBanco);
    expect(primeira.segredoAgente).not.toBe(segunda.segredoAgente);
    expect(primeira.credencialAgente).not.toBe(segunda.credencialAgente);
  });

  it("🔑 o token tem tamanho suficiente para o servidor aceitar", () => {
    // O `ambiente.ts` exige 32 caracteres. Gerar menos faria o servidor recusar
    // subir logo depois de instalar, com uma mensagem que ninguém liga ao
    // instalador.
    const segredos = gerarSegredos();

    expect(segredos.segredoToken.length).toBeGreaterThanOrEqual(32);
    expect(segredos.credencialAgente.length).toBeGreaterThanOrEqual(32);
  });

  it("🔑 a senha do banco não tem caractere que quebre a URL de conexão", () => {
    // Ela entra numa URL. `:` `@` `/` precisariam de escape em três lugares
    // diferentes, e é aí que o defeito mora — a conexão falha na instalação de
    // um cliente em cada vinte, sem padrão aparente.
    for (let i = 0; i < 50; i += 1) {
      expect(gerarSegredos().senhaBanco).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });

  it("usa o gerador que recebe, para o teste ser determinístico", () => {
    const segredos = gerarSegredos(() => Buffer.alloc(32, 7));

    expect(segredos.senhaBanco).toBe(segredos.segredoToken);
  });
});

describe("URL do banco", () => {
  it("aponta para o Postgres embarcado, na porta dedicada", () => {
    expect(urlDoBanco({ portaPostgres: 55433, senhaBanco: "abc" })).toBe(
      "postgresql://erp:abc@localhost:55433/erp_pdv?schema=public",
    );
  });

  it("🔑 a porta padrão fica longe da 5432", () => {
    // A máquina do cliente pode já ter um Postgres. Subir na 5432 conflitaria,
    // e o instalador falharia numa mensagem que ninguém entende.
    expect(PORTA_POSTGRES_PADRAO).not.toBe(5432);
  });
});

describe("arquivo de configuração do servidor", () => {
  it("declara tudo o que o servidor exige para subir", () => {
    const env = conteudoDoEnv(dados());

    expect(env).toContain("NODE_ENV=production");
    expect(env).toContain("PORTA=3000");
    expect(env).toContain(
      "DATABASE_URL=postgresql://erp:senha-de-teste@localhost:55433/",
    );
    expect(env).toContain("SEGREDO_TOKEN=token-de-teste");
  });

  it("🔑 liga o treino num banco próprio, com a mesma senha", () => {
    const env = conteudoDoEnv(dados());

    expect(env).toContain(
      "DATABASE_URL_TREINAMENTO=postgresql://erp:senha-de-teste@localhost:55433/erp_pdv_treino?schema=public",
    );
    // A linha do treino não confunde a leitura da senha do banco da loja.
    expect(lerSegredosDoEnv(env)?.senhaBanco).toBe("senha-de-teste");
  });

  it("🔑 escuta na rede, não só em si mesmo", () => {
    // As estações do balcão precisam alcançar o servidor. Com `127.0.0.1`, o
    // sistema funcionaria só na máquina onde foi instalado — e o defeito
    // apareceria na segunda estação, no dia da implantação.
    expect(conteudoDoEnv(dados())).toContain("ENDERECO=0.0.0.0");
  });

  it("🔑 permite a origem pelo nome da máquina e pelo localhost", () => {
    // O balcão acessa por um, a retaguarda pelo outro. Origem faltando aparece
    // como tela em branco, sem explicação nenhuma.
    const env = conteudoDoEnv(dados());

    expect(env).toContain("http://localhost:3000");
    expect(env).toContain("http://BALCAO-01:3000");
  });

  it("🔑 aponta as pastas das telas — sem isso a PWA não registra", () => {
    const env = conteudoDoEnv(dados());

    expect(env).toContain("PASTA_PDV=C:/Program Files/ERP PDV/telas/pdv");
    expect(env).toContain("PASTA_RETAGUARDA=C:/Program Files/ERP PDV/telas/retaguarda");
  });

  it("🔑 aponta a pasta das cópias e o pg_dump embarcado — sem eles o servidor não sobe", () => {
    // O `pg_dump` do PATH, quando existe, pode ser de outra versão: mais velho
    // que o servidor de banco, ele se recusa a copiar, e a loja fica sem cópia.
    const env = conteudoDoEnv(dados());

    expect(env).toContain("PASTA_COPIAS=C:/ProgramData/ERP PDV/backup");
    expect(env).toMatch(/^INSTALADOR_DO_CAIXA=.+\/caixa\/instalador-do-caixa\.exe$/m);
    expect(env).toContain(
      "PASTA_BINARIOS_POSTGRES=C:/Program Files/ERP PDV/postgres/bin",
    );
  });

  it("🔑 converte a barra invertida do Windows", () => {
    // Barra invertida num arquivo de configuração vira escape na primeira
    // biblioteca que interpretar `\n` — e o caminho aponta para lugar nenhum.
    expect(conteudoDoEnv(dados({ raiz: "C:\\ERP" }))).not.toContain("C:\\ERP");
  });

  it("termina com quebra de linha", () => {
    // Arquivo sem quebra final é o que faz a última linha sumir quando alguém
    // acrescenta outra pelo Bloco de Notas.
    expect(conteudoDoEnv(dados()).endsWith("\n")).toBe(true);
  });

  it("avisa que não é para editar à mão", () => {
    expect(conteudoDoEnv(dados())).toContain("suporte");
  });
});

describe("configuração do Agente na estação", () => {
  const PASTA = "C:\\ProgramData\\ERP PDV\\agente";

  function gerar(anterior?: string) {
    const { conteudo, anteriorIlegivel } = configuracaoDoAgente({
      pasta: PASTA,
      portaServidor: 3000,
      estacao: "BALCAO-01",
      segredos: dados().segredos,
      anterior,
    });

    return { lido: JSON.parse(conteudo) as Record<string, unknown>, anteriorIlegivel };
  }

  it("🔑 leva os mesmos segredos que o servidor recebe", () => {
    // Divergir aqui é silencioso: a tela não fala com o Agente, ou a venda feita
    // sem servidor fica na fila para sempre.
    const env = conteudoDoEnv(dados());
    const { lido } = gerar();

    expect(env).toContain(`SEGREDO_AGENTE=${String(lido["segredo"])}\n`);
    expect(env).toContain(`CREDENCIAL_AGENTE=${String(lido["credencial"])}\n`);
  });

  it("aponta para o servidor desta máquina e guarda a fila fora do programa", () => {
    const { lido, anteriorIlegivel } = gerar();

    expect(lido["api"]).toBe("http://127.0.0.1:3000");
    expect(lido["pastaDados"]).toBe("C:/ProgramData/ERP PDV/agente");
    expect(lido["impressora"]).toEqual({ tipo: "NENHUMA" });
    expect(anteriorIlegivel).toBe(false);
  });

  it("🔑 aceita a tela pelo nome da máquina como o navegador o escreve", () => {
    expect(gerar().lido["origensPermitidas"]).toEqual([
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "http://balcao-01:3000",
    ]);
  });

  it("🔑 a reinstalação preserva a impressora e troca o resto", () => {
    const impressora = { tipo: "REDE", host: "192.168.0.50", porta: 9100 };
    const { lido } = gerar(
      `\uFEFF${JSON.stringify({ impressora, colunas: 32, segredo: "velho", api: "http://velho" })}`,
    );

    expect(lido["impressora"]).toEqual(impressora);
    expect(lido["colunas"]).toBe(32);
    expect(lido["segredo"]).toBe("agente-de-teste");
    expect(lido["api"]).toBe("http://127.0.0.1:3000");
  });

  it.each(['{"impressora": {"tipo": "REDE",}', "null", ""])(
    "🔑 avisa quando não dá para ler a anterior (%j), para ninguém perder a impressora calado",
    (anterior) => {
      const { lido, anteriorIlegivel } = gerar(anterior);

      expect(anteriorIlegivel).toBe(true);
      expect(lido["impressora"]).toEqual({ tipo: "NENHUMA" });
    },
  );
});

describe("reinstalação por cima de uma loja em operação", () => {
  it("🔑 recupera os segredos do `.env` que já existe", () => {
    // Gerar segredos novos numa reinstalação deixaria a senha do `.env` sem
    // casar com a do cluster já criado: o sistema sobe, o banco não abre, e
    // todas as vendas ficam intactas e inalcançáveis. Nem o backup resolve —
    // ele tem o dado, não a chave.
    const gravado = conteudoDoEnv(dados());

    expect(lerSegredosDoEnv(gravado)).toEqual({
      senhaBanco: "senha-de-teste",
      segredoToken: "token-de-teste-com-mais-de-32-caracteres",
      segredoAgente: "agente-de-teste",
      credencialAgente: "credencial-de-teste-com-mais-de-32-caracteres",
    });
  });

  it("sobrevive a segredo com base64url de verdade", () => {
    const segredos = gerarSegredos();

    expect(lerSegredosDoEnv(conteudoDoEnv(dados({ segredos })))).toEqual(segredos);
  });

  it("🔑 pede segredos novos quando o arquivo está truncado", () => {
    // Queda de energia no meio da escrita deixa um `.env` pela metade.
    // Preservar meio segredo é pior que gerar tudo de novo: produz uma
    // instalação que parece configurada e não abre nada.
    const truncado = "NODE_ENV=production\nDATABASE_URL=postgresql://erp:abc@localhost";

    expect(lerSegredosDoEnv(truncado)).toBeUndefined();
  });

  it("pede segredos novos quando não há `.env` nenhum", () => {
    expect(lerSegredosDoEnv("")).toBeUndefined();
  });

  it("🔑 reinstala depois de desinstalar com os segredos que ficaram com o banco", () => {
    const juntoDoBanco = conteudoDoEnv(dados());

    expect(
      segredosParaInstalar({ juntoDoBanco, doPrograma: undefined, bancoExiste: true }),
    ).toEqual(dados().segredos);
  });

  it("🔑 os segredos que acompanham o banco valem mais que os do programa", () => {
    // A pasta de dados foi trocada por outra: o `.env` é o do banco que saiu.
    const doPrograma = conteudoDoEnv(dados({ segredos: gerarSegredos() }));

    expect(
      segredosParaInstalar({
        juntoDoBanco: conteudoDoEnv(dados()),
        doPrograma,
        bancoExiste: true,
      }),
    ).toEqual(dados().segredos);
  });

  it.each([undefined, "NODE_ENV=production\nDATABASE_URL=postg"])(
    "usa os do programa quando a cópia falta ou está truncada (%s)",
    (juntoDoBanco) => {
      expect(
        segredosParaInstalar({
          juntoDoBanco,
          doPrograma: conteudoDoEnv(dados()),
          bancoExiste: true,
        }),
      ).toEqual(dados().segredos);
    },
  );

  it("🔑 não inventa senha para um banco que já existe", () => {
    const perdidos = { juntoDoBanco: undefined, doPrograma: undefined };

    expect(segredosParaInstalar({ ...perdidos, bancoExiste: true })).toBeUndefined();
    expect(segredosParaInstalar({ ...perdidos, bancoExiste: false })).toBeDefined();
  });

  it("🔑 atualizar da versão sem credencial gera só ela", () => {
    // A loja que atualiza tem os outros três e um banco que só abre com a senha
    // deles. Tratar a falta da credencial como arquivo truncado trocaria tudo.
    const daVersaoAnterior = conteudoDoEnv(dados()).replace(
      /^CREDENCIAL_AGENTE=.*\n/m,
      "",
    );
    const lidos = lerSegredosDoEnv(daVersaoAnterior, () => Buffer.alloc(32, 7));

    expect(lidos).toEqual({
      ...dados().segredos,
      credencialAgente: Buffer.alloc(32, 7).toString("base64url"),
    });
  });
});
