# ADR-0026 — O custo é congelado no item no momento da venda

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 22/12/2026 |
| **Decisores** | Arquiteto · DBA PostgreSQL · Analista de Negócios · Especialista em Segurança |

## Contexto

O relatório de margem precisa saber quanto custou o que foi vendido. O sistema
guardava o custo em dois lugares, e os dois dizem o de **agora**:
`produtos.custo`, digitado no cadastro, e `saldos_estoque.custo_medio`,
recalculado a cada nota de entrada.

`VendaItem` já copiava preço e descrição pelo mesmo motivo — o cupom reimpresso
precisa mostrar o que foi cobrado. O custo tinha ficado de fora.

## Decisão

**`FinalizarVenda` grava em cada item o custo vigente**, na mesma transação da
venda, em `venda_itens.custo_unitario`. Vale o custo médio do estoque; na falta
dele, o do cadastro; na falta dos dois, `NULL`.

`NULL` significa **não informado**, e o relatório separa essas vendas em vez de
contá-las como lucro. O banco recusa zero.

## Alternativas consideradas

**Usar o custo de hoje no relatório.** Nenhuma migração. Rejeitada: comprar mais
caro em dezembro mudaria o lucro de agosto, e o mesmo relatório impresso duas
vezes daria dois resultados.

**Gravar o custo no movimento de saída do estoque.** Rejeitada: `custo_unitario`
de `movimentos_estoque` significa "quanto foi pago nesta entrada", e é o que
alimenta o custo médio. Dar outro sentido à mesma coluna conforme o tipo é
convite a erro.

**Reprojetar o custo da época pelos movimentos.** Exato e sem coluna nova, mas
percorre o histórico inteiro de cada produto a cada relatório — e erra para quem
não lança nota de entrada e usa o custo do cadastro.

## Consequências

### Positivas

- O lucro de um período passado não muda mais.
- O relatório de margem de um ano soma em 0,2 s (110 mil vendas, 440 mil itens).

### Negativas — o custo aceito

- **Vendas anteriores a esta versão não têm margem.** O custo da época não foi
  guardado, e preencher com o de hoje inventaria um passado.
- Finalizar a venda faz uma leitura por chave primária a mais por item — duas,
  quando o produto não tem custo médio.
- Custo médio contaminado por nota errada (`ESTADO.md` §2.4) fica congelado nas
  vendas feitas enquanto o erro durou.

### Neutras

- O custo **não sai pela API de vendas**. Só `/api/relatorios/margem` o usa, com
  a permissão `relatorio:margem`. Há teste garantindo isso.

## Como reverter

Remover a coluna. Ela é nula e nada além do relatório a lê; a reversão está no
rodapé da migração e foi executada contra uma base com 440 mil itens.
