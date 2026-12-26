import type { SituacaoFiscal } from "@erp/application";
import { produtosPorPerfil, produtosSemDadosFiscais } from "@erp/database";
import {
  CEST,
  combinacoesAceitas,
  type ContextoFiscal,
  type Identificador,
  NATUREZAS_DE_VENDA,
  type NaturezaDeVenda,
  NCM,
  ORIGENS_MERCADORIA,
  pendenciasFiscais,
  type PerfilTributario,
  SITUACOES_ICMS,
  type SituacaoIcms,
} from "@erp/domain";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { Container } from "../composicao/container.js";
import { exigirAutenticacao, exigirPermissao } from "../http/autenticacao.js";
import {
  identificadorDaRota,
  identificadorValidado,
  identificadorValidadoOpcional,
  recusar,
  usuarioAutenticado,
} from "../http/entrada.js";
import { responderErro } from "../http/erros.js";
import { diaCivil } from "../http/periodo.js";

/**
 * O cadastro fiscal (ADR-0039).
 *
 * ### Ler é de quem está autenticado; mexer é de quem cuida do imposto
 *
 * O formulário do produto precisa saber se o módulo está ligado e quais regras
 * existem. Nada disso é segredo: sai impresso na nota.
 */

const PRODUTOS_NA_TELA = 50;
const PRODUTOS_POR_VEZ = 500;

const corpoModulo = z.object({ ativo: z.boolean() });

const corpoRegra = z.object({
  nome: z.string().trim().min(1).max(60),
  situacaoIcms: z.enum(Object.keys(SITUACOES_ICMS) as SituacaoIcms[]),
  natureza: z.enum(Object.keys(NATUREZAS_DE_VENDA) as NaturezaDeVenda[]),
  classificacaoReforma: z.string().max(20).optional(),
  ativo: z.boolean().optional(),
});

const consultaPendencias = z.object({
  categoriaId: z.uuid().optional(),
  termo: z.string().max(120).optional(),
  limite: z.coerce.number().int().min(1).max(PRODUTOS_POR_VEZ).default(PRODUTOS_NA_TELA),
});

const corpoClassificacao = z.object({
  produtoIds: z.array(z.uuid()).min(1).max(PRODUTOS_POR_VEZ),
  perfilTributarioId: z.uuid().optional(),
  ncm: z.string().max(20).optional(),
  cest: z.string().max(20).optional(),
});

