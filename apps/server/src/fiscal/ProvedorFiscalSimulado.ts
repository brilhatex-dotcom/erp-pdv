import type {
  ComandoDeCancelamento,
  ComandoDeEmissao,
  ComandoDeInutilizacao,
  ProvedorFiscal,
  Relogio,
} from "@erp/application";
import {
  obterUF,
  err,
  ErroFiscal,
  type EventoConfirmado,
  type Identificador,
  type NCM,
  ok,
  type Result,
  type RetornoDaNota,
} from "@erp/domain";
import { createHash } from "node:crypto";

/** O prazo da NFC-e na maioria dos estados. Aqui é treino, e não regra. */
const PRAZO_PARA_CANCELAR_MS = 30 * 60 * 1000;

interface NotaGuardada {
  readonly retorno: RetornoDaNota;
  readonly autorizadaEm?: Date | undefined;
}

/**
 * A SEFAZ de mentira do modo treinamento (ADR-0040).
 *
 * ### Nunca na loja de verdade
 *
 * Só o container do treino a monta. Nota simulada entregue a um cliente de
 * verdade é venda sem nota com cara de venda com nota.
 *
 * ### A chave e o protocolo saem da referência
 *
 * O mesmo pedido dá sempre a mesma nota, como o provedor de verdade promete. É
 * também o que permite guardar tudo em memória: se o servidor reiniciar, a
 * consulta não a encontra, o ERP pede de novo e recebe a mesma chave.
 */
export class ProvedorFiscalSimulado implements ProvedorFiscal {
  /** Desligada, faz o papel da loja sem internet. */
  internetLigada = true;
  readonly #notas = new Map<string, NotaGuardada>();

  constructor(
    private readonly relogio: Relogio,
    /** `AAAA-MM-DD` no calendário da loja. */
    private readonly diaDe: (instante: Date) => string,
  ) {}

  emitir(comando: ComandoDeEmissao): Promise<Result<RetornoDaNota, ErroFiscal>> {
    const inexistente = comando.nota.itens.find((item) => !ncmExiste(item.ncm));
    if (inexistente !== undefined) {
      return responder(
        err(
          new ErroFiscal(
            "REJEICAO_VALIDACAO",
            `${inexistente.descricao}: o NCM ${inexistente.ncm.formatar()} não existe.`,
          ),
        ),
      );
    }

    const chave = this.#montarChave(comando);
    const retorno: RetornoDaNota = {
      situacao: "CONTINGENCIA",
      chave,
      xml: xmlDaNota(comando, chave),
    };

    return responder(ok(this.#guardar(comando.referencia, retorno)));
  }

  consultar(
    referencia: Identificador,
  ): Promise<Result<RetornoDaNota | undefined, ErroFiscal>> {
    if (!this.internetLigada) return responder(err(semInternet()));

    const guardada = this.#notas.get(referencia.valor);

    return responder(
      ok(
        guardada === undefined ? undefined : this.#guardar(referencia, guardada.retorno),
      ),
    );
  }

  cancelar(
    comando: ComandoDeCancelamento,
  ): Promise<Result<EventoConfirmado, ErroFiscal>> {
    if (!this.internetLigada) return responder(err(semInternet()));

    const autorizadaEm = this.#notas.get(comando.referencia.valor)?.autorizadaEm;
    if (
      autorizadaEm !== undefined &&
      this.relogio.agora().getTime() - autorizadaEm.getTime() > PRAZO_PARA_CANCELAR_MS
    ) {
      return responder(
        err(
          new ErroFiscal(
            "REJEICAO_VALIDACAO",
            "Passou o prazo de 30 minutos para cancelar a nota. Fale com o contador.",
          ),
        ),
      );
    }

    return responder(
      ok(evento("cancelamento", comando.referencia, comando.justificativa)),
    );
  }

  inutilizar(
    comando: ComandoDeInutilizacao,
  ): Promise<Result<EventoConfirmado, ErroFiscal>> {
    if (!this.internetLigada) return responder(err(semInternet()));

    return responder(
      ok(evento("inutilizacao", comando.referencia, comando.justificativa)),
    );
  }

  /** Autoriza agora, se a internet deixar; senão, fica em contingência. */
  #guardar(referencia: Identificador, retorno: RetornoDaNota): RetornoDaNota {
    const guardada = this.#notas.get(referencia.valor);
    if (guardada?.retorno.situacao === "AUTORIZADO") return guardada.retorno;

    const atual: RetornoDaNota = this.internetLigada
      ? {
          ...retorno,
          situacao: "AUTORIZADO",
          protocolo: digitosDe(`protocolo ${referencia.valor}`, 15),
        }
      : retorno;
    this.#notas.set(referencia.valor, {
      retorno: atual,
      autorizadaEm: this.internetLigada ? this.relogio.agora() : undefined,
    });

