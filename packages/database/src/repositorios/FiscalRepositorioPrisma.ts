import type {
  ConfiguracaoFiscalRepository,
  PerfilTributarioRepository,
} from "@erp/application";
import {
  ConfiguracaoFiscal,
  type Identificador,
  type NaturezaDeVenda,
  PerfilTributario,
  type SituacaoIcms,
} from "@erp/domain";

import type { Prisma, PrismaClient } from "../gerado/index.js";
import { paraId } from "../mapeadores/comuns.js";

type ClientePrisma = PrismaClient | Prisma.TransactionClient;

export class ConfiguracaoFiscalRepositorioPrisma implements ConfiguracaoFiscalRepository {
  constructor(private readonly prisma: ClientePrisma) {}

  async atual(): Promise<ConfiguracaoFiscal | undefined> {
    const linha = await this.prisma.configuracaoFiscal.findUnique({
      where: { unica: true },
    });

    return linha === null
      ? undefined
      : ConfiguracaoFiscal.reconstituir(paraId(linha.id), linha.ativo);
  }

  async salvar(configuracao: ConfiguracaoFiscal): Promise<void> {
    const dados = { ativo: configuracao.ativo };

    await this.prisma.configuracaoFiscal.upsert({
      where: { id: configuracao.id.valor },
      create: { id: configuracao.id.valor, ...dados },
      update: dados,
    });
  }
}

export class PerfilTributarioRepositorioPrisma implements PerfilTributarioRepository {
  constructor(private readonly prisma: ClientePrisma) {}

  async porId(id: Identificador): Promise<PerfilTributario | undefined> {
    const linha = await this.prisma.perfilTributario.findUnique({
      where: { id: id.valor },
    });

    return linha === null ? undefined : paraPerfil(linha);
  }

  async porNome(nomeBusca: string): Promise<PerfilTributario | undefined> {
    const linha = await this.prisma.perfilTributario.findUnique({ where: { nomeBusca } });

    return linha === null ? undefined : paraPerfil(linha);
  }

  async listar(): Promise<readonly PerfilTributario[]> {
    const linhas = await this.prisma.perfilTributario.findMany({
      orderBy: { nomeBusca: "asc" },
    });

    return linhas.map(paraPerfil);
  }

  async salvar(perfil: PerfilTributario): Promise<void> {
    const dados = {
      nome: perfil.nome,
      nomeBusca: perfil.nomeBusca,
      situacaoIcms: perfil.situacaoIcms,
      natureza: perfil.natureza,
      classificacaoReforma: perfil.classificacaoReforma ?? null,
      ativo: perfil.ativo,
    };

    await this.prisma.perfilTributario.upsert({
      where: { id: perfil.id.valor },
      create: { id: perfil.id.valor, ...dados },
      update: dados,
    });
  }
}

function paraPerfil(linha: {
  readonly id: string;
  readonly nome: string;
  readonly situacaoIcms: string;
  readonly natureza: string;
  readonly classificacaoReforma: string | null;
  readonly ativo: boolean;
}): PerfilTributario {
  return PerfilTributario.reconstituir(paraId(linha.id), {
    nome: linha.nome,
    // Um código que a tabela não conhece mais não quebra a leitura: o perfil
    // aparece como regra que não serve, e a loja escolhe outra.
    situacaoIcms: linha.situacaoIcms as SituacaoIcms,
    natureza: linha.natureza as NaturezaDeVenda,
    classificacaoReforma: linha.classificacaoReforma ?? undefined,
    ativo: linha.ativo,
  });
}
