# ADR-0029 — A margem usa o custo congelado no item, e a devolução desconta do dia em que aconteceu

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 22/12/2026 |
| **Decisores** | Arquiteto · DBA PostgreSQL · Analista de Negócios · Especialista em Segurança |

## Contexto

O relatório de margem precisa saber quanto custou o que foi vendido. O sistema
guarda o custo de **agora** em dois lugares: `produtos.custo`, digitado no
cadastro, e `saldos_estoque.custo_medio`, recalculado a cada nota de entrada.

A V1 do balcão acrescentou duas coisas que mudam a conta: o custo copiado para
`venda_itens.custo_unitario`, e a **devolução**, que não altera a venda — ela é um
fato novo, com data própria.

## Decisão

1. **A margem lê só o custo congelado no item.** Ele é gravado quando o item entra
   na venda (`custoNoMomento`): o custo médio do estoque; na falta dele, o do
   cadastro; na falta dos dois, `NULL`, que significa **não informado**. O relatório
   separa essas vendas em vez de contá-las como lucro.
2. **A devolução desconta do período em que aconteceu**, e não do período da venda.
3. **O custo só volta se a mercadoria voltou à prateleira.** Devolução com destino
   `PERDA` tira a receita e mantém o custo.
4. **A devolução pesa em quem vendeu**, e não em quem atendeu a troca.

## Alternativas consideradas

**Usar o custo de hoje no relatório.** Rejeitada: comprar mais caro em dezembro
mudaria o lucro de agosto, e o mesmo relatório impresso duas vezes daria dois
resultados.

**Descontar a devolução no dia da venda original.** Casa a venda com o seu desfecho,
mas reabre um período que o dono já fechou e o contador já recebeu. Também não
bateria com o caixa: o dinheiro sai da gaveta de hoje.

**Ignorar a devolução e mostrá-la à parte.** Mais simples. Rejeitada: o total em
destaque seria maior que o dinheiro que ficou na loja, e o erro que melhora o número
é o que ninguém confere.

**Reprojetar o custo da época pelos movimentos.** Percorre o histórico inteiro de
cada produto a cada relatório, e erra para quem não lança nota de entrada.

## Consequências

### Positivas

- O relatório de um período encerrado não muda mais, por compra nem por troca.
- Vendas e margem somam a mesma origem (`movimentoDeItens`), e por isso concordam.

### Negativas — o custo aceito

- **Vendas anteriores à V1 não têm margem.** O custo da época não foi guardado, e
  preencher com o de hoje inventaria um passado.
- Um dia com muita troca de venda antiga pode ter **total negativo**. É verdade: saiu
  mais dinheiro do que entrou.
- O estorno em cartão aparece numa linha própria. A devolução não registra se foi
  débito ou crédito, e escolher um dos dois erraria o outro.
- Custo médio contaminado por nota errada (`ESTADO.md` §2.4) fica congelado nas
  vendas feitas enquanto o erro durou.

### Neutras

- O custo **não sai pela API de vendas**. Só `/api/relatorios/margem` o usa, com a
  permissão `relatorio:margem`. Há teste garantindo isso.

## Como reverter

Os relatórios são só leitura: remover as duas rotas não toca em nenhum dado. A coluna
pertence à migração `balcao_completo`, que tem a própria reversão.
