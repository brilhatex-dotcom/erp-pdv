import { CODIGOS_DE_SAIDA, conferirTela, ligarCaixa } from "./ligacao.js";

/**
 * Os dois passos do instalador do caixa que falam com alguém (ADR-0036): trocar o
 * código pela chave e, no fim, conferir que a tela abre.
 *
 * Quem fala com o técnico é o instalador, pelo código de saída; o texto daqui é
 * só para o registro.
 */

function argumento(nome: string, padrao = ""): string {
  const indice = process.argv.indexOf(`--${nome}`);

  return indice === -1 ? padrao : (process.argv[indice + 1] ?? padrao);
}

const pasta = argumento("pasta");

if (process.argv.includes("--conferir")) {
  const abriu = await conferirTela({ pasta, tentativas: 20, intervaloMs: 1000 });
  process.stdout.write(abriu ? "A tela do caixa respondeu.\n" : "SEM_TELA\n");
  process.exitCode = abriu ? 0 : 1;
} else {
  const resultado = await ligarCaixa({
    servidor: argumento("servidor"),
    codigo: argumento("codigo"),
    pasta,
    porta: Number(argumento("porta", "3000")),
  });

  if ("falha" in resultado) {
    process.stdout.write(`${resultado.falha}\n`);
    process.exitCode = CODIGOS_DE_SAIDA[resultado.falha];
  } else {
    process.stdout.write(`Ligado como ${resultado.ligado}.\n`);
  }
}
