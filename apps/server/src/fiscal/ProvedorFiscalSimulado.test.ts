import type { ComandoDeEmissao } from "@erp/application";
import {
  CNPJ,
  Dinheiro,
  Empresa,
  Endereco,
  Identificador,
  NCM,
  Quantidade,
} from "@erp/domain";
import { beforeEach, describe, expect, it } from "vitest";

import { ProvedorFiscalSimulado } from "./ProvedorFiscalSimulado.js";

const id = (sufixo: string) =>
  Identificador.criar(`018f3a2b-7c1d-7e4f-8a9b-1c2d3e6f${sufixo}`).unwrap();
const REFERENCIA = id("0001");
const reais = (valor: string) => Dinheiro.deReais(valor).unwrap();
const AGORA = new Date("2026-12-31T23:30:00.000Z");

const EMPRESA = Empresa.criar({
  id: id("00ee"),
  razaoSocial: "Bar & Mercearia <Teste>",
  cnpj: CNPJ.criar("11222333000181").unwrap(),
  regimeTributario: "SIMPLES_NACIONAL",
  endereco: Endereco.criar({
    logradouro: "Rua das Flores",
    numero: "10",
    bairro: "Centro",
    municipio: "São Paulo",
    uf: "SP",
    cep: "01001000",
  }).unwrap(),
}).unwrap();

function comando(ncm = "22021000", referencia = REFERENCIA): ComandoDeEmissao {
  return {
    referencia,
    serie: 2,
    numero: 37,
    emitidaEm: AGORA,
    nota: {
      emitente: EMPRESA,
      itens: [
        {
          numero: 1,
          codigo: "REF001",
          descricao: 'Refri "2L" & cia',
          ncm: NCM.criar(ncm).unwrap(),
          origem: "0",
          natureza: "5102",
          situacaoIcms: "102",
          quantidade: Quantidade.deMilesimos(1000n, "UN").unwrap(),
          valorUnitario: reais("9,90"),
          valorBruto: reais("9,90"),
          desconto: reais("0,00"),
        },
      ],
      pagamentos: [{ forma: "01", valor: reais("9,90") }],
      troco: reais("0,00"),
      total: reais("9,90"),
    },
  };
}

/** Confere o DV pelo caminho inverso: a soma ponderada com o DV fecha em 11. */
function chaveConfere(chave: string): boolean {
  const digitos = Array.from(chave, Number);
  const dv = digitos.pop() ?? -1;
  const soma = digitos
    .reverse()
    .reduce((total, digito, posicao) => total + digito * (2 + (posicao % 8)), 0);

  return soma % 11 < 2 ? dv === 0 : (soma + dv) % 11 === 0;
}

let agora: Date;
let provedor: ProvedorFiscalSimulado;

const montar = () =>
  new ProvedorFiscalSimulado({ agora: () => agora }, (instante) =>
    instante.toISOString().slice(0, 10),
  );

beforeEach(() => {
  agora = AGORA;
  provedor = montar();
});

describe("ProvedorFiscalSimulado", () => {
  it("🔑 autoriza com uma chave no formato de verdade, e o XML diz que não vale", async () => {
    const nota = (await provedor.emitir(comando())).unwrap();

    expect(nota.situacao).toBe("AUTORIZADO");
    // SP, dez/2026, CNPJ, modelo 65, série 2, número 37, emissão normal.
    expect(nota.chave).toMatch(/^35261211222333000181650020000000371\d{9}$/);
    expect(chaveConfere(nota.chave)).toBe(true);
    expect(nota.protocolo).toMatch(/^\d{15}$/);
    expect(nota.xml).toContain("SEM VALOR FISCAL");
    expect(nota.xml).toContain("Refri &quot;2L&quot; &amp; cia");
    expect(nota.xml).toContain("Bar &amp; Mercearia &lt;Teste&gt;");
  });

  it("🔑 o dígito da chave confere em qualquer nota", async () => {
    for (let numero = 0; numero < 60; numero += 1) {
      const referencia = id(`1${String(numero).padStart(3, "0")}`);
      const nota = await provedor.emitir({ ...comando("22021000", referencia), numero });

      expect(chaveConfere(nota.unwrap().chave)).toBe(true);
    }
  });

  it("🔑 o mesmo pedido dá a mesma nota, mesmo depois de reiniciar", async () => {
    const primeira = (await provedor.emitir(comando())).unwrap();
    const repetida = (await provedor.emitir(comando())).unwrap();
    const depoisDeReiniciar = montar();

    expect(repetida).toEqual(primeira);
    expect((await depoisDeReiniciar.consultar(REFERENCIA)).unwrap()).toBeUndefined();
    expect((await depoisDeReiniciar.emitir(comando())).unwrap()).toEqual(primeira);
  });

  it.each(["99999999", "77010000", "98010000", "11111111"])(
    "recusa o NCM %s, que não existe",
    async (ncm) => {
      const recusada = await provedor.emitir(comando(ncm));

      expect(recusada.isErr() && recusada.error.categoria).toBe("REJEICAO_VALIDACAO");
      expect(recusada.isErr() && recusada.error.mensagem).toContain("não existe");
    },
  );

  it("🔑 sem internet: emite em contingência, e confirma quando ela volta", async () => {
    provedor.internetLigada = false;
    const emitida = (await provedor.emitir(comando())).unwrap();
    expect(emitida.situacao).toBe("CONTINGENCIA");
    expect(emitida.protocolo).toBeUndefined();
    const semRede = await provedor.consultar(REFERENCIA);
    expect(semRede.isErr() && semRede.error.categoria).toBe("SERVICO_INDISPONIVEL");

    provedor.internetLigada = true;
    const confirmada = (await provedor.consultar(REFERENCIA)).unwrap();
    expect(confirmada?.situacao).toBe("AUTORIZADO");
    expect(confirmada?.chave).toBe(emitida.chave);
  });

  it("cancela dentro do prazo, e recusa depois dele", async () => {
    const { chave, protocolo = "" } = (await provedor.emitir(comando())).unwrap();
    const pedido = {
      referencia: REFERENCIA,
      chave,
      protocolo,
      justificativa: "Venda cancelada na loja: erro",
    };

    agora = new Date(AGORA.getTime() + 30 * 60 * 1000);
    expect((await provedor.cancelar(pedido)).unwrap().xml).toContain("SEM VALOR FISCAL");

    agora = new Date(AGORA.getTime() + 30 * 60 * 1000 + 1);
    const tarde = await provedor.cancelar(pedido);
    expect(tarde.isErr() && tarde.error.mensagem).toContain("Passou o prazo");

    // Reiniciado, ele não sabe a hora da autorização: no treino, deixa passar.
    expect((await montar().cancelar(pedido)).isOk()).toBe(true);
  });

  it("inutiliza um número; sem internet, nem isso nem cancelar", async () => {
    const inutilizar = {
      referencia: REFERENCIA,
      serie: 1,
      numero: 1,
      justificativa: "Venda cancelada na loja: erro",
    };
    expect((await provedor.inutilizar(inutilizar)).unwrap().protocolo).toMatch(
      /^\d{15}$/,
    );

    provedor.internetLigada = false;
    expect((await provedor.inutilizar(inutilizar)).isErr()).toBe(true);
    expect(
      (
        await provedor.cancelar({
          referencia: REFERENCIA,
          chave: "",
          protocolo: "",
          justificativa: "",
        })
      ).isErr(),
    ).toBe(true);
  });
});
