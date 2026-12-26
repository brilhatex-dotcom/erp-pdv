# ADR-0040 — A nota emitida fora da venda, e simulada só no treinamento

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 26/12/2026 |
| **Decisores** | Fiscal BR · Arquiteto · Segurança · UX/UI · DBA · QA |
| **Complementa** | ADR-0006 (outbox), ADR-0015 (porta), ADR-0022 (fiscal fora do caminho crítico) e ADR-0026 (treinamento) |

## Contexto

O ADR-0022 contava com um provedor simulado que nunca existiu. Sem ele, nada do caminho
da nota estava provado: a fila gravava eventos que ninguém lia, e não havia documento,
numeração, tela nem nova tentativa. Escolher fornecedor antes disso seria testar o
fornecedor e o nosso código ao mesmo tempo.

## Decisão

1. **A venda não muda.** Ela publica o evento e termina. Um emissor, no servidor, lê a
   fila, abre o documento e o leva até o desfecho. Nota que não sai é um aviso, e nunca
   uma venda parada.
2. **O provedor simulado só existe no container do treinamento.** Uma nota falsa entregue
   a um cliente de verdade é venda sem nota com cara de venda com nota. Na loja não há
   rota, emissor nem menção na tela — e não uma opção desligada que alguém possa ligar.
3. **Duas transações por passo, e a conversa no meio.** A primeira grava "o pedido vai
   sair"; a segunda, o que voltou. Falar com o provedor dentro de uma transação seguraria
   o banco da loja pelo tempo da internet.
4. **Resposta perdida vira consulta, nunca segunda emissão.** O identificador do
   documento é a referência no provedor, e o número reservado é reaproveitado.
5. **O número só é gasto depois da conferência local.** Produto sem NCM recusa a nota
   antes de sair da loja, e não deixa lacuna para inutilizar.
6. **Uma série por estação, entregue pelo banco numa instrução só.** Uma venda, uma nota;
   um número, uma nota: as duas garantias são índices únicos, e não cuidado no código.
7. **A nota acompanha a venda.** Cancelar a venda cancela a nota, ou inutiliza o número,
   ou a dispensa. Não há botão de cancelar só a nota: sobraria venda sem documento.
8. **Corrigir a nota é corrigir o produto**, e por isso pede `produto:editar`. A próxima
   venda dele já sai certa.
9. **A história é append-only**, com o XML de cada autorização e evento (princípio 5).

### O que o simulador ensina

Autorizar; recusar produto sem NCM (o bolo de fubá, de propósito) e NCM que não existe;
emitir com a internet desligada e confirmar na volta; cancelar dentro e fora do prazo. A
chave tem formato e dígito verificador de verdade, e **tudo o que se vê diz "sem valor
fiscal"**. A nota de treino aparece só na tela, nunca no papel.

### Fora, de propósito

- **Devolução.** Exige NF-e (modelo 55) de entrada, outro documento.
- **Impressão do DANFE e QR Code.** Dependem do estado e do CSC da loja.
- **Capacidades e saúde do provedor na porta.** Com um provedor só, seriam campos que
  ninguém lê. Entram com o segundo (princípio 6).

## Alternativas consideradas

| Alternativa | A favor | Contra | Situação |
|---|---|---|---|
| Simulador ligável também na loja | O dono testaria com os produtos dele | Um clique errado entrega nota falsa a cliente | ❌ Rejeitado |
| Emitir dentro de `FinalizarVenda` | Menos peças | Venda esperando internet (princípio 1) | ❌ Rejeitado |
| Só dublês nos testes, sem tela | Mais rápido | Ninguém aprende a corrigir uma nota antes da primeira de verdade | ❌ Rejeitado |
| Ambiente de homologação de um fornecedor | Mais real | Exige certificado e contrato antes de ter o que testar | ❌ Fica para depois deste passo |

Não há custo recorrente.

## Consequências

- ✅ Ligar um fornecedor de verdade é escrever um adapter e compô-lo; fila, telas e
  tentativas já existem e estão testadas.
- ✅ A equipe treina a nota recusada sem cliente na frente.
- ⚠️ **Na loja de verdade a fila continua sem leitor.** Quando houver provedor, os eventos
  anteriores têm de ser entregues **sem abrir nota**: senão, a loja emitiria notas de
  meses atrás no primeiro minuto.
- ⚠️ O treino montado por uma versão anterior não tem os dados fiscais. A tela só fala em
  nota depois de "Recomeçar o treino".
- ⚠️ O simulador guarda as notas em memória. Reiniciado o servidor, o pedido repetido dá a
  mesma chave, mas o prazo de cancelamento recomeça.

## Como reverter

Tirar a composição em `montarContainer`: sem ela, não há rota nem emissor. A migração só
acrescenta tabelas, e a reversão é testada.
