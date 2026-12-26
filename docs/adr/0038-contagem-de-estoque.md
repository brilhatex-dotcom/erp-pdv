# ADR-0038 — A contagem corrige pela diferença da hora em que se contou

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 25/12/2026 |
| **Decisores** | Analista de Negócios · DBA · UX/UI · Arquiteto · QA |
| **Complementa** | ADR-0007 (estoque por eventos) e ADR-0030 (venda sem servidor) |

## Contexto

A loja de bairro não fecha para contar. Entre contar a prateleira e o gerente conferir, o
caixa vende. Gravar "o estoque agora é 18" apagaria essas vendas, e o ajuste item a item —
o que existia — obriga alguém a fazer a conta de cabeça, uma vez por produto.

| | Prateleira | Sistema |
|---|---|---|
| Antes | 18 | 20 |
| Contou 18; o caixa vendeu 3 | 15 | 17 |
| Gravar o contado (errado) | 15 | 18 |
| **Aplicar a diferença: 18 − 20 = −2** | 15 | **15** |

## Decisão

1. **O contado é comparado com o esperado na hora da contagem**, e o que se aplica é a
   **diferença**, como `AJUSTE_POSITIVO` ou `AJUSTE_NEGATIVO` de origem `INVENTARIO`. O
   esperado é o saldo atual menos o que se moveu **depois** de contado, pela hora em que
   aconteceu — a venda sem servidor, entregue mais tarde, entra no lugar certo.
2. **Quem conta não vê o que o sistema espera.** Nenhuma rota nem tela de contar o envia:
   quem lê "20" conta 20.
3. **Contar e corrigir são permissões diferentes.** `estoque:inventario` conta;
   `estoque:confirmar_inventario`, nova, do gerente e do administrador, vê a diferença e
   confirma. A confirmação é auditada.
4. **Cada contagem é um fato imutável.** Desfazer e mandar recontar são lançamentos novos.
   O celular cria o identificador: o reenvio do Wi-Fi ruim não conta duas vezes, e o
   reenvio com outra quantidade é recusado, e não engolido.
5. **O que ninguém contou não muda.** Vira zero só o que o gerente marca, um a um, e fica
   com o nome dele. "Zerar o que não foi contado" como opção geral esvaziaria a loja por um
   corredor esquecido.
6. **Na dúvida, conta-se de novo.** Se o produto se moveu entre a contagem de um lugar e a
   do outro, ou se a nota de compra do mesmo dia — que tem data, e não hora — foi lançada
   depois, a conta não tem resposta certa. A confirmação espera a recontagem.
7. **Confirma-se o que se viu.** A tela devolve a versão que leu; se alguém contou mais
   nesse meio-tempo, a confirmação é recusada e a tela mostra o novo.

Toda operação que mexe em vários produtos passa a travá-los na mesma ordem: a confirmação
da loja inteira e uma venda esperam uma pela outra, em vez de se derrubarem.

## Alternativas consideradas

| Alternativa | A favor | Contra | Situação |
|---|---|---|---|
| Gravar o saldo contado | A mais simples | Apaga as vendas feitas no meio | ❌ Rejeitado |
| Travar as vendas durante a contagem | Conta exata | Para o caixa (princípio 1) | ❌ Rejeitado |
| Foto do estoque na abertura | Uma leitura só | A contagem dura dias, e a foto envelhece por produto | ❌ Rejeitado |
| Importar planilha | Barato | Exige digitar duas vezes e não sabe a hora de cada linha | ❌ Rejeitado |
| Coletor de dados próprio | Rápido | Equipamento e custo por loja; o celular e o leitor do caixa já existem | ❌ Rejeitado |
| Mostrar o saldo a quem conta | Menos recontagem | Confirma o erro em vez de achá-lo | ❌ Rejeitado |

Não há custo recorrente.

## Consequências

- ✅ Conta-se com a loja aberta, por categoria, com várias pessoas, em mais de um dia.
- ✅ Falta e sobra aparecem separadas e a preço de custo: uma não esconde a outra.
- ⚠️ **Produto no carrinho de um cliente aparece como falta.** Saiu da prateleira e ainda
  não passou no caixa. Vale contar o que gira muito com a loja vazia.
- ⚠️ **Um caixa sem sinal pode ter vendas guardadas.** A conferência avisa. Confirmando
  assim mesmo, elas chegam depois e o estoque fica com essa quantidade a menos.
- ⚠️ **Confirmada, não se desfaz:** conta-se de novo.
- ⚠️ A tela **Estoque** continua mostrando o saldo a quem entra na retaguarda. A contagem é às
  cegas para quem segue o fluxo, e não contra quem quer burlá-la.
- ⚠️ O celular digita o código ou usa um leitor ligado a ele: a câmera exige HTTPS
  (ADR-0028). A etiqueta de peso da balança também não vale; procura-se pelo nome.
- ⚠️ A perda lançada depois de contar conta como acontecida naquela hora.

## Como reverter

`reversao.sql` remove as três tabelas e a permissão. Os ajustes já aplicados ficam: são
movimentos de estoque como os outros.
