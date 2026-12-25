# ADR-0035 — Os segredos da instalação ficam também junto do banco

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 25/12/2026 |
| **Decisores** | DevOps · DBA · Especialista em Segurança · Analista de Negócios |

## Contexto

A senha do banco é gerada na instalação e só existia em `servidor\.env`, na pasta do
programa. Desinstalar apagava esse arquivo e mantinha as vendas. A instalação seguinte
gerava outra senha, e as vendas ficavam no disco sem ninguém conseguir abri-las.

## Decisão

O instalador grava os mesmos segredos em `C:\ProgramData\ERP PDV\segredos`, fechada para
**SYSTEM e Administradores** como as outras (ADR-0033). Desinstalar não toca nela.

- **Ao instalar, vale primeiro a que está junto do banco**, e depois o `.env`: é ela que
  acompanha a pasta de dados se alguém a trocar ou levar para outro disco.
- **Com banco e sem senha nenhuma, a instalação para** e explica, sem gravar nada. Antes,
  inventava uma senha e falhava adiante com "Falha ao criar o banco".
- **A reinstalação também copia antes de migrar** (ADR-0034): sem programa instalado, a
  cópia sai depois de o banco subir e antes de a migração o alterar.

## Alternativas consideradas

| Alternativa | A favor | Contra | Situação |
|---|---|---|---|
| **Cópia junto do banco** | Vale para outra pasta e outro disco | A senha fica em dois arquivos | **Aceita** |
| O desinstalador poupar o `.env` | Uma linha | Não serve se a pasta do programa mudar, e some se alguém a apagar | Rejeitada |
| Trocar a senha do banco ao reinstalar | Dispensa guardar | Exige abrir o banco sem senha por um instante, a cada vez | Rejeitada |
| Não fazer nada | — | A loja perde o acesso a tudo por um clique comum | Rejeitada |

**Custo recorrente:** nenhum.

## Consequências

- Quem pode ler a senha é quem já podia ler o banco: a exposição não aumenta.
- Quem desinstalou **até a `0.4.5`** já perdeu a senha. A saída é a última cópia de
  segurança numa instalação nova (`INSTALACAO.md`).
- Trocar a senha à mão no `.env` não basta: a próxima atualização devolve a da pasta
  `segredos`.

## Como reverter

Voltar `segredosParaInstalar` a ler só o `.env`. A pasta pode ficar.
