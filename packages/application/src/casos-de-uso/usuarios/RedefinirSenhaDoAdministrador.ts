import {
  type DomainError,
  err,
  ErroRegraNegocio,
  type Identificador,
  ok,
  Pin,
  type Result,
  Senha,
  type Usuario,
} from "@erp/domain";

import { auditar } from "../../auditoria/RegistroAuditoria.js";
import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Hasher } from "../../portas/infraestrutura/Hasher.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";

export interface EntradaRedefinirSenhaDoAdministrador {
  readonly id: Identificador;
  readonly senha: string;
  /** Ausente mantém o PIN que a pessoa já tem. */
  readonly pin?: string | undefined;
}

/**
 * Devolve o acesso a quem administra e esqueceu a senha.
 *
 * ### Não autentica ninguém, e por isso não pode virar rota
 *
 * Quem prova o direito de usar isto é o Windows: só um administrador da máquina
 * lê a configuração com a senha do banco (ADR-0031). Exposto por HTTP, seria a
 * porta dos fundos de toda loja instalada.
 *
 * ### Só para quem gere usuários
 *
 * O operador que esqueceu o PIN pede ao administrador, na tela de Usuários. Aqui
 * entra apenas quem não tem a quem pedir.
 */
export class RedefinirSenhaDoAdministrador {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly relogio: Relogio,
    private readonly geradorId: GeradorId,
    private readonly hasher: Hasher,
  ) {}

  /**
   * Quem pode ter a senha redefinida, pela matrícula.
   *
   * O desativado fica de fora: devolver o acesso ao ex-sócio não é recuperar
   * senha. Sempre sobra alguém — ninguém consegue desativar a si mesmo.
   */
  async administradores(): Promise<readonly Usuario[]> {
    const lista = await this.unitOfWork.transacao(async (repositorios) =>
      ok((await repositorios.usuarios.listar()).filter(administra)),
    );

    return lista
      .unwrap()
      .toSorted((a, b) => Number(a.matricula.valor) - Number(b.matricula.valor));
  }

  async executar(
    entrada: EntradaRedefinirSenhaDoAdministrador,
  ): Promise<Result<Usuario, DomainError>> {
    const senha = Senha.criar(entrada.senha);
    if (senha.isErr()) return err(senha.error);

    const pin = entrada.pin === undefined ? undefined : Pin.criar(entrada.pin);
    if (pin?.isErr() === true) return err(pin.error);

    // Fora da transação: o hash é caro de propósito, e seguraria a conexão.
    const hashSenha = await this.hasher.hash(senha.unwrap().valorEmClaro);
    const hashPin =
      pin === undefined ? undefined : await this.hasher.hash(pin.unwrap().valorEmClaro);

    return this.unitOfWork.transacao(async (repositorios) => {
      const usuario = await repositorios.usuarios.porId(entrada.id);

      if (usuario === undefined || !administra(usuario)) {
        return err(
          new ErroRegraNegocio(
            "NAO_E_ADMINISTRADOR",
            "Esta pessoa não administra o sistema. Quem administra define a senha dela em Usuários.",
          ),
        );
      }

      const agora = this.relogio.agora();

      usuario.definirSenha(hashSenha);
      if (hashPin !== undefined) usuario.definirPin(hashPin);
      // Quem chega aqui costuma ter errado a senha até ser bloqueado.
      usuario.desbloquear();

      await repositorios.usuarios.salvar(usuario);
      // Se a senha vazou em vez de ter sido esquecida, quem entrou com ela sai.
      await repositorios.sessoes.revogarDoUsuario(usuario.id, agora);

      // Sem `usuarioId`: o sistema não sabe **quem** estava no computador, e
      // atribuir ao dono da senha seria inventar uma prova.
      await auditar(repositorios, this.geradorId, {
        ocorridoEm: agora,
        acao: "SENHA_REDEFINIDA_NO_SERVIDOR",
        descricao: `Senha de ${usuario.nome} (matrícula ${usuario.matricula.valor}) redefinida no computador do servidor${hashPin === undefined ? "" : ", com o PIN"}`,
        entidade: "usuario",
        entidadeId: usuario.id,
      });

      return ok(usuario);
    });
  }
}

function administra(usuario: Usuario): boolean {
  return usuario.ativo && usuario.temPermissao("usuario:criar");
}
