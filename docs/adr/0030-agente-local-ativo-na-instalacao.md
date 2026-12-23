# ADR-0030 — O Agente Local é instalado, tem credencial própria e a venda dele é importada como aconteceu

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 23/12/2026 |
| **Decisores** | Arquiteto · Especialista em Segurança · DBA · UX · QA · DevOps · Analista de Negócios |

## Contexto

O Agente Local (ADR-0023) constava como pronto, faltando só o instalador
ativá-lo. **Não estava pronto.** Cada peça passava nos próprios testes, e a venda
offline se perdia entre elas. Ligar o serviço, sem mais nada, teria sido pior do
que não ligá-lo: o caixa diria "venda concluída" e a venda sumiria.

| O que se achou | Efeito com o serviço ligado |
|---|---|
| A rota de sincronização exigia sessão de operador, que o Agente não tem | 401 em toda venda da fila — lido como recusa, e a venda **descartada** |
| A fila não dava `fsync`, apesar de o ADR-0021 o prometer | Venda confirmada ao operador podia sumir numa queda de energia |
| Banco fora do ar respondia como erro de regra | A venda virava "recusada" em vez de "tente depois" |
| A marca de importada era gravada em transação separada da venda | Queda no meio, e o reenvio cobraria duas vezes |
| A venda entrava com a hora da sincronização e sem o operador | Relatório do dia errado; ninguém responde pela venda |
| O catálogo era baixado uma vez na vida do processo | Preço de semanas atrás |
| Falha 5xx na renovação derrubava a sessão | O operador caía na tela de entrada, a única que **não** funciona sem servidor |
| A carga do instalador levava o Agente sem dependências, sem configuração e sem serviço | O processo nem subiria |
| O segredo da tela era um valor provisório embutido no build público | Igual em toda a base instalada |

## Decisão

1. **O instalador registra o Agente como terceiro serviço** (`ERPPDVAgente`),
   grava a configuração em `C:\ProgramData\ERP PDV\agente\config.json` e confere
   que ele respondeu. **Falha no Agente avisa e não aborta**: a loja ainda vende
   com o servidor no ar. O serviço **não depende** do serviço do servidor — com a
   dependência, o Windows o pararia exatamente quando ele é necessário.
2. **Dois segredos, com alcances diferentes**, gerados por instalação:

   | Segredo | Entre quem | Quem o conhece |
   |---|---|---|
   | `SEGREDO_AGENTE` | Tela ↔ Agente | A tela o recebe do servidor, depois do login, só na loja de verdade, e o guarda em memória |
   | `CREDENCIAL_AGENTE` | Agente ↔ servidor | Só os dois arquivos de configuração. **Nunca chega ao navegador** |

   Um só não serviria: a tela precisa conhecer o primeiro, e com ele qualquer
   pessoa logada registraria venda em nome de outra. Credencial ausente fecha a
   porta do servidor e não impede o Agente de imprimir.
3. **A venda offline já aconteceu.** Entra com o preço cobrado, na hora em que foi
   feita e em nome de quem vendeu, pelos mesmos casos de uso do balcão e numa
   transação só, junto com a marca de importada. O relógio da estação é aceito,
   **nunca no futuro**.
4. **Venda recusada não sai da estação.** Fica guardada com o motivo, o caixa
   mostra o aviso, e "Tentar de novo" reenvia.
5. **A queda no meio da venda passa a venda para o Agente.** Os itens e pagamentos
   já lançados vão com o preço que a tela mostrava. A venda aberta no servidor é
   cancelada na importação, com motivo e auditoria. Se o servidor já a tinha
   finalizado e só a resposta se perdeu, ela é reconhecida e nada se duplica.
6. **O portão é um teste com os processos de verdade** (`servidor-fora.spec.ts`):
   mata servidor e Agente com `SIGKILL`, vende, e exige que a gaveta bata. O
   workflow do instalador também sobe o Agente a partir da carga, antes de compilar.

## Alternativas consideradas

| Alternativa | A favor | Contra | Situação |
|---|---|---|---|
| **Terceiro serviço, com credencial própria** | Sobe com o Windows, sem login; revogável | Mais um serviço para diagnosticar | **Aceita** |
| Agente dentro do processo do servidor | Um serviço a menos | Cai junto com o servidor: não resolve nada | Rejeitada |
| Agente usando o token do operador | Sem segredo novo | O token vence em 15 minutos — no meio da queda — e a venda ficaria presa a uma sessão que não existe mais | Rejeitada |
| Um segredo só para as duas pontas | Mais simples | O navegador passaria a conhecer o que registra venda no servidor | Rejeitada |
| Não fazer nada | Custo zero | Servidor desligado para a loja: viola o princípio nº 1 do `CLAUDE.md` §4 | Rejeitada |

**Custo recorrente:** nenhum. O de suporte é o terceiro serviço, com log próprio.

## Consequências

### Positivas

- Servidor travado, reiniciando ou com o banco fora: o caixa **que já está aberto**
  na máquina do servidor continua vendendo, e as vendas entram sozinhas depois.
- Comprovante e gaveta saem direto na impressora, quando ela está configurada.

### Negativas — o custo aceito

- **A tela precisa estar aberta e com o operador dentro.** Entrar com PIN exige o
  servidor.
- **A máquina é a mesma.** Este instalador põe servidor e Agente no mesmo
  computador: ele cobre a queda do **programa**, não a da **máquina**. O 2º
  computador ainda não tem Agente e para de vender sem o servidor; depende do modo
  "somente estação".
- **A impressora é apontada à mão**, no `config.json`. Sem isso, o comprovante sai
  pelo navegador, como antes.
- **Desconto não atravessa a queda**: sai da venda, e a tela avisa. Fiado espera o
  servidor, que é quem conhece o limite.
- Se o operador **desiste** de uma venda que começou no servidor e passou para a
  estação, ela continua aberta no servidor; reaparece ao recarregar a tela, e lá se
  cancela.
- O Chrome vem restringindo o acesso de páginas da rede a endereços locais. A
  página aberta por `localhost` não é afetada; a do 2º computador poderá ser,
  quando houver Agente nele. Avaliar junto com o modo "somente estação".

## Como reverter

Parar e desativar o serviço `ERPPDVAgente`. O caixa volta a depender do servidor,
sem perder venda: a fila fica em `C:\ProgramData\ERP PDV\agente`.
