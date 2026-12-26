import { type ReactNode, useEffect, useState } from "react";

import type { ApiDoBalcao } from "../api/servidor.js";
import type { NotaNoFio } from "../api/tipos.js";

const INTERVALO_MS = 1_000;
/** Depois disto a tela para de perguntar: o operador já tem outro cliente. */
const TENTATIVAS = 10;

/**
 * Como ficou a nota da venda que acabou de fechar.
 *
 * Só informa, e nunca trava: a próxima bipada começa outra venda, com ou sem
 * resposta. Nota recusada também não é erro da venda, que já valeu.
 */
export function NotaDaVenda(props: {
  readonly api: ApiDoBalcao;
  readonly vendaId: string;
}): ReactNode {
  const { api, vendaId } = props;
  const [nota, setNota] = useState<NotaNoFio | undefined>(undefined);
  const [demorou, setDemorou] = useState(false);

  useEffect(() => {
    let vivo = true;
    let relogio: ReturnType<typeof setTimeout> | undefined;

    async function perguntar(restantes: number): Promise<void> {
      // Pergunta que falhou é só mais uma sem resposta: a seguinte tenta de novo.
      const atual = await api.notaDaVenda(vendaId).catch(() => undefined);
      if (!vivo) return;

      if (atual !== undefined && atual.situacao !== "PENDENTE") {
        setNota(atual);
      } else if (restantes === 0) {
        setDemorou(true);
      } else {
        relogio = setTimeout(() => void perguntar(restantes - 1), INTERVALO_MS);
      }
    }

    void perguntar(TENTATIVAS);

    return (): void => {
      vivo = false;
      clearTimeout(relogio);
    };
  }, [api, vendaId]);

  const recusada = nota?.situacao === "REJEITADO";

  return (
    <p
      role="status"
      className={
        recusada
          ? "rounded-md border border-atencao bg-atencao-suave px-4 py-2 text-tinta"
          : "text-tinta"
      }
    >
      {nota !== undefined
        ? descrever(nota)
        : demorou
          ? "A nota está demorando. Acompanhe em Caixa → 0."
          : "Emitindo a nota de treino…"}
    </p>
  );
}

function descrever(nota: NotaNoFio): string {
  switch (nota.situacao) {
    case "REJEITADO":
      return `A nota de treino foi recusada. ${nota.mensagem ?? ""} A venda continua valendo; corrija em Caixa → 0.`;
    case "CONTINGENCIA":
      return `Nota de treino ${String(nota.numero)} emitida sem internet. Ela é confirmada quando a internet voltar.`;
    default:
      return `Nota de treino ${String(nota.numero)} autorizada. Para ver, Caixa → 0.`;
  }
}
