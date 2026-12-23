import {
  type CodigoPapelPadrao,
  type CredencialHash,
  type DomainError,
  err,
  ErroConflito,
  ErroRegraNegocio,
  ErroValidacao,
  type Identificador,
  Matricula,
  ok,
  Papel,
  papelPadrao,
  Pin,
  type Result,
  Senha,
  Usuario,
} from "@erp/domain";

import { auditar } from "../../auditoria/RegistroAuditoria.js";
import type { GeradorId } from "../../portas/infraestrutura/GeradorId.js";
import type { Hasher } from "../../portas/infraestrutura/Hasher.js";
import type { Relogio } from "../../portas/infraestrutura/Relogio.js";
import type { UnitOfWork } from "../../portas/infraestrutura/UnitOfWork.js";

/**
 * Gestão de usuários.
 *
 * ### Nunca existe senha de fábrica
 *
 * Quem cria o usuário informa a credencial inicial, e ela nasce **marcada para
 * troca**: uma credencial que o administrador digitou é uma credencial que o
 * administrador conhece. Semear o produto com uma senha padrão significaria a
 * mesma senha em toda instalação do país, publicada no primeiro fórum.
 *
 * ### PIN e senha são credenciais diferentes, de propósito
 *
 * O balcão entra com PIN de seis dígitos; a retaguarda, com senha longa
 * (ADR-0011). Um usuário pode ter só uma das duas: o estoquista que nunca opera
 * caixa não precisa de PIN, e dar-lhe um só aumenta a superfície de ataque.
 */

export interface EntradaCadastrarUsuario {
  readonly matricula: string;
  readonly nome: string;
  readonly papelCodigo: CodigoPapelPadrao;
  /** Ao menos uma credencial precisa vir. */
  readonly pin?: string | undefined;
  readonly senha?: string | undefined;
}

export class CadastrarUsuario {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly geradorId: GeradorId,
    private readonly hasher: Hasher,
  ) {}

  async executar(
    entrada: EntradaCadastrarUsuario,
  ): Promise<Result<Usuario, DomainError>> {
    const matricula = Matricula.criar(entrada.matricula);
    if (matricula.isErr()) return err(matricula.error);

    if (entrada.pin === undefined && entrada.senha === undefined) {
      return err(
        new ErroValidacao(
          "USUARIO_SEM_CREDENCIAL",
          "Informe o PIN do balcão, a senha da retaguarda, ou os dois.",
        ),
      );
    }

    const hashes = await calcularHashes(this.hasher, entrada);
    if (hashes.isErr()) return err(hashes.error);
    const { hashPin, hashSenha } = hashes.unwrap();

    return this.unitOfWork.transacao(async (repositorios) => {
      const existente = await repositorios.usuarios.porMatricula(matricula.unwrap());

      if (existente !== undefined) {
        return err(
          new ErroConflito("MATRICULA_EM_USO", "Já existe usuário com esta matrícula.", {
            matricula: matricula.unwrap().valor,
          }),
        );
      }

      const papel = await obterPapel(repositorios, entrada.papelCodigo, this.geradorId);
      if (papel.isErr()) return err(papel.error);

      const usuario = Usuario.criar({
        id: this.geradorId.proximo(),
        matricula: matricula.unwrap(),
        nome: entrada.nome,
        papel: papel.unwrap(),
        hashPin,
        hashSenha,
        // Nasce exigindo troca. Ver o cabeçalho deste arquivo.
        precisaTrocarCredencial: true,
      });

      if (usuario.isErr()) return err(usuario.error[0] ?? erroGenerico());

      await repositorios.usuarios.salvar(usuario.unwrap());

      return ok(usuario.unwrap());
    });
  }
}

export interface EntradaAlterarUsuario {
  readonly id: Identificador;
  readonly nome: string;
  readonly papelCodigo: CodigoPapelPadrao;
  readonly ativo: boolean;
  /** Quem está executando — não pode se desativar nem se rebaixar. */
  readonly executadoPor: Identificador;
}

