import {
  type ContextoSessao,
  type DomainError,
  err,
  ErroNaoAutorizado,
  ErroRegraNegocio,
  ErroValidacao,
  type Identificador,
  ok,
  type Result,
  type SessaoAcesso,
  type Usuario,
} from "@erp/domain";

import type { Hasher } from "../../portas/infraestrutura/Hasher.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";

import { calcularHashes } from "./GerirUsuarios.js";

export interface EntradaTrocarCredencialProvisoria {
  readonly usuarioId: Identificador;
  /** A sessão de quem troca: a única que continua aberta. */
  readonly sessaoId: Identificador;
  /** Diz **qual** credencial: o PIN no balcão, a senha na retaguarda. */
  readonly contexto: ContextoSessao;
  readonly nova: string;
}

export interface SaidaTrocarCredencialProvisoria {
  readonly usuario: Usuario;
  readonly sessao: SessaoAcesso;
}

/**
 * A pessoa escolhe a própria credencial, no lugar da que recebeu.
 *
 * ### Só enquanto a credencial é provisória
 *
 * Quem acabou de entrar com a provisória provou conhecê-la. Fora desse momento,
 * trocar sem perguntar a atual deixaria quem passa por uma tela aberta tomar a
 * conta do colega.
 *
 * ### Só a credencial da sessão
 *
 * Quem recebeu um PIN de caixa e pudesse definir a **senha** com ele abriria a
 * retaguarda de alguém sem nunca ter tido a senha dela.
 *
 * ### As outras sessões caem
 *
 * Quem definiu a provisória também a conhece. Se entrou com ela antes, continuaria
 * dentro — em nome da pessoa — depois da troca que existe para impedir isso.
 */
export class TrocarCredencialProvisoria {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly relogio: Relogio,
    private readonly hasher: Hasher,
  ) {}

  async executar(
    entrada: EntradaTrocarCredencialProvisoria,
  ): Promise<Result<SaidaTrocarCredencialProvisoria, DomainError>> {
    const noCaixa = entrada.contexto === "PDV";

    const hashes = await calcularHashes(
      this.hasher,
      noCaixa ? { pin: entrada.nova } : { senha: entrada.nova },
    );
    if (hashes.isErr()) return err(hashes.error);
    const { hashPin, hashSenha } = hashes.unwrap();

    return this.unitOfWork.transacao(async (repositorios) => {
      const usuario = await repositorios.usuarios.porId(entrada.usuarioId);
      const sessao = await repositorios.sessoes.porId(entrada.sessaoId);

      if (usuario?.ativo !== true || sessao === undefined) {
        return err(new ErroNaoAutorizado("USUARIO_DESCONHECIDO", "Sessão inválida."));
      }

      if (!usuario.precisaTrocarEm(entrada.contexto)) {
        return err(
          new ErroRegraNegocio(
            "TROCA_NAO_PENDENTE",
            "Sua credencial já foi trocada. Saia e entre de novo com a que você escolheu.",
          ),
        );
      }

      const recebida = noCaixa ? usuario.hashPin : usuario.hashSenha;
      if (recebida !== undefined && (await this.hasher.confere(entrada.nova, recebida))) {
        return err(
          new ErroValidacao(
            "CREDENCIAL_REPETIDA",
            noCaixa
              ? "Escolha um PIN diferente do que você recebeu."
              : "Escolha uma senha diferente da que você recebeu.",
          ),
        );
      }

      if (hashPin !== undefined) usuario.definirPin(hashPin);
      if (hashSenha !== undefined) usuario.definirSenha(hashSenha);

      await repositorios.usuarios.salvar(usuario);
      await repositorios.sessoes.revogarDoUsuario(
        usuario.id,
        this.relogio.agora(),
        sessao.familiaId,
      );

      return ok({ usuario, sessao });
    });
  }
}
