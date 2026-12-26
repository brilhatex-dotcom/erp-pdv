# Pagamento integrado: maquininha e Pix confirmados pelo sistema

> **Levantado em 26/12/2026, só em páginas públicas. Nada foi contratado nem testado.**
> Situação: **proposta, à espera da decisão do responsável pelo produto.** Decidido, vira ADR.

## 1. O que se quer

O caixa envia o valor, o cliente paga, e a venda só é dada como paga quando a empresa de
pagamento confirma. O dinheiro cai na conta **da loja**; nunca passa pelo fabricante.

Resolve três dores: valor digitado errado na maquininha, comprovante de Pix falso e
conferência manual no fim do dia.

## 2. Alternativas

| Opção | Custo fixo | Custo por venda | Limite principal |
|---|---|---|---|
| **Não fazer nada** (hoje) | Nenhum | O da maquininha que a loja já tem | Operador digita o valor e confere sozinho |
| **Mercado Pago Point** | Sem mensalidade; a loja compra a maquininha | Pix 0,49%; débito 1,99% a 1,25%; crédito à vista 4,98% a 3,08%, na hora, conforme o faturamento | Só com a maquininha deles, modelos Smart 1, Smart 2, Pro 2 ou Pro 3 |
| **Stone Connect** | Não publicado | Negociado | Exige entrar no programa de parceiros e passar por homologação |
| **PagBank PlugPag** | Sem mensalidade | O da maquininha | Bluetooth com biblioteca de Windows; exige homologação |
| **TEF** (SiTef e outros) | Revendas anunciam de R$ 135 a R$ 159 por mês no primeiro caixa | O da adquirente | Mensalidade e instalação em cada caixa; aceita várias adquirentes |
| **Pix direto no banco** | Em geral nenhum | De R$ 0 a 1,40%, conforme o banco. Efí: 1,19%. BB: 0,99%, isento para MEI e EI | Só Pix; cada banco é uma integração, com certificado próprio |

**A variável que mais pesa é a forma de pagamento**, depois o faturamento da loja.
Exemplo: R$ 30 mil por mês, sendo R$ 12 mil em Pix, R$ 9 mil no débito e R$ 9 mil no
crédito à vista, na faixa de R$ 20 a 50 mil do Mercado Pago: 58,80 + 116,10 + 279,00 =
**R$ 453,90 por mês**. Não é custo da integração: toda maquininha cobra taxa. A conta
certa é a diferença para o que a loja paga hoje.

**Quem paga:** a loja, direto à empresa de pagamento. O fabricante não tem custo que cresça.

## 3. Recomendação

**Começar pelo Mercado Pago Point**, porque a mesma maquininha faz cartão e Pix, a
documentação é aberta, não há mensalidade e não se achou exigência de parceria para começar.

O lado fraco: **prende a loja à maquininha deles**, e a taxa de quem vende pouco é alta. Por
isso a integração fica atrás da porta `ProvedorPagamento` (`ARQUITETURA.md`), e a Stone
entra depois como segundo adapter. A loja que não quiser trocar continua como está.

## 4. Como funcionaria

1. O operador escolhe cartão ou Pix. O **servidor** cria a cobrança com o valor da venda.
2. A maquininha mostra o valor. A tela do caixa espera, com opção de cancelar.
3. O servidor **consulta** a cobrança até ter resposta. Não depende de aviso (webhook): a
   loja não tem endereço público na internet.
4. Aprovada, o pagamento entra como `INTEGRACAO`. O navegador nunca afirma isso sozinho; a
   regra já existe em `RegistrarPagamento`.

Regras que não se negociam:

- **Sem resposta não é recusa.** Consultar antes de cobrar de novo; cada cobrança leva uma
  chave única. É a mesma regra da nota sem resposta (ADR-0040).
- **Pago e venda não concluída aparece.** Se o caixa cair no meio, o pagamento fica numa
  lista de pendências até alguém concluir a venda ou devolver o dinheiro.
- **A venda nunca para.** Sem internet, o operador cobra como hoje e o sistema registra
  `MANUAL`.
- **Cancelar a venda** pede a devolução do dinheiro, com a liberação do supervisor.
- A chave da conta fica **só no servidor**, protegida, e nunca chega ao navegador.
- No treinamento, só a cobrança simulada.

## 5. O que confirmar antes de vender

- [ ] A loja criar a própria aplicação e colar a chave no sistema. A alternativa (OAuth)
      exige um servidor do fabricante na internet: **custo recorrente**. Falta confirmar
      com o Mercado Pago se o primeiro caminho vale para um sistema vendido a várias lojas.
- [ ] A maquininha em modo integrado ainda aceita venda avulsa quando a internet cai?
- [ ] Taxas vigentes no aplicativo da conta: as daqui são do blog deles.
- [ ] O que a NFC-e exige sobre pagamento integrado. Pernambuco dispensa Simples Nacional
      e MEI da obrigação (`../fiscal/COMPARATIVO-PROVEDORES.md` §5.1).

## Fontes

- Mercado Pago: [Point no PDV](https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview) · [criar cobrança](https://www.mercadopago.com.br/developers/pt/docs/mp-point/payment-processing) · [taxas, 30/07/2026](https://www.mercadopago.com.br/blog/taxas-point-smart-2-por-transacao) · [prazos, 28/09/2026](https://www.mercadopago.com.br/blog/quanto-custa-vender-com-a-maquininha-de-cartao-point-do-mercado-pago)
- Stone: [processo de integração](https://devcenter.stone.com.br/connect-processo-de-integracao)
- PagBank: [PlugPag](https://faq.pagbank.com.br/duvida/o-que-e-e-como-funciona-o-plugpag/224) · [homologação](https://developer.pagbank.com.br/docs/primeiros-passos-pagbank)
- TEF, preços de revenda: [AR Conect](https://grupoarconect.com.br/tef) · [Ravapi](https://loja.ravapi.com/sitef-valor-da-mensalidade-r-13500-para-um-caixa)
- Pix: [Efí](https://sejaefi.com.br/tarifas) · [Banco do Brasil, 10/2026](https://www.bb.com.br/docs/pub/trf/tarifasPJ.pdf) · [comparação entre bancos](https://cajunoar.com.br/blog/taxas-do-pix-para-empresas)
