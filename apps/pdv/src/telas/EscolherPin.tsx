import { mensagemDe, useSessao } from "@erp/cliente-api";
import { Botao, CampoPin } from "@erp/ui";
import { type ReactNode, type SyntheticEvent, useRef, useState } from "react";

const TAMANHO_PIN = 6;

/**
 * O PIN com que a pessoa entrou foi definido por outra: aqui ela escolhe o seu.
 *
 * Fica no lugar do caixa, e não por cima dele: o servidor recusa todo o resto até
 * a troca (ADR-0032). Quem é pego no meio de uma venda, porque o PIN foi reposto
 * durante o turno, não a perde — ela está aberta no servidor e volta à tela.
 */
export function EscolherPin(): ReactNode {
  const { usuario, trocarCredencial, sair } = useSessao();
  const [pin, setPin] = useState("");
  const [repetido, setRepetido] = useState("");
  const [erro, setErro] = useState<string | undefined>(undefined);
  const [enviando, setEnviando] = useState(false);
  const campoPin = useRef<HTMLInputElement>(null);
  const campoRepetido = useRef<HTMLInputElement>(null);

  function recomecar(mensagem: string): void {
    setErro(mensagem);
    setPin("");
    setRepetido("");
    campoPin.current?.focus();
  }

  async function aoEnviar(evento: SyntheticEvent): Promise<void> {
    evento.preventDefault();

    if (pin.length < TAMANHO_PIN) {
      setErro(`O PIN tem ${String(TAMANHO_PIN)} números.`);
      campoPin.current?.focus();
      return;
    }

    // Enter no primeiro campo só passa ao segundo: é o gesto da entrada, e não
    // um engano que mereça aviso.
    if (repetido === "") {
      setErro(undefined);
      campoRepetido.current?.focus();
      return;
    }

    if (pin !== repetido) {
      recomecar("Os dois não são iguais. Digite de novo.");
      return;
    }

    setErro(undefined);
    setEnviando(true);

    try {
      await trocarCredencial(pin);
    } catch (causa) {
      recomecar(mensagemDe(causa));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-6">
      <form
        onSubmit={(evento) => void aoEnviar(evento)}
        className="flex w-full max-w-sm flex-col gap-5 rounded-lg border border-borda bg-papel p-6 shadow-cartao"
        noValidate
      >
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold text-tinta">Escolha o seu PIN</h1>
          <p className="text-sm text-tinta-suave">
            {usuario?.nome}, o PIN que você usou foi criado por outra pessoa. Escolha um
            que só você saiba: as vendas saem no seu nome.
          </p>
        </header>

        {erro !== undefined && (
          <p
            role="alert"
            className="rounded-md border border-erro bg-erro-suave px-3 py-2 text-sm text-tinta"
          >
            {erro}
          </p>
        )}

        <CampoPin
          ref={campoPin}
          rotulo="PIN novo"
          ajuda="6 números. Evite repetidos ou em sequência."
          required
          autoFocus
          valor={pin}
          aoMudar={setPin}
        />

        <CampoPin
          ref={campoRepetido}
          rotulo="Repita o PIN"
          required
          valor={repetido}
          aoMudar={setRepetido}
        />

        <Botao
          type="submit"
          tamanho="grande"
          ocupado={enviando}
          rotuloOcupado="Guardando…"
        >
          Guardar e continuar
        </Botao>

        <Botao tom="discreto" onClick={() => void sair()}>
          Sair
        </Botao>
      </form>
    </main>
  );
}
