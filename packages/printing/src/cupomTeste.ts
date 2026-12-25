import { formatarDataHora } from "./cupomVenda.js";
import { type AjustesDoCupom, Cupom } from "./escpos.js";

/**
 * O papel que diz a quem instala se a impressora está certa.
 *
 * Cada trecho existe para uma pergunta que só o papel responde: a linha cheia
 * mostra se a largura escolhida é a do rolo, a frase mostra se os acentos saem
 * certos, e o fim mostra se ela corta.
 */
export function montarCupomDeTeste(
  dados: { readonly colunas: number; readonly quando: Date } & AjustesDoCupom,
): Uint8Array {
  return new Cupom(dados.colunas, { semAcentos: dados.semAcentos })
    .iniciar()
    .alinhar("CENTRO")
    .negrito(true)
    .linha("TESTE DE IMPRESSÃO")
    .negrito(false)
    .linha(formatarDataHora(dados.quando))
    .alinhar("ESQUERDA")
    .separador("=")
    .paragrafo("A linha acima tem de caber inteira, de ponta a ponta do papel.")
    .quebrar()
    .paragrafo("Acentos: ação, pão, café, você, avô, três, PÃO DE AÇÚCAR.")
    .quebrar()
    .entreExtremos("O valor fica na ponta", "1.234,56", ".")
    .negrito(true)
    .destaque(true)
    .linha("TOTAL GRANDE")
    .destaque(false)
    .negrito(false)
    .separador("=")
    .alinhar("CENTRO")
    .linha("NÃO É DOCUMENTO FISCAL")
    .cortar()
    .bytes();
}
