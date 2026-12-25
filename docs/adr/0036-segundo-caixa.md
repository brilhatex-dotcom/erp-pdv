# ADR-0036 — O segundo caixa abre a tela em `localhost`, entregue pelo Agente dele

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 25/12/2026 |
| **Decisores** | Arquiteto · Especialista em Segurança · UX/UI · DevOps · Analista de Negócios |
| **Complementa** | ADR-0028 (rede em HTTP) e ADR-0030 (Agente Local) |

## Contexto

Só o caixa instalado no computador do servidor continuava vendendo com o servidor
parado. Se aquela máquina desligasse, a loja inteira parava.

Levar o Agente ao outro computador não bastava. A tela aberta em
`http://SERVIDOR:3000` é origem insegura: o Chrome não a deixa falar com um programa da
própria máquina, nem guardar a tela para abrir sem rede (ADR-0028).

## Decisão

1. **O Agente do segundo caixa entrega a tela em `http://localhost:3000`** e repassa
   todo o resto ao servidor. Para o navegador, é contexto seguro; para o código da tela,
   nada muda.
2. **O computador entra por código.** A retaguarda dá um nome ao caixa e mostra um código
   que vale **10 minutos e uma vez só**. O instalador o troca por uma **chave que é só
   daquele caixa**. O banco guarda o resumo dos dois, nunca o valor.
3. **A chave abre só a porta do Agente** — baixar catálogo e entregar vendas —, e
   **desligar** um caixa na retaguarda a mata sem mexer nos outros.
4. **O instalador do caixa vai dentro do principal** e o servidor o entrega em `/caixa`.
   Os dois são sempre da mesma versão. Rodar de novo atualiza, sem pedir código.
5. **O identificador do caixa vem da retaguarda**, não do navegador: limpar o Chrome não
   cria outro caixa.

Computador desligado não recusa conexão: fica em silêncio. A tela tem prazo curto para
descobrir a queda, e depois dela cada pedido só dá ao servidor um instante para provar que
voltou.

## Alternativas consideradas

| Alternativa | A favor | Contra | Situação |
|---|---|---|---|
| **Tela em `localhost`, pelo Agente** | Sem ajuste no navegador nem certificado | Um programa a mais para atualizar em cada caixa | **Aceita** |
| Deixar como estava | Nada a fazer | Servidor desligado para a loja inteira | Rejeitada |
| Marcar o endereço como confiável no Chrome | Pouco código | Ajuste à mão em cada computador, que o Chrome pode mudar: um chamado por caixa | Rejeitada |
| HTTPS na rede da loja | Resolve a origem | Certificado por computador, e ele vence (ADR-0028) | Rejeitada |
| A mesma chave em todos os caixas | Mais simples | Computador roubado obrigaria a religar todos | Rejeitada |
| Guardar o PIN em cada caixa, para entrar sem servidor | O caixa reiniciado na queda voltaria a vender | PIN de 6 números se descobre em minutos com o disco na mão | Rejeitada |

**Custo recorrente:** nenhum, nem para a loja nem para o fabricante. O custo que cresce é o
de suporte, com cada caixa instalado: por isso a tela se atualiza sozinha pelo servidor, e
só a mudança no Agente pede o instalador.

## Consequências

### Positivas

- O computador do servidor pode desligar, e o outro caixa continua vendendo.
- O segundo caixa ganha impressão direta, gaveta e tela guardada.

### Negativas

- **Entrar exige o servidor.** O caixa reiniciado durante a queda só volta com ele.
- A chave e o segredo passam pela rede sem criptografia no momento da ligação, como o PIN
  em todo login (ADR-0028). O Wi-Fi dos clientes tem de ser outro.
- **O Agente antigo tem de continuar falando com o servidor novo**: o servidor é
  atualizado primeiro, e os caixas depois. Mudança no contrato é expand-contract.
- Desligar um caixa não impede quem tem PIN de vender nele com o servidor no ar: tira a
  venda sem servidor. As não entregues ficam guardadas nele, e entram se for religado.
- Restaurar uma cópia anterior à ligação esquece o caixa: é preciso ligá-lo de novo.
- O servidor e um segundo caixa não cabem na mesma máquina; o instalador recusa.

## Como reverter

Desligar os caixas na retaguarda e voltar a abri-los por `http://SERVIDOR:3000`, depois
de as vendas pendentes entrarem. A tabela `estacoes_caixa` pode ficar; a migração tem
reversão.
