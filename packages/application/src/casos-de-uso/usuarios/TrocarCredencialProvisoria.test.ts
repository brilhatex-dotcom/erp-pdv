import {
  type ContextoSessao,
  Identificador,
  Matricula,
  Papel,
  papelPadrao,
  SessaoAcesso,
  Usuario,
} from "@erp/domain";
import { beforeEach, describe, expect, it } from "vitest";

import { montarAmbiente } from "../../testes/dubles.js";
import { TrocarCredencialProvisoria } from "./TrocarCredencialProvisoria.js";

const AGORA = new Date("2026-12-23T18:00:00.000Z");
const PIN_RECEBIDO = "419273";
const SENHA_RECEBIDA = "senha que o dono criou";

const id = (sufixo: number): Identificador =>
  Identificador.criar(
    `018f3a2b-7c1d-7e4f-8a9b-${String(sufixo).padStart(12, "0")}`,
  ).unwrap();

function montar() {
  const ambiente = montarAmbiente(AGORA);

  return {
    ...ambiente,
    trocar: new TrocarCredencialProvisoria(
      ambiente.unitOfWork,
      ambiente.relogio,
      ambiente.hasher,
    ),
  };
}

let sistema: ReturnType<typeof montar>;
let maria: Usuario;

beforeEach(async () => {
  sistema = montar();
  maria = Usuario.criar({
    id: id(42),
    matricula: Matricula.criar("42").unwrap(),
    nome: "Maria",
    papel: Papel.criar(papelPadrao("GERENTE", id(900))).unwrap(),
    hashPin: await sistema.hasher.hash(PIN_RECEBIDO),
    hashSenha: await sistema.hasher.hash(SENHA_RECEBIDA),
  }).unwrap();
  sistema.usuarios.adicionar(maria);
});

async function sessao(numero: number, contexto: ContextoSessao): Promise<SessaoAcesso> {
  const aberta = SessaoAcesso.abrir({
    id: id(numero),
    usuarioId: maria.id,
    familiaId: id(numero),
    dispositivoId: id(700 + numero),
    contexto,
    hashRefresh: await sistema.hasher.hash("refresh"),
    criadaEm: AGORA,
    expiraEm: new Date(AGORA.getTime() + 3_600_000),
  });
  await sistema.sessoes.salvar(aberta);
  return aberta;
}

async function trocar(nova: string, de: SessaoAcesso) {
  return sistema.trocar.executar({
    usuarioId: maria.id,
    sessaoId: de.id,
    contexto: de.contexto,
    nova,
  });
}

describe("a pessoa escolhe a própria credencial", () => {
  it("🔑 no caixa troca o PIN, e a senha recebida continua provisória", async () => {
    const resultado = await trocar("860412", await sessao(1, "PDV"));

    expect(resultado.isOk()).toBe(true);
    expect(maria.hashPin?.valor).toBe("falso:860412");
    expect(maria.precisaTrocarEm("PDV")).toBe(false);
    expect(maria.hashSenha?.valor).toBe(`falso:${SENHA_RECEBIDA}`);
    expect(maria.precisaTrocarEm("RETAGUARDA")).toBe(true);
  });

  it("na retaguarda troca a senha, e não o PIN", async () => {
    const resultado = await trocar(
      "girafa violino janela",
      await sessao(1, "RETAGUARDA"),
    );

    expect(resultado.isOk()).toBe(true);
    expect(maria.hashSenha?.valor).toBe("falso:girafa violino janela");
    expect(maria.hashPin?.valor).toBe(`falso:${PIN_RECEBIDO}`);
  });

  it("🔑 quem entrou antes com a provisória é posto para fora", async () => {
    // O administrador que definiu o PIN também o conhece: a sessão que ele tivesse
    // aberto seguiria em nome da Maria.
    const deQuemDefiniu = await sessao(1, "PDV");
    const dela = await sessao(2, "PDV");

    await trocar("860412", dela);

    expect(deQuemDefiniu.estaValida(AGORA)).toBe(false);
    expect(dela.estaValida(AGORA)).toBe(true);
  });
});

describe("o que é recusado", () => {
  it.each([
    ["PDV", PIN_RECEBIDO, "CREDENCIAL_REPETIDA"],
    ["RETAGUARDA", SENHA_RECEBIDA, "CREDENCIAL_REPETIDA"],
    ["PDV", "123456", "PIN_PREVISIVEL"],
    ["PDV", "12", "PIN_FORMATO_INVALIDO"],
    ["RETAGUARDA", "curta", "SENHA_CURTA"],
  ] as const)("%s: %s → %s", async (contexto, nova, codigo) => {
    const resultado = await trocar(nova, await sessao(1, contexto));

    expect(resultado.isErr() && resultado.error.codigo).toBe(codigo);
    expect(maria.precisaTrocarEm(contexto)).toBe(true);
  });

  it("🔑 quem passa por uma tela aberta não toma a conta do colega", async () => {
    // A credencial já é dela: trocar de novo sem perguntar a atual seria isso.
    const dela = await sessao(1, "PDV");
    await trocar("860412", dela);

    const deNovo = await trocar("975310", dela);

    expect(deNovo.isErr() && deNovo.error.codigo).toBe("TROCA_NAO_PENDENTE");
    expect(maria.hashPin?.valor).toBe("falso:860412");
  });

  it("desativado e sessão desconhecida não trocam nada", async () => {
    const dela = await sessao(1, "PDV");
    const semSessao = await sistema.trocar.executar({
      usuarioId: maria.id,
      sessaoId: id(999),
      contexto: "PDV",
      nova: "860412",
    });
    maria.desativar();
    const desativada = await trocar("860412", dela);

    for (const resultado of [semSessao, desativada]) {
      expect(resultado.isErr() && resultado.error.codigo).toBe("USUARIO_DESCONHECIDO");
    }
  });
});
