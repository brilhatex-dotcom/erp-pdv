# Registro de Decisões Arquiteturais (ADR)

Um ADR registra **por que** uma decisão foi tomada — não o que foi feito. O código
mostra o que foi feito; só o ADR preserva as alternativas descartadas e o motivo.

## Regras

1. **ADRs são imutáveis.** Uma decisão revista **não** é editada: cria-se um ADR novo
   que a supersede, e o antigo é marcado como `Superseado por ADR-XXXX`. Preservar o
   raciocínio antigo evita reabrir a mesma discussão daqui a um ano.
2. **Numeração sequencial**, nunca reaproveitada.
3. **Um ADR por decisão.** Se o título precisa de "e", provavelmente são duas.
4. Toda decisão que altere `docs/ARQUITETURA.md` exige ADR (`CLAUDE.md` §3, etapa 9).

## Índice

| ADR | Decisão | Status |
|---|---|---|
| 0001 | Servidor local com contingência no cliente | Aceito |
| 0002 | SQLite como banco padrão | ❌ **Superseado por [0013](0013-postgresql-unico-embarcado.md)** |
| 0003 | Monorepo com pnpm + Turborepo | Aceito |
| 0004 | Arquitetura hexagonal com domínio puro | Aceito |
| 0005 | Electron no PDV, web na retaguarda | ❌ **Superseado por [0023](0023-pdv-como-pwa-com-agente-local.md)** |
| 0006 | Emissão fiscal assíncrona via Outbox | Aceito |
| 0007 | Estoque como eventos comutativos | Aceito |
| 0008 | UUIDv7 como identificador | Aceito |
| 0009 | Dinheiro em centavos (`bigint`) | Aceito |
| 0010 | Domínio nomeado em português | Aceito |
| 0011 | PIN no PDV, senha + 2FA na retaguarda | Aceito |
| 0012 | Migrações no padrão expand-contract | Aceito |
| [0013](0013-postgresql-unico-embarcado.md) | PostgreSQL único embarcado no instalador | Aceito |
| [0014](0014-escopo-varejo-apenas.md) | Escopo restrito a varejo; serviços fora do produto | Aceito |
| [0015](0015-emissao-fiscal-via-provedor-externo.md) | Emissão fiscal via provedor externo, atrás de abstração própria | Aceito |
| [0016](0016-modulo-fiscal-opcional-por-empresa.md) | Módulo fiscal opcional, habilitado por empresa | Aceito |
| [0017](0017-persistencia-chaves-naturais-e-projecao-travada.md) | Chave natural nas tabelas filhas; trava explícita na projeção de saldo | Aceito |
| [0018](0018-um-papel-por-usuario.md) | Um papel por usuário, com papéis personalizáveis | Aceito |
| [0019](0019-desfecho-explicito-em-transacao.md) | Desfecho explícito em transação, para gravações que sobrevivem ao erro | Aceito |
| [0020](0020-cliente-api-como-pacote-compartilhado.md) | `@erp/cliente-api` compartilhado entre retaguarda e PDV | Aceito |
| [0021](0021-contingencia-do-pdv-em-arquivo.md) | Contingência do PDV em arquivo, não em SQLite | Aceito |
| [0022](0022-fiscal-fora-do-caminho-critico.md) | Fiscal fora do caminho crítico, com provedor simulado completo | Aceito |
| [0023](0023-pdv-como-pwa-com-agente-local.md) | PDV como PWA, com Agente Local dono do hardware e da contingência | Aceito |
| [0024](0024-uma-empresa-por-instalacao.md) | Uma empresa por instalação | Aceito |
| [0025](0025-financeiro-na-transacao-da-venda.md) | A conta a receber nasce na transação da venda | Aceito |
| [0026](0026-modo-treinamento-em-banco-separado.md) | Modo treinamento num segundo banco, com as mesmas regras | Aceito |
| [0027](0027-copias-de-seguranca-da-v1.md) | Cópias de segurança da V1: `pg_dump` provado por restauração, sem PITR e sem cópia externa automática | Aceito |
| [0028](0028-servidor-da-loja-em-http-e-o-navegador-da-estacao.md) | Servidor da loja em HTTP puro: o que o navegador da estação não tem — sem APIs de contexto seguro, `Secure` pelo protocolo | Aceito |
| [0029](0029-custo-e-devolucao-no-relatorio-de-margem.md) | A margem usa o custo congelado no item, e a devolução desconta do dia em que aconteceu | Aceito |
| [0030](0030-agente-local-ativo-na-instalacao.md) | O Agente Local é instalado, tem credencial própria e a venda dele é importada como aconteceu | Aceito |
| [0031](0031-redefinicao-de-senha-no-computador-do-servidor.md) | A senha do administrador é redefinida no computador do servidor, por quem administra o Windows | Aceito |
| [0032](0032-credencial-provisoria-cobrada-pelo-servidor.md) | A credencial criada por outra pessoa só serve para escolher a própria | Aceito |
| [0033](0033-dados-da-loja-so-para-administradores-do-windows.md) | As cópias e os arquivos do banco são só dos administradores do Windows | Aceito |
| [0034](0034-copia-antes-de-atualizar.md) | O instalador copia o banco antes de atualizar, e há como voltar | Aceito |
| [0035](0035-segredos-junto-do-banco.md) | Os segredos da instalação ficam também junto do banco | Aceito |
| [0036](0036-segundo-caixa.md) | O segundo caixa abre a tela em `localhost`, entregue pelo Agente dele | Aceito |
| [0037](0037-impressora-escolhida-na-tela.md) | A impressora do caixa é escolhida na tela, e o Agente a guarda | Aceito |
| [0038](0038-contagem-de-estoque.md) | A contagem corrige pela diferença da hora em que se contou | Aceito |
| [0039](0039-cadastro-fiscal.md) | O cadastro fiscal: uma regra por produto, conferida por tabela com data | Aceito |
| [0040](0040-nota-simulada-no-treinamento.md) | A nota emitida fora da venda, e simulada só no treinamento | Aceito |

> Os ADRs 0001 a 0012 estão descritos em `docs/ARQUITETURA.md` §18 e serão extraídos
> para arquivos próprios conforme cada área for implementada. Os que já têm arquivo
> são os que exigiram análise de alternativas nesta fase.

## Modelo

```markdown
# ADR-XXXX — Título curto e afirmativo

| Campo | Valor |
|---|---|
| Status | Proposto \| Aceito \| Superseado por ADR-YYYY |
| Data | DD/MM/AAAA |
| Decisores | papéis do comitê (CLAUDE.md §1) envolvidos |

## Contexto
O que forçou a decisão. Fatos e restrições, sem opinião.

## Decisão
O que foi decidido, em uma frase afirmativa.

## Alternativas consideradas
Cada uma com o motivo real da rejeição.

## Consequências
### Positivas
### Negativas — o custo aceito, declarado honestamente
### Neutras

## Como reverter
O que precisaria acontecer para esta decisão ser revista.
```
