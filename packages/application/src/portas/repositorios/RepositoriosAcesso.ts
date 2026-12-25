import type {
  EstacaoDeCaixa,
  Identificador,
  Matricula,
  Papel,
  SessaoAcesso,
  Usuario,
} from "@erp/domain";

export interface UsuarioRepository {
  porId(id: Identificador): Promise<Usuario | undefined>;
  /** Busca pela matrícula digitada no balcão. */
  porMatricula(matricula: Matricula): Promise<Usuario | undefined>;
  /** Todos, para a tela de gestão. Uma loja tem dezenas, não milhares. */
  listar(): Promise<readonly Usuario[]>;
  /**
   * Quantos existem.
   *
   * Zero tem significado próprio: é a instalação recém-feita, e é a **única**
   * situação em que o primeiro administrador pode ser criado sem autenticação.
   */
  quantidade(): Promise<number>;
  salvar(usuario: Usuario): Promise<void>;
}

export interface PapelRepository {
  porId(id: Identificador): Promise<Papel | undefined>;
  porCodigo(codigo: string): Promise<Papel | undefined>;
  todos(): Promise<readonly Papel[]>;
  salvar(papel: Papel): Promise<void>;
}

export interface SessaoAcessoRepository {
  porId(id: Identificador): Promise<SessaoAcesso | undefined>;
  salvar(sessao: SessaoAcesso): Promise<void>;

  /**
   * Revoga **todas** as sessões de uma família de uma vez.
   *
   * É a resposta ao reúso de refresh token, e precisa ser uma operação só:
   * revogar uma a uma deixaria uma janela em que o ladrão ainda renova.
   */
  revogarFamilia(familiaId: Identificador, agora: Date): Promise<void>;

  /**
   * Encerra tudo de um usuário — troca de senha, demissão, suspeita.
   *
   * `excetoFamilia` poupa a sessão de quem está trocando a própria credencial.
   */
  revogarDoUsuario(
    usuarioId: Identificador,
    agora: Date,
    excetoFamilia?: Identificador,
  ): Promise<void>;
}

/** Os computadores de caixa ligados ao servidor (ADR-0036). */
export interface EstacaoRepository {
  /** Todas, na ordem em que foram criadas. São uma ou duas por loja. */
  todas(): Promise<readonly EstacaoDeCaixa[]>;
  porId(id: Identificador): Promise<EstacaoDeCaixa | undefined>;
  /**
   * A estação que espera este código, **travada** até o fim da transação: dois
   * computadores que digitam o mesmo código ao mesmo tempo não podem os dois
   * sair ligados.
   */
  porCodigo(resumo: string): Promise<EstacaoDeCaixa | undefined>;
  salvar(estacao: EstacaoDeCaixa): Promise<void>;
  /**
   * Diz se a chave é de um caixa ligado, e anota que ele deu sinal.
   *
   * Roda a cada pedido do Agente, e por isso não passa pela entidade.
   */
  reconhecer(credencial: string, agora: Date): Promise<boolean>;
}
