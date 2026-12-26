import type { Empresa } from "../cadastros/Empresa.js";
import { AggregateRoot } from "../shared/AggregateRoot.js";
import { ErroRegraNegocio } from "../shared/DomainError.js";
import type { Identificador } from "../shared/Identificador.js";
import { err, ok, type Result } from "../shared/Result.js";

import { regimeAtendido } from "./tabelaNfce.js";

/**
 * O módulo fiscal da loja: ligado ou desligado (ADR-0016).
 *
 * Nasce desligado. Quem não emite nota usa o resto do sistema sem ver uma
 * palavra sobre imposto.
 */
export class ConfiguracaoFiscal extends AggregateRoot {
  #ativo: boolean;

  private constructor(id: Identificador, ativo: boolean) {
    super(id);
    this.#ativo = ativo;
  }

  static desligada(id: Identificador): ConfiguracaoFiscal {
    return new ConfiguracaoFiscal(id, false);
  }

  static reconstituir(id: Identificador, ativo: boolean): ConfiguracaoFiscal {
    return new ConfiguracaoFiscal(id, ativo);
  }

  get ativo(): boolean {
    return this.#ativo;
  }

  ligar(empresa: Empresa | undefined): Result<void, ErroRegraNegocio> {
    const impedimento = impedimentoParaEmitir(empresa);
    if (impedimento !== undefined) return err(impedimento);

    this.#ativo = true;

    return ok(undefined);
  }

  /** Desligar é sempre possível, e não apaga nada do que foi preenchido. */
  desligar(): void {
    this.#ativo = false;
  }
}

/** Por que esta loja ainda não pode emitir. Ausente: pode. */
export function impedimentoParaEmitir(
  empresa: Empresa | undefined,
): ErroRegraNegocio | undefined {
  if (empresa === undefined) {
    return new ErroRegraNegocio(
      "FISCAL_SEM_EMPRESA",
      "Cadastre os dados da empresa antes de ligar a nota fiscal.",
    );
  }

  if (!regimeAtendido(empresa.regimeTributario)) {
    return new ErroRegraNegocio(
      "FISCAL_REGIME_NAO_ATENDIDO",
      "Por enquanto a nota fiscal atende só empresas do Simples Nacional e MEI.",
      { regime: empresa.regimeTributario },
    );
  }

  if (!empresa.aptaAEmitir) {
    return new ErroRegraNegocio(
      "FISCAL_SEM_INSCRICAO",
      "Informe a inscrição estadual no cadastro da empresa antes de ligar a nota fiscal.",
    );
  }

  return undefined;
}
