import { mensagemDe, useSessao } from "@erp/cliente-api";
import { Botao, CampoSelecao, CampoTexto, Vazio } from "@erp/ui";
import { type ReactNode, type SyntheticEvent, useState } from "react";

import { Aviso } from "../../componentes/Aviso.js";
import { dataPorExtenso, type RegraDeImposto, type SituacaoFiscal } from "./situacao.js";

/**
 * As regras de imposto da loja.
 *
 * Quem decide é o contador, e quem digita é o dono. Por isso cada código vem
 * com a frase que o explica: o contador lê o número, o dono lê a frase, e os
 * dois conferem a mesma linha.
 */
export function RegrasDeImposto({
  situacao,
  regras,
  aoMudar,
}: {
  readonly situacao: SituacaoFiscal;
  readonly regras: readonly RegraDeImposto[];
  readonly aoMudar: () => Promise<void>;
}): ReactNode {
  const { cliente: api } = useSessao();
  const [editando, setEditando] = useState<RegraDeImposto | "NOVA" | undefined>();
  const [erro, setErro] = useState<string | undefined>();
  const [criando, setCriando] = useState(false);

  async function criarAsMaisUsadas(): Promise<void> {
    setCriando(true);
    setErro(undefined);

    try {
      await api.requisitar("/api/fiscal/regras/mais-usadas", { metodo: "POST" });
      await aoMudar();
    } catch (causa) {
      setErro(mensagemDe(causa));
    } finally {
      setCriando(false);
    }
  }

  if (editando !== undefined) {
    return (
      <FormularioDaRegra
        situacao={situacao}
        regra={editando === "NOVA" ? undefined : editando}
        aoFechar={() => {
          setEditando(undefined);
        }}
        aoSalvar={async () => {
          await aoMudar();
          setEditando(undefined);
        }}
      />
    );
  }

  const desde = situacao.classificacaoObrigatoriaDesde;
  const semClassificacao =
    desde !== undefined &&
    regras.some((regra) => regra.serve && regra.classificacaoReforma === undefined);

  return (
    <section className="flex flex-col gap-4" aria-labelledby="titulo-regras">
      <div>
        <h2 id="titulo-regras" className="text-lg font-semibold text-tinta">
          Regras de imposto
        </h2>
        <p className="text-sm text-tinta-suave">
          Cada produto usa uma regra. A maioria das lojas precisa de duas ou três. Confira
          cada uma com o contador antes de emitir.
        </p>
      </div>

      {erro !== undefined && <Aviso tom="erro">{erro}</Aviso>}

      {semClassificacao && (
        <Aviso tom="atencao">
          Há regras sem a classificação da reforma tributária. Ela passa a ser obrigatória
          em {dataPorExtenso(desde)}. Peça o código ao contador.
        </Aviso>
      )}

      {regras.length === 0 ? (
        <Vazio
          titulo="Nenhuma regra ainda."
          descricao="Crie as mais usadas para começar."
        />
      ) : (
        <ul className="flex flex-col divide-y divide-borda rounded-md border border-borda bg-papel">
          {regras.map((regra) => (
            <li
              key={regra.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div>
                <p className="font-medium text-tinta">
                  {regra.nome}
                  {!regra.ativo && (
                    <span className="font-normal text-tinta-suave"> · desativada</span>
                  )}
                </p>
                <p className="text-sm text-tinta-suave">
                  CSOSN {regra.situacaoIcms} · CFOP {regra.natureza}
                  {regra.classificacaoReforma !== undefined &&
                    ` · cClassTrib ${regra.classificacaoReforma}`}
                  {` · ${contarProdutos(regra.produtos)}`}
                </p>
                {regra.ativo && !regra.serve && (
                  <p className="text-sm font-medium text-erro">
                    Não serve mais para o regime da loja. Edite a regra.
                  </p>
                )}
              </div>

              <Botao
                tom="secundario"
                aria-label={`Editar ${regra.nome}`}
                onClick={() => {
                  setEditando(regra);
                }}
              >
                Editar
              </Botao>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-3">
        {regras.length === 0 && (
          <Botao
            ocupado={criando}
            rotuloOcupado="Criando…"
            onClick={() => void criarAsMaisUsadas()}
          >
            Criar as mais usadas
          </Botao>
        )}
        <Botao
          tom="secundario"
          onClick={() => {
            setEditando("NOVA");
          }}
        >
          Nova regra
        </Botao>
      </div>
    </section>
  );
}

function FormularioDaRegra({
  situacao,
  regra,
  aoFechar,
  aoSalvar,
}: {
  readonly situacao: SituacaoFiscal;
  readonly regra: RegraDeImposto | undefined;
  readonly aoFechar: () => void;
  readonly aoSalvar: () => Promise<void>;
}): ReactNode {
  const { cliente: api } = useSessao();
  const [nome, setNome] = useState(regra?.nome ?? "");
  const [ativo, setAtivo] = useState(regra?.ativo ?? true);
  const [classificacao, setClassificacao] = useState(regra?.classificacaoReforma ?? "");
  const [escolhida, setEscolhida] = useState(regra?.situacaoIcms ?? "");
  const [natureza, setNatureza] = useState(regra?.natureza ?? "");
  const [erro, setErro] = useState<string | undefined>();
  const [salvando, setSalvando] = useState(false);

  // A regra antiga pode ter um código que o regime de hoje não aceita: cai na
  // primeira opção que serve, à vista de quem está editando.
  const icms =
    situacao.situacoesIcms.find((atual) => atual.codigo === escolhida) ??
    situacao.situacoesIcms[0];
  const naturezas = icms?.naturezas ?? [];
  const venda = naturezas.find((atual) => atual.codigo === natureza) ?? naturezas[0];
  const desde = situacao.classificacaoObrigatoriaDesde;

  async function salvar(evento: SyntheticEvent): Promise<void> {
    evento.preventDefault();
    if (salvando) return;

    if (nome.trim() === "") {
      setErro("Dê um nome para a regra.");
      return;
    }

    setSalvando(true);
    setErro(undefined);

    try {
      await api.requisitar(
        regra === undefined ? "/api/fiscal/regras" : `/api/fiscal/regras/${regra.id}`,
        {
          metodo: regra === undefined ? "POST" : "PUT",
          corpo: {
            nome: nome.trim(),
            situacaoIcms: icms?.codigo,
            natureza: venda?.codigo,
            ...(classificacao === "" ? {} : { classificacaoReforma: classificacao }),
            ativo,
          },
        },
      );
      await aoSalvar();
    } catch (causa) {
      setErro(mensagemDe(causa));
      setSalvando(false);
    }
  }

  return (
    <form
      onSubmit={(evento) => void salvar(evento)}
      className="flex flex-col gap-4 rounded-md border border-borda bg-papel p-4"
      noValidate
    >
      <h2 className="text-lg font-semibold text-tinta">
        {regra === undefined ? "Nova regra" : `Editar ${regra.nome}`}
      </h2>

      {regra !== undefined && regra.produtos > 0 && (
        <p className="text-sm text-tinta-suave">
          A mudança vale para {contarProdutos(regra.produtos)}.
        </p>
      )}

      {erro !== undefined && <Aviso tom="erro">{erro}</Aviso>}

      <CampoTexto
        rotulo="Nome"
        required
        autoFocus
        ajuda="Como a loja chama: Bebidas, Pão feito aqui, Revenda comum."
        value={nome}
        onChange={(evento) => {
          setNome(evento.target.value.slice(0, 60));
        }}
      />

      <CampoSelecao
        rotulo="Situação do ICMS (CSOSN)"
        valor={icms?.codigo ?? ""}
        opcoes={situacao.situacoesIcms.map(paraSelecao)}
        aoMudar={setEscolhida}
      />

      <CampoSelecao
        rotulo="Tipo de venda (CFOP)"
        ajuda="Só aparecem os que combinam com a situação escolhida."
        valor={venda?.codigo ?? ""}
        opcoes={naturezas.map(paraSelecao)}
        aoMudar={setNatureza}
      />

      {desde !== undefined && (
        <CampoTexto
          rotulo="Classificação da reforma (cClassTrib)"
          numerico
          ajuda={`6 números, que o contador informa. Obrigatória a partir de ${dataPorExtenso(desde)}.`}
          value={classificacao}
          onChange={(evento) => {
            setClassificacao(evento.target.value.replace(/\D/g, "").slice(0, 6));
          }}
        />
      )}

      {regra !== undefined && (
        <label className="flex items-center gap-2 text-tinta">
          <input
            type="checkbox"
            checked={ativo}
            className="size-5 accent-acao"
            onChange={(evento) => {
              setAtivo(evento.target.checked);
            }}
          />
          Regra ativa
        </label>
      )}

      <div className="flex gap-3">
        <Botao type="submit" ocupado={salvando} rotuloOcupado="Salvando…">
          Salvar regra
        </Botao>
        <Botao tom="secundario" onClick={aoFechar}>
          Cancelar
        </Botao>
      </div>
    </form>
  );
}

function paraSelecao({
  codigo,
  descricao,
}: {
  readonly codigo: string;
  readonly descricao: string;
}) {
  return { valor: codigo, rotulo: `${codigo} — ${descricao}` };
}

function contarProdutos(quantos: number): string {
  if (quantos === 0) return "nenhum produto";
  return quantos === 1 ? "1 produto" : `${String(quantos)} produtos`;
}
