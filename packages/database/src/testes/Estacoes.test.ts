import { LigarEstacao, type SegredosDeEstacao } from "@erp/application";
import { EstacaoDeCaixa, Identificador, montarUuidV7 } from "@erp/domain";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { EstacaoRepositorioPrisma } from "../repositorios/AcessoRepositorioPrisma.js";
import { UnitOfWorkPrisma } from "../UnitOfWorkPrisma.js";
import {
  criarClienteDeTeste,
  garantirUsuario,
  limparBanco,
  prepararBanco,
} from "./banco.js";

/** Os computadores de caixa, no banco de verdade (ADR-0036). */

const prisma = criarClienteDeTeste();
const repositorio = new EstacaoRepositorioPrisma(prisma);
const AGORA = new Date("2026-12-25T12:00:00.000Z");
const segundosDepois = (segundos: number): Date =>
  new Date(AGORA.getTime() + segundos * 1000);
const ANA = Identificador.criar("018f3a2b-7c1d-7e4f-8a9b-1c2d3e8d0001").unwrap();
const resumo = (texto: string): string =>
  createHash("sha256").update(texto).digest("hex");
const novoId = (): Identificador =>
  montarUuidV7(Date.now(), new Uint8Array(randomBytes(10))).unwrap();

beforeAll(() => {
  prepararBanco();
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await limparBanco(prisma);
  await garantirUsuario(prisma, ANA.valor, "1");
});

async function gravada(nome: string, criadaEm = AGORA): Promise<EstacaoDeCaixa> {
  const estacao = EstacaoDeCaixa.criar({ id: novoId(), nome, criadaEm }).unwrap();
  estacao.oferecerCodigo(resumo(`codigo de ${nome}`), AGORA);
  await repositorio.salvar(estacao);

  return estacao;
}

describe("os computadores de caixa", () => {
  it("vão e voltam inteiros, em cada situação", async () => {
    const estacao = await gravada("Caixa 2");
    const lida = await repositorio.porId(estacao.id);
    expect(lida?.situacao).toBe("AGUARDANDO");
    expect(lida?.codigo).toEqual({
      resumo: resumo("codigo de Caixa 2"),
      expiraEm: segundosDepois(600),
    });

    lida?.ligar(resumo("chave"), AGORA).unwrap();
    await repositorio.salvar(lida ?? estacao);
    const ligada = await repositorio.porId(estacao.id);
    expect([ligada?.situacao, ligada?.ligadaEm, ligada?.codigo]).toEqual([
      "LIGADA",
      AGORA,
      undefined,
    ]);

    ligada?.desligar(segundosDepois(5));
    await repositorio.salvar(ligada ?? estacao);
    expect((await repositorio.porId(estacao.id))?.desligadaEm).toEqual(segundosDepois(5));
  });

  it("são listados na ordem em que foram criados", async () => {
    await gravada("Caixa 3", segundosDepois(1));
    await gravada("Caixa 2");

    expect((await repositorio.todas()).map(({ nome }) => nome)).toEqual([
      "Caixa 2",
      "Caixa 3",
    ]);
    expect(await repositorio.porId(novoId())).toBeUndefined();
  });

  it("🔑 só a chave de um caixa ligado é reconhecida, e o sinal dele fica anotado", async () => {
    const estacao = await gravada("Caixa 2");
    estacao.ligar(resumo("chave"), AGORA).unwrap();
    await repositorio.salvar(estacao);

    expect(await repositorio.reconhecer(resumo("outra"), AGORA)).toBe(false);
    expect(await repositorio.reconhecer(resumo("chave"), AGORA)).toBe(true);
    // Um pedido logo depois não regrava a linha; um minuto depois, sim.
    await repositorio.reconhecer(resumo("chave"), segundosDepois(59));
    expect((await repositorio.porId(estacao.id))?.vistaEm).toEqual(AGORA);
    await repositorio.reconhecer(resumo("chave"), segundosDepois(60));
    expect((await repositorio.porId(estacao.id))?.vistaEm).toEqual(segundosDepois(60));

    // Quem salva a estação com um dado antigo não apaga o sinal novo.
    estacao.desligar(segundosDepois(70));
    await repositorio.salvar(estacao);
    expect((await repositorio.porId(estacao.id))?.vistaEm).toEqual(segundosDepois(60));
    expect(await repositorio.reconhecer(resumo("chave"), segundosDepois(80))).toBe(false);
  });

  it("🔑 dois computadores com o mesmo código, ao mesmo tempo: só um sai ligado", async () => {
    const segredos: SegredosDeEstacao = {
      novoCodigo: () => "ABCD-2345",
      novaCredencial: () => randomUUID(),
      resumo,
    };
    const ligar = new LigarEstacao(
      new UnitOfWorkPrisma(prisma),
      { agora: () => AGORA },
      { proximo: novoId },
      segredos,
    );
    (await ligar.adicionar({ nome: "Caixa 2", usuarioId: ANA })).unwrap();

    const tentativas = await Promise.all(
      Array.from({ length: 4 }, async () => ligar.ligar("abcd 2345")),
    );

    const ligadas = tentativas.filter((tentativa) => tentativa.isOk());
    expect(ligadas).toHaveLength(1);
    const { credencial, estacao } = ligadas[0]?.unwrap() ?? {};
    expect((await repositorio.porId(estacao?.id ?? novoId()))?.credencial).toBe(
      resumo(credencial ?? ""),
    );
  });

  it("🔑 o banco recusa computador desligado que ainda tenha chave", async () => {
    const estacao = await gravada("Caixa 2");

    await expect(
      prisma.estacaoDeCaixa.update({
        where: { id: estacao.id.valor },
        data: { credencial: resumo("chave"), desligadaEm: AGORA },
      }),
    ).rejects.toThrow(/ck_estacoes_caixa_desligada/);
  });
});
