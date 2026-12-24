# ADR-0034 — O instalador copia o banco antes de atualizar, e há como voltar

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 24/12/2026 |
| **Decisores** | DevOps · DBA · QA · Analista de Negócios |

## Contexto

O instalador aplicava as migrações sem copiar o banco antes. Depois de atualizar, a
tela recusa as cópias da versão anterior, porque o esquema delas não serve ao programa
novo. Uma atualização que estragasse os dados deixava a loja sem caminho de volta.

## Decisão

**A ida.** Quando a versão nova tem migração a aplicar, o instalador para o servidor,
faz uma cópia e a prova por restauração, **antes de trocar qualquer arquivo**. Se ela
falhar, o servidor antigo volta e a instalação termina ali: nada foi alterado. O caixa
vende pela fila do Agente enquanto isso.

O programa novo roda de uma pasta temporária, com as ferramentas do PostgreSQL que já
estão instaladas. Ele não usa o Prisma: o banco ainda é o da versão antiga.

**A volta.** `servidor\voltar-versao.js`, para o suporte, guarda o banco de agora,
devolve o de antes da atualização e tira do programa as migrações novas. Quem termina é
o instalador da versão anterior, executado por cima. Sem atalho no menu.

A cópia fica pelo menos 7 dias. O registro dela é a ficha na pasta, e não o histórico
do banco, que é de outra versão.

## Alternativas consideradas

| Alternativa | A favor | Contra | Situação |
|---|---|---|---|
| **Copiar antes de trocar os arquivos** | A falha não custa nada à loja | O programa novo precisa rodar fora do lugar | **Aceita** |
| Copiar logo antes da migração | Mais simples | Se falhar, os arquivos já são os novos e o banco, o velho: loja parada | Rejeitada |
| Exigir a cópia sempre | Uma regra só | Impediria reinstalar a mesma versão para consertar a loja | Rejeitada |
| Usar a última cópia automática | Não custa tempo | Pode ter uma hora, e ninguém a conferiu para isto | Rejeitada |
| Restaurar cópia antiga pela tela | O dono faria sozinho | O servidor teria de migrar o banco com ele mesmo no ar | Adiada |

**Custo recorrente:** nenhum.

## Consequências

- A atualização demora o tempo de uma cópia e de uma restauração de prova.
- Exige 1 GB livre depois da cópia, como toda cópia (ADR-0027).
- **Voltar tira do banco o que a loja fez depois de atualizar.** Fica na cópia "Antes de
  restaurar", mas não há como juntar os dois: quanto antes se volta, menos se perde.
- O banco do treinamento não é copiado nem volta (ADR-0026).
- A prova do `instalador.yml` faz os três caminhos no Windows: recusa sem cópia,
  atualização e volta.

## Como reverter

Tirar do `erp-pdv.nsi` o bloco "Cópia de segurança antes de atualizar". Nenhum dado
depende dele.