export function rotasDoFiscal(servidor: FastifyInstance, container: Container): void {
  const autenticado = exigirAutenticacao(container);
  const paraConfigurar = {
    preHandler: [autenticado, exigirPermissao(container, "fiscal:configurar")],
  };
  const { leitura, prisma } = container;

  const hoje = (): string =>
    diaCivil(container.relogio.agora(), container.ambiente.FUSO_HORARIO);

  servidor.get(
    "/api/fiscal/situacao",
    { preHandler: [autenticado] },
    async (_requisicao, resposta) =>
      resposta.send(
        apresentarSituacao(await container.obterSituacaoFiscal.executar(hoje())),
      ),
  );

  servidor.put(
    "/api/fiscal/situacao",
    { preHandler: [autenticado, exigirPermissao(container, "config:fiscal")] },
    async (requisicao, resposta) => {
      const entrada = corpoModulo.safeParse(requisicao.body);
      if (!entrada.success) return recusar(resposta, "Diga se é para ligar ou desligar.");

      const definida = await container.definirModuloFiscal.executar({
        ativo: entrada.data.ativo,
        usuarioId: autor(requisicao),
      });
      if (definida.isErr()) return responderErro(resposta, definida.error);

      return resposta.send(
        apresentarSituacao(await container.obterSituacaoFiscal.executar(hoje())),
      );
    },
  );

  // ── Regras ───────────────────────────────────────────────────────────────

  servidor.get(
    "/api/fiscal/regras",
    { preHandler: [autenticado] },
    async (_requisicao, resposta) => {
      const [perfis, uso, { contexto }] = await Promise.all([
        leitura.perfisTributarios.listar(),
        produtosPorPerfil(prisma),
        container.obterSituacaoFiscal.executar(hoje()),
      ]);

      return resposta.send({
        itens: perfis.map((perfil) => ({
          ...apresentarRegra(perfil, contexto),
          produtos: uso.get(perfil.id.valor) ?? 0,
        })),
      });
    },
  );

  const gravarRegra = async (
    requisicao: FastifyRequest,
    resposta: FastifyReply,
    id?: Identificador,
  ) => {
    const entrada = corpoRegra.safeParse(requisicao.body);
    if (!entrada.success) return recusar(resposta, "Confira os campos da regra.");

    const dia = hoje();
    const gravada = await container.definirRegraDeImposto.executar({
      id,
      dados: entrada.data,
      usuarioId: autor(requisicao),
      dia,
    });
    if (gravada.isErr()) return responderErro(resposta, gravada.error);

    const { contexto } = await container.obterSituacaoFiscal.executar(dia);

    return resposta
      .status(id === undefined ? 201 : 200)
      .send(apresentarRegra(gravada.unwrap(), contexto));
  };

  servidor.post("/api/fiscal/regras", paraConfigurar, (requisicao, resposta) =>
    gravarRegra(requisicao, resposta),
  );

  servidor.put("/api/fiscal/regras/:id", paraConfigurar, (requisicao, resposta) => {
    const id = identificadorDaRota(requisicao);
    if (id === undefined) return recusar(resposta, "Regra inválida.");

    return gravarRegra(requisicao, resposta, id);
  });

  servidor.post(
    "/api/fiscal/regras/mais-usadas",
    paraConfigurar,
    async (requisicao, resposta) => {
      const criadas = await container.definirRegraDeImposto.criarAsMaisUsadas({
        usuarioId: autor(requisicao),
        dia: hoje(),
      });
      if (criadas.isErr()) return responderErro(resposta, criadas.error);

      return resposta.status(201).send({ criadas: criadas.unwrap().length });
    },
  );

  // ── Produtos ─────────────────────────────────────────────────────────────

  servidor.get("/api/fiscal/pendencias", paraConfigurar, async (requisicao, resposta) => {
    const consulta = consultaPendencias.safeParse(requisicao.query);
    if (!consulta.success) return recusar(resposta, "Consulta inválida.");

    const { contexto, impedimento } =
      await container.obterSituacaoFiscal.executar(hoje());
    if (contexto === undefined) {
      // Sem regime atendido há sempre um impedimento, que diz o que fazer.
      return responderErro(resposta, impedimento as NonNullable<typeof impedimento>);
    }

    const perfis = await leitura.perfisTributarios.listar();
    const porId = new Map(perfis.map((perfil) => [perfil.id.valor, perfil]));
    const ids = (escolhidos: readonly PerfilTributario[]) =>
      escolhidos.map((perfil) => perfil.id.valor);

    const { total, itens } = await produtosSemDadosFiscais(prisma, {
      ...consulta.data,
      perfisQueServem: ids(perfis.filter((perfil) => perfil.serveEm(contexto))),
      perfisQueExigemCest: ids(perfis.filter((perfil) => perfil.exigeCest)),
    });

    return resposta.send({
      total,
      itens: itens.map((item) => ({
        ...item,
        pendencias: pendenciasFiscais(
          {
            ncm: item.ncm === undefined ? undefined : NCM.criar(item.ncm).unwrap(),
            cest: item.cest === undefined ? undefined : CEST.criar(item.cest).unwrap(),
          },
          porId.get(item.perfilTributarioId ?? ""),
          contexto,
        ),
      })),
    });
  });

  servidor.post(
    "/api/fiscal/classificar",
    paraConfigurar,
    async (requisicao, resposta) => {
      const entrada = corpoClassificacao.safeParse(requisicao.body);
      if (!entrada.success) return recusar(resposta, "Escolha os produtos.");

      const classificados = await container.classificarProdutos.executar({
        ...entrada.data,
        produtoIds: entrada.data.produtoIds.map(identificadorValidado),
        perfilTributarioId: identificadorValidadoOpcional(
          entrada.data.perfilTributarioId,
        ),
        usuarioId: autor(requisicao),
      });
      if (classificados.isErr()) return responderErro(resposta, classificados.error);

      return resposta.send({ quantidade: classificados.unwrap() });
    },
  );
}

function autor(requisicao: FastifyRequest): Identificador {
  // Garantido pelo `exigirAutenticacao` de toda rota daqui.
  return usuarioAutenticado(requisicao) as Identificador;
}

// ── Apresentação ─────────────────────────────────────────────────────────

/** As opções vão junto: a tela não guarda cópia de tabela que muda por lei. */
function apresentarSituacao(situacao: SituacaoFiscal): Record<string, unknown> {
  const { contexto } = situacao;

  return {
    ativo: situacao.ativo,
    impedimento: situacao.impedimento?.mensagem,
    classificacaoObrigatoriaDesde: situacao.classificacaoObrigatoriaDesde,
    origens: opcoes(ORIGENS_MERCADORIA),
    situacoesIcms: contexto === undefined ? [] : situacoesAceitas(contexto),
  };
}

function situacoesAceitas(contexto: ContextoFiscal) {
  const aceitas = combinacoesAceitas(contexto.regime, contexto.dia);

  return opcoes(SITUACOES_ICMS).flatMap(({ codigo, descricao }) => {
    const naturezas = aceitas[codigo];

    return naturezas === undefined
      ? []
      : [
          {
            codigo,
            descricao,
            naturezas: naturezas.map((natureza) => ({
              codigo: natureza,
              descricao: NATUREZAS_DE_VENDA[natureza],
            })),
          },
        ];
  });
}

function opcoes<T extends string>(tabela: Readonly<Record<T, string>>) {
  return (Object.entries(tabela) as [T, string][]).map(([codigo, descricao]) => ({
    codigo,
    descricao,
  }));
}

function apresentarRegra(
  perfil: PerfilTributario,
  contexto: ContextoFiscal | undefined,
): Record<string, unknown> {
  return {
    id: perfil.id.valor,
    nome: perfil.nome,
    situacaoIcms: perfil.situacaoIcms,
    natureza: perfil.natureza,
    classificacaoReforma: perfil.classificacaoReforma,
    ativo: perfil.ativo,
    exigeCest: perfil.exigeCest,
    // Ativa e mesmo assim não serve: a loja mudou de regime, ou a lei mudou.
    serve: contexto !== undefined && perfil.serveEm(contexto),
  };
}
