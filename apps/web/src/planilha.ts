/**
 * Exportação para o Excel em português.
 *
 * CSV, e não `.xlsx`: abre com dois cliques no Excel e no LibreOffice, e dispensa
 * uma dependência de centenas de quilobytes para escrever texto numa grade.
 *
 * O Excel brasileiro separa coluna por **ponto e vírgula** e decimal por vírgula.
 * Com o CSV "padrão", a planilha abre inteira numa coluna só — e o lojista
 * conclui que o arquivo veio quebrado.
 */

/** Sem esta marca o Excel lê UTF-8 como Windows-1252 e "Pão" vira "PÃ£o". */
const MARCA_UTF8 = "\uFEFF";

export type Celula = string | number;

export function montarCsv(linhas: readonly (readonly Celula[])[]): string {
  return MARCA_UTF8 + linhas.map((linha) => linha.map(escapar).join(";")).join("\r\n");
}

function escapar(celula: Celula): string {
  const texto = neutralizar(String(celula));

  return /[;"\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

/**
 * Impede que texto do cadastro vire **fórmula** na máquina de quem abre.
 *
 * O Excel executa célula começada por `=`, `+`, `-` ou `@`, e a descrição do
 * produto é digitada por qualquer estoquista. O apóstrofo a mantém como texto.
 * Número negativo começa com `-` legitimamente e passa.
 */
function neutralizar(texto: string): string {
  if (/^-?\d+(,\d+)?$/.test(texto)) return texto;

  return /^[=+\-@\t\r]/.test(texto) ? `'${texto}` : texto;
}

export function baixarCsv(nome: string, linhas: readonly (readonly Celula[])[]): void {
  const url = URL.createObjectURL(
    new Blob([montarCsv(linhas)], { type: "text/csv;charset=utf-8" }),
  );

  const ancora = document.createElement("a");
  ancora.href = url;
  ancora.download = nome;
  ancora.click();

  URL.revokeObjectURL(url);
}