/**
 * Altera nome, papel e situação.
 *
 * A credencial **não** entra aqui: trocar senha é outra operação, com outra
 * pergunta ("qual é a nova?") e outro risco. Misturá-las faria a tela de editar
 * nome pedir senha.
 */
export class AlterarUsuario {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly geradorId: GeradorId,
  ) {}

  async executar(entrada: EntradaAlterarUsuario): Promise<Result<Usuario, DomainError>> {
    return this.unitOfWork.transacao(async (repositorios) => {
      const usuario = await repositorios.usuarios.porId(entrada.id);

      if (usuario === undefined) {
        return err(
          new ErroValidacao("USUARIO_NAO_ENCONTRADO", "Usuário não encontrado."),
        );
      }

      const ehEleMesmo = entrada.executadoPor.equals(entrada.id);

      // Desativar-se é como trancar a chave dentro do carro. Se for o único
      // administrador, não há quem reabra — e o suporte vira intervenção no
      // banco, na loja do cliente.
      if (ehEleMesmo && !entrada.ativo) {
        return err(
          new ErroRegraNegocio(
            "NAO_PODE_DESATIVAR_A_SI",
            "Você não pode desativar o próprio acesso. Peça a outro administrador.",
          ),
        );
      }

      const papel = await obterPapel(repositorios, entrada.papelCodigo, this.geradorId);
      if (papel.isErr()) return err(papel.error);

      // Mesmo motivo: rebaixar-se sozinho tira a permissão de voltar atrás.
      if (ehEleMesmo && !papel.unwrap().permissoes.has("usuario:criar")) {
        return err(
          new ErroRegraNegocio(
            "NAO_PODE_REBAIXAR_A_SI",
            "Você não pode retirar a própria permissão de gerir usuários.",
          ),
        );
      }

      const problema = usuario.alterarNome(entrada.nome);
      if (problema.isErr()) return err(problema.error);

      usuario.alterarPapel(papel.unwrap());

      if (entrada.ativo) usuario.reativar();
      else usuario.desativar();

      // Desativar alguém que ficou bloqueado por tentativas e depois reativar
      // deve devolver acesso limpo — senão o operador reativado continua preso.
      if (entrada.ativo) usuario.desbloquear();

      await repositorios.usuarios.salvar(usuario);

      return ok(usuario);
    });
  }
}

export interface EntradaDefinirCredencial {
  readonly id: Identificador;
  readonly pin?: string | undefined;
  readonly senha?: string | undefined;
  /** Quem está definindo. Quando é a própria pessoa, a credencial já é dela. */
  readonly executadoPor: Identificador;
}

/**
 * Define ou repõe PIN e senha, por quem gere usuários.
 *
 * A credencial definida para **outra** pessoa nasce provisória: quem a digitou
 * acabou de conhecê-la, e o próximo acesso obriga a escolher outra (ADR-0032).
 */
