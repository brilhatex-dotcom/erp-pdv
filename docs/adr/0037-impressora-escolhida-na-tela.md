# ADR-0037 — A impressora do caixa é escolhida na tela, e o Agente a guarda

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 25/12/2026 |
| **Decisores** | UX/UI · Arquiteto · Especialista em Segurança · DevOps · Analista de Negócios |
| **Complementa** | ADR-0023 e ADR-0030 (Agente Local) e ADR-0036 (segundo caixa) |

## Contexto

Apontar a impressora era editar o `config.json` do Agente no Bloco de Notas, como
administrador, com barras dobradas, e reiniciar um serviço — em cada caixa. A do cabo USB,
que é a comum no balcão, ainda precisava ser compartilhada no Windows antes. Um erro de
vírgula ali impedia o Agente de ligar, e a loja perdia também a venda sem servidor.

## Decisão

1. **A escolha é feita na frente de caixa**, no computador em que a impressora está: menu
   Caixa → Impressora, ou na tela de abertura, antes da primeira venda. Dá para **testar o
   papel e a gaveta antes de salvar**.
2. **O Agente guarda a escolha em `impressora.json`**, ao lado do `config.json`, que tem as
   chaves e não é reescrito. Ela vale mais do que a linha apontada à mão. Arquivo
   estragado volta à do `config.json`, com aviso no registro, e o Agente liga.
3. **A do cabo USB usa a fila do Windows, pelo nome**, por um programa pequeno
   (`erp-impressora.exe`) que entrega os bytes sem o driver mexer neles. Ele é compilado no
   build com o compilador do .NET Framework, que já vem no Windows 10 e no 11.
   Impressora desligada é recusada na hora: comando guardado na fila abriria a gaveta
   sozinho quando o cabo voltasse. Pelo mesmo motivo, com um cupom preso na fila — sem
   papel, tampa aberta — o próximo é recusado.
4. **Quem ajusta é quem pode fazer sangria**, e o servidor confere e anota na Auditoria
   **antes** de a tela pedir ao Agente. O teste da gaveta é uma gaveta aberta sem venda.
   Testar só o papel não exige o servidor.
5. **A tela não aceita caminho de arquivo.** O Agente roda com a conta do sistema: um
   caminho vindo do navegador seria escrita em qualquer lugar do disco. O tipo `ARQUIVO`
   continua existindo só para quem o escreveu no `config.json`.
6. **O papel é quem confirma.** O Windows avisa que aceitou o cupom, não que ele saiu. A
   tela diz o que olhar no papel, e não que deu certo.

O pulso da gaveta vai aos dois conectores da impressora, e os acentos usam a tabela
portuguesa (CP860). Para a impressora que não a tem, há **Imprimir sem acentos**.

## Alternativas consideradas

| Alternativa | A favor | Contra | Situação |
|---|---|---|---|
| Continuar no `config.json` | Nada a construir | Um chamado por caixa instalado | ❌ Rejeitado |
| Escolher na retaguarda | Tudo num lugar | Só o próprio computador enxerga a impressora do cabo dele, e o papel do teste sai longe de quem testa | ❌ Rejeitado |
| Impressora compartilhada (`\\localhost\NOME`) | Sem programa novo | Depende de compartilhamento ligado no Windows, que a loja e o antivírus desligam | ❌ Rejeitado |
| PowerShell a cada cupom | Sem programa novo | Um segundo ou mais por impressão, e o balcão espera a gaveta | ❌ Rejeitado |
| Biblioteca nativa do Node | Conhecida | Compila por versão do Node; quebra na atualização | ❌ Rejeitado |
| Conversar direto com o USB | Sem driver | Exige trocar o driver da impressora em cada loja | ❌ Rejeitado |

## Consequências

- ✅ Instalar a impressora deixa de exigir Bloco de Notas, administrador e reinício.
- ✅ O papel que sai cortado ou com letras trocadas se resolve ali, com quem instala.
- ✅ Voltar de versão é seguro: o Agente antigo ignora o `impressora.json` e usa o
  `config.json`.
- ⚠️ **O Agente não sabe quem está na tela.** Quem tiver o segredo do Agente, entregue a
  todo operador depois de entrar, consegue pedir a gaveta sem passar pelo servidor. Já era
  assim na abertura da venda; exige conhecimento técnico e estar naquele computador.
- ⚠️ Depois de escolher na tela, editar a impressora no `config.json` não tem efeito.
- ⚠️ Provado com impressora de rede simulada e com uma fila de verdade do Windows que
  entrega os bytes a um programa. **Falta o equipamento na mesa**: papel, corte, acentos e gaveta.
