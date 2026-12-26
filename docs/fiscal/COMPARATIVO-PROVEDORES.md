# Comparativo de provedores fiscais

> **Levantado em 26/12/2026, em páginas públicas.** Nada foi contratado, testado nem
> perguntado a vendedor. Preço muda: conferir na página antes de assinar. Este documento
> atualiza os valores de `ARQUITETURA-FISCAL.md` §2; o desenho de lá continua valendo.

## 1. O que decide

1. **Emitir com a loja sem internet** é requisito eliminatório (`ARQUITETURA-FISCAL.md` §5).
   "Contingência offline" num site costuma querer dizer outra coisa: a Secretaria da
   Fazenda caiu, mas a internet da loja funciona. Só serve quem tem **programa instalado
   na loja**.
2. **Preço por nota.** O varejo emite uma NFC-e por venda, e o custo cresce com o movimento.

## 2. Quem tem programa local

| Provedor | Programa na loja | Preço público | Ponto fraco |
|---|---|---|---|
| **Brasil NFe** | Agente, Windows e Linux, API em `127.0.0.1:9155`, sem custo extra | R$ 49,90/mês por CNPJ, NFC-e e NF-e ilimitadas | O Agente está na versão **0.1.0**. Empresa de 2019; não achamos avaliação independente |
| **Focus NFe** | Comunicador Offline, API em `localhost` | R$ 62,90/mês com 500 NFC-e e 100 NF-e; R$ 0,055 por NFC-e a mais | Custo sobe com o movimento. Instalador só a pedido; não diz se é cobrado à parte |
| **PlugNotas (TecnoSpeed)** | NeverStop, API em `localhost:8082` | **Não publica** | Pede Java na máquina; contratação por proposta |
| **ACBr** (biblioteca, sem provedor) | A biblioteca roda na loja e fala direto com a SEFAZ | R$ 1.500/ano para o fabricante, sem custo por loja nem por nota | Contraria a ADR-0015: pede novo ADR. O certificado fica na loja, e cada mudança fiscal vira atualização nossa em todas elas |

## 3. Quem não resolve a queda da internet

Pelo que publicam, montam e assinam a nota no servidor deles:

| Provedor | Preço público |
|---|---|
| NotaHUB | R$ 49,90/mês por CNPJ, ilimitado |
| API NeXT | De R$ 59/mês (2.000 notas) a R$ 899/mês (100.000), CNPJs ilimitados |
| NFE.io | R$ 220/mês (2.000 notas); R$ 410/mês (5.000) |
| Webmania | R$ 249,90/mês (500 notas); R$ 0,99 por nota a mais |
| Nuvem Fiscal | R$ 300/mês no anual (10.000 operações), visto em março de 2026. O suporte passou ao Projeto ACBr em fevereiro |

## 4. Custo por loja, por mês

| Vendas por dia (30 dias) | Notas no mês | Brasil NFe | Focus NFe (Retail) |
|---|---|---|---|
| cerca de 33 | 1.000 | R$ 49,90 | R$ 90,40 |
| 100 | 3.000 | R$ 49,90 | R$ 200,40 |
| 200 | 6.000 | R$ 49,90 | R$ 365,40 |
| 500 | 15.000 | R$ 49,90 | R$ 860,40 |

Conta da Focus: `62,90 + (notas − 500) × 0,055`. Ela avisa que a fatura de 2027 sobe
**cerca de 6,4%** por causa da Reforma Tributária. A variável que mais pesa é o número de
vendas. "Ilimitado" precisa ser confirmado no contrato: pode haver cláusula de uso razoável.

**Quem paga:** o cliente contrata em nome dele (Modelo B, `ARQUITETURA-FISCAL.md` §2.2).
Se o fabricante pagar, o cliente que cresce come a margem.

**Também é da loja:** certificado digital A1 (anúncios de cerca de R$ 110 a R$ 250 por ano),
habilitação de NFC-e na Secretaria da Fazenda, o código CSC e o contador para as regras de
imposto de cada produto.

## 5. O estado da loja muda o trabalho

Segundo a documentação de outro provedor (Spedy), alguns estados pedem cadastro **do
fabricante do sistema**, além do da loja:

| Estado | O que pedem do fabricante |
|---|---|
| Santa Catarina | Credenciamento como desenvolvedor de PAF-NFC-e, vínculo de cada loja e requisitos próprios (Ato DIAT 54/2026) |
| Paraná | Cadastro do fornecedor e do sistema (UPD) |
| Espírito Santo, Pará | Cadastro da desenvolvedora |
| Rio Grande do Sul | Integração entre a NFC-e e o pagamento eletrônico |