export class DefinirCredencial {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly relogio: Relogio,
    private readonly geradorId: GeradorId,
    private readonly hasher: Hasher,
  ) {}

  async executar(entrada: EntradaDefinirCredencial): Promise<Result<void, DomainError>> {
    if (entrada.pin === undefined && entrada.senha === undefined) {
      return err(
        new ErroValidacao("SEM_CREDENCIAL", "Informe o PIN, a senha, ou os dois."),
      );
    }

    const hashes = await calcularHashes(this.hasher, entrada);
    if (hashes.isErr()) return err(hashes.error);
    const { hashPin, hashSenha } = hashes.unwrap();

    return this.unitOfWork.transacao(async (repositorios) => {
      const usuario = await repositorios.usuarios.porId(entrada.id);

      if (usuario === undefined) {
        return err(
          new ErroValidacao("USUARIO_NAO_ENCONTRADO", "Usuário não encontrado."),
        );
      }

      if (entrada.executadoPor.equals(entrada.id)) {
        if (hashPin !== undefined) usuario.definirPin(hashPin);
        if (hashSenha !== undefined) usuario.definirSenha(hashSenha);
        await repositorios.usuarios.salvar(usuario);
        return ok(undefined);
      }

      if (hashPin !== undefined) usuario.definirPinProvisorio(hashPin);
      if (hashSenha !== undefined) usuario.definirSenhaProvisoria(hashSenha);

      // E destrava: o caso real desta operação é "o operador esqueceu o PIN e
      // ficou bloqueado". Sem isto, o administrador reporia a credencial e o
      // operador continuaria preso até o bloqueio expirar sozinho — que é
      // como o suporte é acionado duas vezes pelo mesmo problema.
      usuario.desbloquear();

      await repositorios.usuarios.salvar(usuario);

      // Até a pessoa trocar, duas a conhecem: o que for feito no nome dela nesse
      // intervalo só se esclarece sabendo quem definiu, e quando.
      await auditar(repositorios, this.geradorId, {
        ocorridoEm: this.relogio.agora(),
        acao: "CREDENCIAL_REPOSTA",
        usuarioId: entrada.executadoPor,
        descricao: `${oQueMudou(hashPin, hashSenha)} de ${usuario.nome} (matrícula ${usuario.matricula.valor}), até ela trocar no próximo acesso`,
        entidade: "usuario",
        entidadeId: usuario.id,
      });

      return ok(undefined);
    });
  }
}

function oQueMudou(
  hashPin: CredencialHash | undefined,
  hashSenha: CredencialHash | undefined,
): string {
  if (hashSenha === undefined) return "PIN provisório";
  return hashPin === undefined ? "Senha provisória" : "PIN e senha provisórios";
}

/**
 * Confere e calcula o hash do que veio.
 *
 * Chamada **fora** da transação: o hash é caro de propósito, e dentro seguraria a
 * conexão do banco por centenas de milissegundos.
 */
export async function calcularHashes(
  hasher: Hasher,
  entrada: { readonly pin?: string | undefined; readonly senha?: string | undefined },
): Promise<
  Result<
    {
      readonly hashPin: CredencialHash | undefined;
      readonly hashSenha: CredencialHash | undefined;
    },
    DomainError
  >
> {
  const pin = entrada.pin === undefined ? undefined : Pin.criar(entrada.pin);
  if (pin?.isErr() === true) return err(pin.error);

  const senha = entrada.senha === undefined ? undefined : Senha.criar(entrada.senha);
  if (senha?.isErr() === true) return err(senha.error);

  return ok({
    hashPin: pin === undefined ? undefined : await hasher.hash(pin.unwrap().valorEmClaro),
    hashSenha:
      senha === undefined ? undefined : await hasher.hash(senha.unwrap().valorEmClaro),
  });
}

interface RepositorioDePapeis {
  porCodigo(codigo: string): Promise<Papel | undefined>;
  salvar(papel: Papel): Promise<void>;
}

async function obterPapel(
  repositorios: { readonly papeis: RepositorioDePapeis },
  codigo: CodigoPapelPadrao,
  geradorId: GeradorId,
): Promise<Result<Papel, DomainError>> {
  const existente = await repositorios.papeis.porCodigo(codigo);
  if (existente !== undefined) return ok(existente);

  // Papel padrão que ainda não foi gravado nesta instalação: cria na hora. É o
  // que permite ao produto funcionar sem seed — e seed com dado de negócio é o
  // que faz duas instalações divergirem sem ninguém perceber.
  const novo = Papel.criar(papelPadrao(codigo, geradorId.proximo()));

  /* v8 ignore next -- papel padrão é constante e sempre válido */
  if (novo.isErr()) return err(novo.error[0] ?? erroGenerico());

  await repositorios.papeis.salvar(novo.unwrap());

  return ok(novo.unwrap());
}

function erroGenerico(): DomainError {
  return new ErroValidacao("USUARIO_INVALIDO", "Dados do usuário inválidos.");
}
