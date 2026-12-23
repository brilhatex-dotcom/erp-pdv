import type { RedefinirSenhaDoAdministrador } from "@erp/application";
import { Pin, Senha, TAMANHO_MINIMO_SENHA, TAMANHO_PIN, type Usuario } from "@erp/domain";

import type { Terminal } from "./Terminal.js";

/**
 * A conversa da redefinição de senha, no computador do servidor (ADR-0031).
 *
 * Quem lê isto é o dono da loja, uma vez na vida, preocupado porque não
 * consegue entrar: cada linha diz o que fazer agora, e errar só repete a
 * pergunta. A lista de quem administra também responde quem esqueceu a matrícula.
 *
 * @returns se a senha foi trocada.
 */
export async function redefinirSenha(
  terminal: Terminal,
  acesso: Pick<RedefinirSenhaDoAdministrador, "administradores" | "executar">,
): Promise<boolean> {
  terminal.escrever("ERP PDV — Redefinir a senha do administrador\n");

  const administradores = await acesso.administradores();

  if (administradores.length === 0) {
    terminal.escrever(
      "Ninguém está cadastrado ainda. Abra a Retaguarda: ela pede para criar o administrador.",
    );
    return false;
  }

  const escolhido = await escolher(terminal, administradores);
  if (escolhido === undefined) return desistiu(terminal);

  const senha = await pedirSenha(terminal);
  if (senha === undefined) return desistiu(terminal);

  const pin = await pedirPin(terminal, escolhido);
  if (pin === undefined) return desistiu(terminal);

  const resultado = await acesso.executar({
    id: escolhido.id,
    senha,
    pin: pin === "" ? undefined : pin,
  });

  if (resultado.isErr()) {
    terminal.escrever(`\nA senha NÃO foi trocada. ${resultado.error.mensagem}`);
    return false;
  }

  terminal.escrever(
    `\nPronto! Na Retaguarda, entre com a matrícula ${escolhido.matricula.valor} e a senha nova.` +
      (pin === ""
        ? ""
        : `\nNo Caixa, entre com a matrícula ${escolhido.matricula.valor} e o PIN novo.`) +
      "\n\nA troca ficou registrada na Auditoria.",
  );

  return true;
}

async function escolher(
  terminal: Terminal,
  administradores: readonly Usuario[],
): Promise<Usuario | undefined> {
  terminal.escrever("Quem administra este sistema:");
  for (const usuario of administradores) {
    terminal.escrever(`  Matrícula ${usuario.matricula.valor} — ${usuario.nome}`);
  }
  terminal.escrever("");

  for (;;) {
    const resposta = await terminal.perguntar(
      "Digite a matrícula de quem vai trocar a senha e aperte Enter: ",
    );
    if (resposta === undefined) return undefined;

    const escolhido = administradores.find(
      (usuario) => usuario.matricula.valor === resposta.trim(),
    );
    if (escolhido !== undefined) return escolhido;

    terminal.escrever("Essa matrícula não está na lista acima.\n");
  }
}

async function pedirSenha(terminal: Terminal): Promise<string | undefined> {
  terminal.escrever(
    `\nA senha nova precisa de pelo menos ${String(TAMANHO_MINIMO_SENHA)} caracteres. Quatro palavras funcionam bem.` +
      "\nEnquanto você digita, aparecem só asteriscos.\n",
  );

  for (;;) {
    const senha = await terminal.perguntar("Senha nova: ", { oculto: true });
    if (senha === undefined) return undefined;

    const conferida = Senha.criar(senha);
    if (conferida.isErr()) {
      terminal.escrever(`${conferida.error.mensagem}\n`);
      continue;
    }

    const repetida = await terminal.perguntar("Repita a senha: ", { oculto: true });
    if (repetida === undefined) return undefined;
    if (repetida === senha) return senha;

    terminal.escrever("As duas não são iguais. Vamos de novo.\n");
  }
}

/** Texto vazio é "deixe o PIN como está"; `undefined`, desistência. */
async function pedirPin(
  terminal: Terminal,
  usuario: Usuario,
): Promise<string | undefined> {
  terminal.escrever(
    `\nO PIN é a senha do Caixa, com ${String(TAMANHO_PIN)} números.` +
      (usuario.hashPin === undefined
        ? "\nSe esta pessoa não usa o Caixa, só aperte Enter.\n"
        : "\nPara continuar com o PIN atual, só aperte Enter.\n"),
  );

  for (;;) {
    const pin = await terminal.perguntar("PIN novo: ", { oculto: true });
    if (pin === undefined || pin === "") return pin;

    const conferido = Pin.criar(pin);
    if (conferido.isErr()) {
      terminal.escrever(`${conferido.error.mensagem}\n`);
      continue;
    }

    const repetido = await terminal.perguntar("Repita o PIN: ", { oculto: true });
    if (repetido === undefined) return undefined;
    if (repetido === pin) return pin;

    terminal.escrever("Os dois não são iguais. Vamos de novo.\n");
  }
}

function desistiu(terminal: Terminal): false {
  terminal.escrever("\nNada foi alterado.");
  return false;
}
