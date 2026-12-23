import type { ReactNode } from "react";

import { juntarClasses } from "../juntarClasses.js";
import { CampoTexto, type PropsCampoTexto } from "./CampoTexto.js";

/** Matrícula e PIN têm no máximo seis números (`Matricula` e `Pin`, no domínio). */
const TAMANHO = 6;

/**
 * Só os números, até seis.
 *
 * Também é o que esvazia o campo quando o navegador escreve nele um e-mail
 * guardado de outro sistema.
 */
export function somenteDigitos(texto: string): string {
  return texto.replace(/\D/g, "").slice(0, TAMANHO);
}

export interface PropsCampoPin extends Omit<
  PropsCampoTexto,
  "type" | "numerico" | "autoComplete" | "value" | "onChange"
> {
  readonly valor: string;
  readonly aoMudar: (valor: string) => void;
}

/**
 * O PIN do balcão: seis números, escondidos.
 *
 * ### Por que não é `type="password"`
 *
 * O computador do caixa é de todos. Num campo de senha o navegador oferece para
 * guardar o PIN, e depois o preenche para o próximo que sentar ali — inclusive
 * o do supervisor, na janela de liberação. A venda e o desconto passariam a sair
 * em nome de quem não estava lá. `autocomplete="off"` não resolve: os
 * navegadores o ignoram em campo de senha, de propósito.
 *
 * Um campo de texto com os caracteres mascarados não entra no gerenciador de
 * senhas. Onde o navegador não sabe mascarar, volta a ser `password`: PIN à
 * mostra na frente da fila é pior do que PIN guardado.
 */
export function CampoPin({
  valor,
  aoMudar,
  className,
  ...resto
}: PropsCampoPin): ReactNode {
  const mascara = sabeMascarar();

  return (
    <CampoTexto
      {...resto}
      type={mascara ? "text" : "password"}
      numerico
      value={valor}
      onChange={(evento) => {
        aoMudar(somenteDigitos(evento.target.value));
      }}
      // O campo de senha já não deixa copiar; o de texto deixaria.
      onCopy={(evento) => {
        evento.preventDefault();
      }}
      onCut={(evento) => {
        evento.preventDefault();
      }}
      className={juntarClasses(mascara && "mascara-de-pin", className)}
    />
  );
}

function sabeMascarar(): boolean {
  const css = globalThis.CSS as { supports?: typeof CSS.supports } | undefined;

  return css?.supports?.("-webkit-text-security", "disc") === true;
}
