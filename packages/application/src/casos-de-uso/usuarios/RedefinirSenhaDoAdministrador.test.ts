import {
  type CodigoPapelPadrao,
  Identificador,
  Matricula,
  Papel,
  papelPadrao,
  SessaoAcesso,
  Usuario,
} from "@erp/domain";
import { beforeEach, describe, expect, it } from "vitest";

import { montarAmbiente } from "../../testes/dubles.js";
import { RedefinirSenhaDoAdministrador } from "./RedefinirSenhaDoAdministrador.js";

const AGORA = new Date("2026-12-23T18:00:00.000Z");
const SENHA_NOVA = "cavalo bateria grampo";

const id = (sufixo: number): Identificador =>
  Identificador.criar(
    `018f3a2b-7c1d-7e4f-8a9b-${String(sufixo).padStart(12, "0")}`,
  ).unwrap();

function montar() {
  const ambiente = montarAmbiente(AGORA);

  return {
    ...ambiente,
    redefinir: new RedefinirSenhaDoAdministrador(
      ambiente.unitOfWork,
      ambiente.relogio,
      ambiente.geradorId,
      ambiente.hasher,
    ),
  };
}

let sistema: ReturnType<typeof montar>;

beforeEach(() => {
  sistema = montar();
});

async function com(
  matricula: string,
  papel: CodigoPapelPadrao = "ADMIN",
  ativo = true,
): Promise<Usuario> {
  const usuario = Usuario.criar({
    id: id(Number(matricula)),
    matricula: Matricula.criar(matricula).unwrap(),
    nome: `Pessoa ${matricula}`,
    papel: Papel.criar(papelPadrao(papel, id(900))).unwrap(),
    hashSenha: await sistema.hasher.hash("senha-que-foi-esquecida"),
    hashPin: await sistema.hasher.hash("419273"),
    precisaTrocarCredencial: false,
    ativo,
  }).unwrap();

  sistema.usuarios.adicionar(usuario);
  return usuario;
}

describe("quem pode ter a senha redefinida", () => {
  it("🔑 só quem gere usuários, e na ordem da matrícula", async () => {
    // O operador tem a quem pedir; aqui entra quem não tem.
    await com("10");
    await com("2");
    await com("3", "OPERADOR_CAIXA");
    await com("4", "GERENTE");

    const lista = await sistema.redefinir.administradores();

    expect(lista.map((usuario) => usuario.matricula.valor)).toEqual(["2", "10"]);
  });

  it("🔑 o administrador desativado não volta por aqui", async () => {
    // Devolver o acesso ao ex-sócio não é recuperar senha.
    const exSocio = await com("1", "ADMIN", false);

    expect(await sistema.redefinir.administradores()).toEqual([]);
    const resultado = await sistema.redefinir.executar({
      id: exSocio.id,
      senha: SENHA_NOVA,
    });

    expect(resultado.isErr() && resultado.error.codigo).toBe("NAO_E_ADMINISTRADOR");
    expect(exSocio.ativo).toBe(false);
  });

  it("recusa o operador, e quem não existe", async () => {
    const operador = await com("3", "OPERADOR_CAIXA");

    for (const alvo of [operador.id, id(777)]) {
      const resultado = await sistema.redefinir.executar({ id: alvo, senha: SENHA_NOVA });
      expect(resultado.isErr() && resultado.error.codigo).toBe("NAO_E_ADMINISTRADOR");
    }
    expect(sistema.auditoria.registros).toHaveLength(0);
  });
});

describe("a troca", () => {
  it("🔑 a senha nova vale, a antiga não, e o PIN fica como estava", async () => {
    const admin = await com("1");

    const resultado = await sistema.redefinir.executar({
      id: admin.id,
      senha: SENHA_NOVA,
    });

    expect(resultado.isOk()).toBe(true);
    const salvo = await sistema.usuarios.porId(admin.id);
    expect(salvo?.hashSenha?.valor).toBe(`falso:${SENHA_NOVA}`);
    expect(salvo?.hashPin?.valor).toBe("falso:419273");
    // Foi a própria pessoa que escolheu: não há segredo de terceiro para trocar.
    expect(salvo?.precisaTrocarCredencial).toBe(false);
  });

  it("troca o PIN junto, quando ele vem", async () => {
    const admin = await com("1");

    await sistema.redefinir.executar({ id: admin.id, senha: SENHA_NOVA, pin: "860412" });

    const salvo = await sistema.usuarios.porId(admin.id);
    expect(salvo?.hashPin?.valor).toBe("falso:860412");
    expect(sistema.auditoria.registros[0]?.descricao).toContain("com o PIN");
  });

  it("🔑 destrava quem errou até ser bloqueado", async () => {
    const admin = await com("1");
    for (let vez = 0; vez < 5; vez += 1) admin.registrarTentativaFalha(AGORA);
    expect(admin.estaBloqueado(AGORA)).toBe(true);

    await sistema.redefinir.executar({ id: admin.id, senha: SENHA_NOVA });

    expect((await sistema.usuarios.porId(admin.id))?.estaBloqueado(AGORA)).toBe(false);
  });

  it("🔑 derruba as sessões abertas: quem entrou com a senha antiga sai", async () => {
    const admin = await com("1");
    const sessao = SessaoAcesso.abrir({
      id: id(501),
      usuarioId: admin.id,
      dispositivoId: id(502),
      contexto: "RETAGUARDA",
      familiaId: id(503),
      hashRefresh: await sistema.hasher.hash("refresh"),
      criadaEm: AGORA,
      expiraEm: new Date(AGORA.getTime() + 3_600_000),
    });
    await sistema.sessoes.salvar(sessao);
    expect(sessao.estaValida(AGORA)).toBe(true);

    await sistema.redefinir.executar({ id: admin.id, senha: SENHA_NOVA });

    expect((await sistema.sessoes.porId(sessao.id))?.estaValida(AGORA)).toBe(false);
  });

  it("🔑 fica na auditoria, sem dizer que foi o dono da senha", async () => {
    // O sistema não sabe quem estava no computador.
    const admin = await com("1");

    await sistema.redefinir.executar({ id: admin.id, senha: SENHA_NOVA });

    expect(sistema.auditoria.registros).toHaveLength(1);
    expect(sistema.auditoria.registros[0]).toMatchObject({
      acao: "SENHA_REDEFINIDA_NO_SERVIDOR",
      ocorridoEm: AGORA,
      descricao: "Senha de Pessoa 1 (matrícula 1) redefinida no computador do servidor",
      entidade: "usuario",
    });
    expect(sistema.auditoria.registros[0]?.usuarioId).toBeUndefined();
    expect(JSON.stringify(sistema.auditoria.registros)).not.toContain(SENHA_NOVA);
  });

  it("senha curta ou PIN óbvio não trocam nada", async () => {
    const admin = await com("1");

    const curta = await sistema.redefinir.executar({ id: admin.id, senha: "curta" });
    const obvio = await sistema.redefinir.executar({
      id: admin.id,
      senha: SENHA_NOVA,
      pin: "123456",
    });

    expect(curta.isErr() && curta.error.codigo).toBe("SENHA_CURTA");
    expect(obvio.isErr() && obvio.error.codigo).toBe("PIN_PREVISIVEL");
    expect((await sistema.usuarios.porId(admin.id))?.hashSenha?.valor).toBe(
      "falso:senha-que-foi-esquecida",
    );
  });
});
