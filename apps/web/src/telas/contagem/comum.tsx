import { mensagemDe, useSessao } from "@erp/cliente-api";
import { Botao, formatarQuantidade } from "@erp/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

/** Peças que contar e conferir compartilham. */

export const CAMINHO_DAS_CONTAGENS = "/api/estoque/contagens";

export type Situacao = "ABERTA" | "CONFIRMADA" | "CANCELADA";

export function quando(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function comUnidade(milesimos: string, unidade: string): string {
  return `${formatarQuantidade(milesimos)} ${unidade.toLowerCase()}`;
}

const TONS = {
  erro: { papel: "alert", classe: "border-erro bg-erro-suave" },
  ok: { papel: "status", classe: "border-ok bg-ok-suave" },
  atencao: { papel: "status", classe: "border-atencao bg-atencao-suave" },
} as const;

export function Aviso({
  tom,
  children,
}: {
  readonly tom: keyof typeof TONS;
  readonly children: ReactNode;
}): ReactNode {
  const { papel, classe } = TONS[tom];

  return (
    <div role={papel} className={`rounded-md border px-3 py-2 text-tinta ${classe}`}>
      {children}
    </div>
  );
}

export type Leitura<T> =
  | { readonly fase: "CARREGANDO" }
  | { readonly fase: "FALHOU"; readonly mensagem: string }
  | { readonly fase: "PRONTO"; readonly dados: T };

/**
 * Busca ao abrir e devolve como buscar de novo.
 *
 * Buscar de novo não apaga o que já está na tela: quem acabou de contar não
 * pode perder o campo onde ia digitar o próximo.
 */
export function useLeitura<T>(
  caminho: string,
): readonly [Leitura<T>, () => Promise<void>] {
  const { cliente: api } = useSessao();
  const [leitura, setLeitura] = useState<Leitura<T>>({ fase: "CARREGANDO" });
  const jaCarregou = useRef(false);

  const carregar = useCallback(async (): Promise<void> => {
    try {
      const dados = await api.requisitar<T>(caminho);
      setLeitura({ fase: "PRONTO", dados });
    } catch (causa) {
      setLeitura((antes) =>
        antes.fase === "PRONTO" ? antes : { fase: "FALHOU", mensagem: mensagemDe(causa) },
      );
    }
  }, [api, caminho]);

  useEffect(() => {
    if (jaCarregou.current) return;
    jaCarregou.current = true;
    void carregar();
  });

  return [leitura, carregar];
}

/** A pergunta antes do que não tem volta. O foco começa em "Voltar". */
export function Pergunta(props: {
  readonly titulo: string;
  readonly children: ReactNode;
  readonly fazer: string;
  readonly tom: "primario" | "perigo";
  readonly aoFazer: () => Promise<unknown>;
  readonly aoVoltar: () => void;
}): ReactNode {
  const [ocupado, setOcupado] = useState(false);

  return (
    <div
      role="alertdialog"
      aria-label={props.titulo}
      className="flex flex-col gap-3 rounded-md border border-borda bg-papel-fundo p-4 text-tinta"
    >
      <p>
        <strong>{props.titulo}</strong> {props.children}
      </p>
      <div className="flex flex-wrap gap-3">
        <Botao
          tom={props.tom}
          ocupado={ocupado}
          onClick={() => {
            setOcupado(true);
            void props.aoFazer().finally(() => {
              setOcupado(false);
            });
          }}
        >
          {props.fazer}
        </Botao>
        <Botao tom="secundario" autoFocus onClick={props.aoVoltar}>
          Voltar
        </Botao>
      </div>
    </div>
  );
}
