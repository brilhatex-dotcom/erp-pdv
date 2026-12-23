# ADR-0033 — As cópias e os arquivos do banco são só dos administradores do Windows

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 23/12/2026 |
| **Decisores** | Especialista em Segurança · DevOps · DBA · Analista de Negócios |

## Contexto

`C:\ProgramData` deixa qualquer conta do Windows ler. As cópias de segurança e a pasta
do banco herdavam isso: quem usasse o computador do servidor, com a conta que fosse,
levaria num pendrive as vendas, os clientes e o fiado da loja inteira. É dado pessoal
(LGPD), e a cópia não é cifrada (ADR-0027).

## Decisão

O instalador fecha `backup`, `dados` e `agente`, em `C:\ProgramData\ERP PDV`, para
**SYSTEM e Administradores**, a cada instalação ou atualização. As duas primeiras
juntas: fechar só as cópias deixaria o mesmo conteúdo aberto ao lado.

A pasta `log` continua aberta. Não tem dado de cliente, e o suporte pede o arquivo por
telefone a quem estiver na loja.

## Alternativas consideradas

| Alternativa | A favor | Contra | Situação |
|---|---|---|---|
| **Permissão do Windows** | Sem senha nova, vale para o que já existe | O pendrive passa a pedir permissão | **Aceita** |
| Cifrar as cópias | Protege também o pendrive | Exige guardar uma chave: perdida, a cópia não serve. Virá com a cópia em nuvem | Adiada |
| Baixar a cópia pela retaguarda | Dispensa abrir a pasta | Leva os dados sem cifra ao navegador (ADR-0027) | Adiada |
| Não fazer nada | O pendrive segue sem atrito | Qualquer conta do computador leva a loja | Rejeitada |

**Custo recorrente:** nenhum.

## Consequências

### Negativas — o custo aceito

- **Copiar para o pendrive pede permissão de administrador.** No Explorador, o botão
  *Continuar* dá acesso **permanente** àquela conta: numa conta comum, isso reabre a
  pasta. O guia manda fazer a cópia na conta de administrador.
- **Onde todos usam a mesma conta de administrador, nada muda.**
- Uma pasta de cópias trocada à mão no `.env` não é fechada pelo instalador.
- Quem leva o disco embora lê tudo: isso é papel do BitLocker, não da permissão.

## Como reverter

`icacls "C:\ProgramData\ERP PDV\backup" /reset /T`, e o mesmo em `dados`, com os
serviços parados.