    return atual;
  }

  /** Os 44 dígitos do layout: estado, mês, CNPJ, modelo, série, número, código e DV. */
  #montarChave({ nota, serie, numero, referencia, emitidaEm }: ComandoDeEmissao): string {
    const { emitente } = nota;
    const corpo = [
      String(obterUF(emitente.endereco.uf).codigoIbge),
      this.diaDe(emitidaEm).replaceAll("-", "").slice(2, 6),
      emitente.cnpj.caracteres,
      "65",
      String(serie).padStart(3, "0"),
      String(numero).padStart(9, "0"),
      "1",
      digitosDe(`codigo ${referencia.valor}`, 8),
    ].join("");

    return `${corpo}${digitoDaChave(corpo)}`;
  }
}

function responder<T>(resultado: Result<T, ErroFiscal>): Promise<Result<T, ErroFiscal>> {
  return Promise.resolve(resultado);
}

function semInternet(): ErroFiscal {
  return new ErroFiscal(
    "SERVICO_INDISPONIVEL",
    "Sem internet. O sistema tenta de novo sozinho.",
  );
}

/**
 * Os capítulos que a tabela da Receita não tem, e o número batido no teclado.
 *
 * Não é a tabela inteira de propósito: basta para o treino provocar a recusa.
 */
function ncmExiste(ncm: NCM): boolean {
  const capitulo = Number(ncm.valor.slice(0, 2));

  return capitulo <= 97 && capitulo !== 77 && !/^(\d)\1+$/.test(ncm.valor);
}

function digitosDe(semente: string, quantos: number): string {
  const resumo = BigInt(`0x${createHash("sha256").update(semente).digest("hex")}`);

  return (resumo % 10n ** BigInt(quantos)).toString().padStart(quantos, "0");
}

/** Módulo 11 com pesos de 2 a 9, da direita para a esquerda. */
function digitoDaChave(corpo: string): string {
  const soma = Array.from(corpo)
    .reverse()
    .reduce((total, digito, posicao) => total + Number(digito) * (2 + (posicao % 8)), 0);
  const resto = soma % 11;

  return resto < 2 ? "0" : String(11 - resto);
}

function xmlDaNota({ nota, serie, numero }: ComandoDeEmissao, chave: string): string {
  const itens = nota.itens
    .map(
      (item) =>
        `<det nItem="${String(item.numero)}"><xProd>${escapar(item.descricao)}</xProd>` +
        `<NCM>${item.ncm.valor}</NCM><CFOP>${item.natureza}</CFOP>` +
        `<CSOSN>${item.situacaoIcms}</CSOSN></det>`,
    )
    .join("");

  return (
    `<notaDeTreinamento aviso="SEM VALOR FISCAL" tpAmb="2" chave="${chave}">` +
    `<serie>${String(serie)}</serie><nNF>${String(numero)}</nNF>` +
    `<emit>${escapar(nota.emitente.exibicao)}</emit>${itens}` +
    `<vNFCentavos>${nota.total.centavos.toString()}</vNFCentavos></notaDeTreinamento>`
  );
}

function evento(
  tipo: string,
  referencia: Identificador,
  justificativa: string,
): EventoConfirmado {
  const protocolo = digitosDe(`${tipo} ${referencia.valor}`, 15);

  return {
    protocolo,
    xml:
      `<eventoDeTreinamento aviso="SEM VALOR FISCAL" tpAmb="2" tipo="${tipo}" ` +
      `protocolo="${protocolo}">${escapar(justificativa)}</eventoDeTreinamento>`,
  };
}

function escapar(texto: string): string {
  return texto
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