Confirmar no portal do estado antes de prometer prazo. São Paulo aceita contingência sem
internet (Portaria SRE 40/2024).

**Regras nacionais conferidas:**

- a NFC-e emitida sem internet deve ser transmitida **até o primeiro dia útil seguinte**
  (Ajuste SINIEF 19/16); os provedores trabalham com 24 horas;
- NFC-e para CNPJ **continua permitida**: a proibição do Ajuste 11/2025 foi revogada pelo
  Ajuste 12/2026 antes de valer.

### 5.1 As duas primeiras lojas: Pernambuco e Maranhão

Conferido em 26/12/2026. Do Maranhão, o portal da Secretaria não abriu daqui: o que segue
vem do texto do regulamento e de sites que o citam.

| | Pernambuco | Maranhão |
|---|---|---|
| Cadastro **do fabricante** | Não exige. A nota precisa levar os dados do **responsável técnico**, que é uma empresa com CNPJ; sem eles, rejeição 972 | Nenhuma exigência encontrada. Confirmar |
| Habilitar a loja | No e-Fisco, com certificado do dono ou do contador: tipos **83** (teste) e **84** (produção), juntos. Sai na hora | No SEFAZ.NET, pela própria loja. Automático, teste e produção |
| CSC | ARE Virtual, até 2 por ambiente | SEFAZ.NET, até 2 por raiz de CNPJ |
| Sem internet | ✅ Aceita. A página oficial pede o envio em **24 horas** | ⚠️ **Texto duvidoso**, abaixo |
| Maquininha ligada ao sistema | Obrigatória, **menos para Simples Nacional e MEI**, que são o nosso público | Nenhuma exigência encontrada. Confirmar |
| CPF ou CNPJ na nota | A partir de R$ 5.000,00 e quando o cliente pede | Igual |
| Cancelamento | 30 minutos | 30 minutos |
| MEI | Não é obrigado à NFC-e | O regulamento não diz. Perguntar ao contador |

**A dúvida do Maranhão.** Desde 03/08/2026, o art. 231-N-J-A, I, do RICMS/MA (Resolução
Administrativa 8/2026) admite a emissão sem internet "na hipótese de operações a que se
referem o § 18 do art. 231-D" — que trata de **NF-e** no lugar da NFC-e. Ao pé da letra, a
NFC-e comum ficaria sem essa saída. **Parece erro de redação**, e isto é dedução nossa: é o
mesmo texto que o Ajuste SINIEF 13/26 pôs no ajuste da **NF-e**; a regra nacional da NFC-e
não mudou; e a outra saída, o EPEC, acaba em 05/04/2027. O que resolve:

1. a loja ou o contador perguntar **por escrito** à Secretaria do Maranhão;
2. emitir uma nota `tpEmis=9` no ambiente de testes de lá e ver se é aceita.

**Por isso, começar por Pernambuco.** Enquanto a resposta não vier, prometer ao Maranhão só
a nota com internet; sem ela, a venda sai com recibo e a nota espera
(`ARQUITETURA-FISCAL.md` §5.1, postura 2).

**O que isto pede ao ERP, com qualquer provedor:**

- [ ] Transmitir em até **24 horas** nos dois estados: é o prazo mais curto publicado.
- [ ] Pedir CPF ou CNPJ **antes de receber**, a partir de R$ 5.000,00. O valor varia por
      estado (a regra nacional é R$ 10.000,00): tabela com vigência, não número no código.
- [ ] Dados do responsável técnico na nota: do fabricante ou do provedor, a combinar.

## 6. O que provar antes de escolher

- [ ] Emitir com a internet desligada, imprimir e transmitir na volta.
- [ ] **Numeração.** O ERP controla número e série (`ARQUITETURA-FISCAL.md` §8). A Focus
      aceita os dois informados na API dela; o Agente da Brasil NFe usa numeração própria.
- [ ] **Segundo caixa com o servidor desligado.** A Brasil NFe liga uma empresa a **um**
      Agente por vez, no servidor. O 2º caixa venderia, mas sem nota até ele voltar.
- [ ] **Acesso ao programa local.** A API do Agente da Brasil NFe não pede senha. Aberta à
      rede, quem estiver no Wi-Fi da loja emite nota: só o nosso servidor deve chamá-la.
- [ ] O programa sobe sozinho com o Windows, sem ninguém entrar na conta.
- [ ] Contrato: limite do "ilimitado", guarda do XML e como sair levando os arquivos.

