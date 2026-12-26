import { useSessao } from "@erp/cliente-api";
import { CampoSelecao, CampoTexto } from "@erp/ui";
import { type ReactNode, useEffect, useState } from "react";

import type { RegraDeImposto, SituacaoFiscal } from "./situacao.js";

export interface FiscalDoProduto {
  readonly ncm?: string;
  readonly cest?: string;
  readonly origem: string;
  readonly perfilTributarioId?: string;
}

/**
 * Os campos de imposto no formulário do produto.
 *
 * Só aparecem com a nota fiscal ligada (ADR-0016). E enquanto não aparecem, o
 * formulário não manda nada deles: `aoMudar` só é chamado por quem os viu.
 */
export function CamposFiscais({
  fiscal,
  aoMudar,
}: {
  readonly fiscal: FiscalDoProduto;
  readonly aoMudar: (novo: FiscalDoProduto) => void;
}): ReactNode {
  const { cliente: api } = useSessao();
  const [situacao, setSituacao] = useState<SituacaoFiscal | undefined>();
  const [regras, setRegras] = useState<readonly RegraDeImposto[]>([]);

  useEffect(() => {
    let vivo = true;

    // Falhar aqui não trava o cadastro: sem os campos, o que está gravado fica.
    Promise.all([
      api.requisitar<SituacaoFiscal>("/api/fiscal/situacao"),
      api.requisitar<{ readonly itens: readonly RegraDeImposto[] }>("/api/fiscal/regras"),
    ])
      .then(([atual, { itens }]) => {
        if (!vivo) return;
        setRegras(itens);
        setSituacao(atual);
      })
      .catch(() => undefined);

    return (): void => {
      vivo = false;
    };
  }, [api]);

  if (situacao?.ativo !== true) return null;

  const atual = regras.find((regra) => regra.id === fiscal.perfilTributarioId);

  return (
    <fieldset className="flex flex-col gap-4 rounded-md border border-borda p-4">
      <legend className="px-1 text-sm font-medium text-tinta">Nota fiscal</legend>

      <CampoSelecao
        rotulo="Regra de imposto"
        ajuda="Criadas em Nota fiscal, no menu."
        valor={fiscal.perfilTributarioId ?? ""}
        opcoes={[
          { valor: "", rotulo: "Sem regra" },
          ...regras
            // A que está no produto fica na lista mesmo desativada: sem ela, o
            // seletor mostraria "sem regra" e salvar a apagaria.
            .filter((regra) => regra.serve || regra === atual)
            .map((regra) => ({
              valor: regra.id,
              rotulo: regra.serve ? regra.nome : `${regra.nome} (não serve mais)`,
            })),
        ]}
        aoMudar={(perfilTributarioId) => {
          const { perfilTributarioId: _, ...resto } = fiscal;
          aoMudar(perfilTributarioId === "" ? resto : { ...resto, perfilTributarioId });
        }}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <CampoTexto
          rotulo="NCM"
          numerico
          ajuda="8 números. Vem na nota do fornecedor."
          value={fiscal.ncm ?? ""}
          onChange={(evento) => {
            aoMudar({
              ...fiscal,
              ncm: evento.target.value.replace(/\D/g, "").slice(0, 8),
            });
          }}
        />
        <CampoTexto
          rotulo="CEST"
          numerico
          ajuda={
            atual?.exigeCest === true
              ? "7 números. Esta regra precisa dele."
              : "7 números. Só quando o imposto já foi pago por substituição."
          }
          value={fiscal.cest ?? ""}
          onChange={(evento) => {
            aoMudar({
              ...fiscal,
              cest: evento.target.value.replace(/\D/g, "").slice(0, 7),
            });
          }}
        />
      </div>

      <CampoSelecao
        rotulo="Origem"
        valor={fiscal.origem}
        opcoes={situacao.origens.map(({ codigo, descricao }) => ({
          valor: codigo,
          rotulo: descricao,
        }))}
        aoMudar={(origem) => {
          aoMudar({ ...fiscal, origem });
        }}
      />
    </fieldset>
  );
}
