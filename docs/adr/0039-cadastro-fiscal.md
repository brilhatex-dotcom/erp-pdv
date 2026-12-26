# ADR-0039 — O cadastro fiscal: uma regra por produto, conferida por tabela com data

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 26/12/2026 |
| **Decisores** | Fiscal BR · Arquiteto · Analista de Negócios · UX/UI · DBA |
| **Complementa** | ADR-0016 (módulo opcional) e ADR-0022 (fiscal fora do caminho crítico) |

## Contexto

Qualquer que seja o provedor, a nota precisa do NCM, da origem, da situação do ICMS e do
CFOP de cada item. Nada disso existia no produto. E a loja que vai emitir já tem centenas
de produtos cadastrados, por gente que não sabe — nem precisa saber — o que é CSOSN.

## Decisão

1. **O produto guarda o que é dele** (NCM, CEST e origem) **e aponta para uma regra de
   imposto** (`PerfilTributario`: CSOSN + CFOP + classificação da reforma). Quando o
   contador muda a tributação das bebidas, muda-se uma regra, e não quinhentos produtos.
2. **O que a SEFAZ aceita é uma tabela com data de vigência** (`fiscal/tabelaNfce.ts`), e
   não condição espalhada pelo código. Mudou a nota técnica, entra uma versão nova; a
   antiga continua valendo para os dias dela. A tela recebe do servidor só os pares que
   combinam: o par que a SEFAZ recusaria não chega a ser oferecido.
3. **Primeiro, Simples Nacional e MEI.** São o público do produto, e neles a nota não
   destaca ICMS por item. O regime normal e o Simples acima do sublimite precisam de
   alíquota, base de cálculo e um motor próprio: ligar o módulo é recusado, com o motivo,
   em vez de emitir errado.
4. **A regra é conferida de novo contra o regime de hoje**, e não só quando foi gravada.
   A loja que deixa de ser MEI vê quais regras não servem mais, e os produtos delas voltam
   para a lista do que falta.
5. **Ligar não exige o cadastro completo.** A loja liga e preenche em lote, por categoria,
   enquanto vende. O que falta é uma lista na tela, nunca uma venda barrada.
6. **Desligado, nenhum campo aparece** (ADR-0016). O formulário do produto não manda os
   campos que não mostrou, e o servidor entende campo ausente como "deixe como está":
   desligar o módulo não apaga o que foi preenchido.
7. **O sistema sugere; o contador decide.** As regras "mais usadas" são ponto de partida, e
   a tela diz para conferir. O NCM é validado só no formato — a tabela oficial muda, e um
   NCM bem formado e errado só o contador pega.

### Fora, de propósito

- **PIS e COFINS** não viram campo: são extintos em 2027, e no Simples a nota os leva com
  um código fixo, assunto do adaptador do provedor.
- **IBS e CBS** entram como a classificação de seis números (`cClassTrib`), obrigatória no
  Simples a partir de 01/03/2027. A alíquota não fica no código (CLAUDE.md §9).
- **CSOSN 900 e CFOP 5.949** dependem do estado. Entram quando houver loja que os use.

## Alternativas consideradas

| Alternativa | A favor | Contra | Situação |
|---|---|---|---|
| Os códigos em cada produto | Sem cadastro de regra | Mudança do contador vira alteração em massa, e os pares errados se multiplicam | ❌ Rejeitado |
| Regra por categoria | Preenche mais rápido | Água com substituição e suco sem, na mesma prateleira | ❌ Rejeitado como regra; a categoria virou o **filtro** do preenchimento |
| Tabela de NCM embarcada | Pega NCM que não existe | Envelhece na loja que não atualiza, e recusa o NCM novo que está certo | ❌ Adiado: o provedor confere |
| Consulta de tributação paga, por código de barras | Preenche sozinha | Mensalidade por loja | ❌ Rejeitado agora; cabe depois, sobre este cadastro |
| Esperar escolher o provedor | Um passo só | Este cadastro é igual em todos, e é o que mais demora na loja | ❌ Rejeitado |

Não há custo recorrente.

## Consequências

- ✅ A loja pode deixar o cadastro pronto antes de contratar o provedor.
- ✅ Migração só acrescenta colunas opcionais e duas tabelas; a reversão é testada.
- ⚠️ Produto novo pode ser salvo sem dados fiscais: vende normalmente e aparece na lista do
  que falta.
- ⚠️ **O sistema ainda não emite nota**, e a tela diz isso enquanto for verdade.

## Fontes, conferidas em 26/12/2026

- [NT 2023.003 — CSOSN e CFOP na NFC-e](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=JSxhEY85vRU=)
- [Regras de validação da NFC-e](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/RegrasDeValida%C3%A7%C3%A3o.html)
- [Orientações sobre a vigência da reforma](https://www.gov.br/fazenda/pt-br/canais_atendimento/imprensa/notas-conjuntas/receita-federal-e-cgibs-divulgam-orientacoes-aos-contribuintes-e-consumidores-sobre-vigencia-da-reforma-tributaria)
