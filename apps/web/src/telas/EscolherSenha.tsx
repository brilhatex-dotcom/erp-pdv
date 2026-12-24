import { mensagemDe, useSessao } from "@erp/cliente-api";
import { Botao, CampoTexto } from "@erp/ui";
import { type ReactNode, type SyntheticEvent, useRef, useState } from "react";

const MINIMO_SENHA = 12;

/**
 * A senha com que a pessoa entrou foi definida por outra: aqui ela escolhe a sua.
 *
 * Fica no lugar da retaguarda: até a troca, o servidor recusa todo o resto
 * (ADR-0032).
 */
export function EscolherSenha(): ReactNode {
  const { usuario, trocarCredencial, sair } = useSessao();
  const [senha, setSenha] = useState("");
  const [repetida, setRepetida] = useState("");
  const [erro, setErro] = useState<string | undefined>(undefined);
  const [enviando, setEnviando] = useState(false);
  const campoSenha = useRef<HTMLInputElement>(null);

  async function aoEnviar(evento: SyntheticEvent): Promise<void> {
    evento.preventDefault();

    if (senha.length < MINIMO_SENHA) {
      setErro(`A senha precisa de ao menos ${String(MINIMO_SENHA)} caracteres.`);
      campoSenha.current?.focus();
      return;
    }

    if (senha !== repetida) {
      setErro("As duas senhas não são iguais.");
      setRepetida("");
      return;
    }

    setErro(undefined);
    setEnviando(true);

    try {
      await trocarCredencial(senha);
    } catch (causa) {
      setErro(mensagemDe(causa));
      setSenha("");
      setRepetida("");
      campoSenha.current?.focus();
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <form
        onSubmit={(evento) => void aoEnviar(evento)}
        className="flex w-full max-w-sm flex-col gap-5 rounded-lg border border-borda bg-papel p-6 shadow-cartao"
        noValidate
      >
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold text-tinta">Escolha a sua senha</h1>
          <p className="text-sm text-tinta-suave">
            {usuario?.nome}, a senha que você usou foi criada por outra pessoa. Escolha
            uma que só você saiba para continuar.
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

        <CampoTexto
          ref={campoSenha}
          rotulo="Senha nova"
          type="password"
          required
          autoFocus
          autoComplete="new-password"
          ajuda={`Ao menos ${String(MINIMO_SENHA)} caracteres. Quatro palavras funcionam bem.`}
          value={senha}
          onChange={(evento) => {
            setSenha(evento.target.value);
          }}
        />

        <CampoTexto
          rotulo="Repita a senha"
          type="password"
          required
          autoComplete="new-password"
          value={repetida}
          onChange={(evento) => {
            setRepetida(evento.target.value);
          }}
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