## 7. O que falta no ERP, com qualquer provedor

O cadastro fiscal (ADR-0039) e a emissão com provedor simulado, no treinamento (ADR-0040),
estão prontos desde 26/12/2026. Falta o que depende do provedor escolhido: o adapter, a
tela das credenciais e do certificado, o DANFE impresso com QR Code e a guarda do XML.

## 8. Recomendação

1. ✅ **Construir primeiro o que não depende de provedor** (§7), com o simulado.
2. **Provar Brasil NFe e Focus NFe em homologação**, sem custo, com a lista da §6. A Brasil
   NFe é a favorita pelo preço fixo, **se** o Agente passar; a Focus é a reserva.
3. Pedir proposta à TecnoSpeed só se as duas falharem.
4. Deixar a ACBr para quando a base justificar: sai mais barata com muitas lojas, mas a
   manutenção fiscal passa a ser nossa.

**Não fazer nada** também é opção: o produto segue vendável só para demonstração e
implantação, não para a loja que precisa emitir.

## Fontes

- Focus NFe: [preços](https://focusnfe.com.br/precos/) · [2027](https://focusnfe.com.br/precos/precos-2027-reforma-tributaria/) · [Comunicador Offline](https://doc.focusnfe.com.br/reference/comunicador) · [NFC-e](https://doc.focusnfe.com.br/reference/emitir_nfce)
- Brasil NFe: [preços](https://www.brasilnfe.com.br/) · [Agente](https://www.brasilnfe.com.br/agente/)
- TecnoSpeed: [PlugNotas](https://plugnotas.com.br/) · [NeverStop](https://atendimento.tecnospeed.com.br/hc/pt-br/articles/14677846968599)
- ACBr: [ACBr Pro](https://projetoacbr.com.br/pro/)
- [NotaHUB](https://notahub.api.br/) · [API NeXT](https://www.apinext.com.br/api-nfe.aspx) · [NFE.io](https://nfe.io/precos/emissao-nfce) · [Webmania](https://webmania.com.br/planos/) · [Nuvem Fiscal](https://www.nuvemfiscal.com.br/planos)
- Pernambuco: [credenciamento e CSC](https://www.sefaz.pe.gov.br/Servicos/Nota-Fiscal-de-Consumidor-Eletronica/Paginas/Credenciamento-de-Contribuintes.aspx) · [contingência](https://www.sefaz.pe.gov.br/Servicos/Nota-Fiscal-de-Consumidor-Eletronica/Paginas/contingencia.aspx) · [responsável técnico e dispensa do Simples](https://www.sefaz.pe.gov.br/Servicos/Nota-Fiscal-de-Consumidor-Eletronica/Paginas/Avisos-NFC-e.aspx) · [regras reunidas](https://bnotas.com.br/nfc-e/pernambuco)
- Maranhão: [credenciamento e CSC](https://sistemas1.sefaz.ma.gov.br/portalsefaz/jsp/pagina/pagina.jsf?codigo=1694) · [RICMS/MA](https://www.legisweb.com.br/legislacao/?id=250035) · [regras reunidas](https://bnotas.com.br/nfc-e/maranhao)
- A dúvida do Maranhão: [Ajuste SINIEF 13/26](https://www.confaz.fazenda.gov.br/legislacao/ajustes/2026/AJ013_26) · [Ajuste SINIEF 43/26](https://www.confaz.fazenda.gov.br/legislacao/ajustes/2026/ajuste-sinief-43-26)
- [Ajuste SINIEF 19/16](https://www.confaz.fazenda.gov.br/legislacao/ajustes/2016/AJ_019_16) · [NFC-e para CNPJ](https://www.contabeis.com.br/artigos/76064/mudancas-na-documentacao-fiscal-nfc-e-para-cnpj-e-mantida/) · [contingência em SP](https://portal.fazenda.sp.gov.br/servicos/nfce/Paginas/Conting%C3%AAncia.aspx)
- Estados: [Spedy](https://docs.spedy.com.br/guides/credenciamento-estadual) · [Ato DIAT 54/2026, SC](https://www.projetoacbr.com.br/forum/topic/94995-paf-nfc-e-em-sc-novas-regras-de-credenciamento-e-prazos-para-desenvolvedores-j%C3%A1-credenciados/)
- Certificado A1: [tabela de abril de 2026](https://rolmyjuncontabilidade.com.br/certificado-digital/certificado-digital-preco/) · [comparativo](https://hackceleration.com/pt/labs/melhor/certificado-digital-a1-cnpj)
