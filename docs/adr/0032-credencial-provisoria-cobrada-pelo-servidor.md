# ADR-0032 — A credencial criada por outra pessoa só serve para escolher a própria

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 23/12/2026 |
| **Decisores** | Especialista em Segurança · UX · DBA · Arquiteto · QA |

## Contexto

A ARQUITETURA.md §8.3 promete senha temporária com troca obrigatória no primeiro
acesso. O usuário nascia marcado, o servidor informava — e **nada cobrava**. O PIN
que o administrador digitou no cadastro valia para sempre, e a tela de Usuários
dizia o contrário.

Isso esvazia a auditoria: enquanto duas pessoas conhecem o PIN, "vendido por Maria"
não prova que foi a Maria. Ela responde por falta de caixa com base nesse registro.

A marca também era uma só para o PIN e a senha. Quem escolhesse o PIN no caixa
ficaria com a senha do administrador valendo na retaguarda.

## Decisão

1. **Uma marca por credencial** (`pin_provisorio`, `senha_provisoria`). A sessão do
   caixa cobra o PIN; a da retaguarda, a senha.
2. **Quem cobra é o servidor.** O token emitido com credencial provisória só abre três
   rotas: saber quem é, escolher a nova e sair. O resto responde 403. A tela pede a
   troca, mas não é ela que impede. A renovação da sessão confere de novo.
3. **Escolher só vale enquanto está pendente**, e só para a credencial da sessão. Fora
   disso, trocar sem perguntar a atual deixaria quem passa por uma tela aberta tomar a
   conta do colega.
4. **A nova tem de ser diferente**, e as **outras sessões da pessoa caem**: quem definiu
   a provisória pode ter entrado com ela.
5. **Repor a credencial de outra pessoa vai para a auditoria**, com quem repôs.
6. **PIN previsível e senha fraca são recusados em todo cadastro**, pela regra do
   domínio. O cadastro conferia só o tamanho, e "123456" passava.

## Alternativas consideradas

| Alternativa | A favor | Contra | Situação |
|---|---|---|---|
| **Servidor recusa até a troca** | Vale para qualquer cliente | Um campo a mais no token | **Aceita** |
| Só a tela pede | Simples | Quem chama a API direto não troca nunca (CLAUDE.md §9) | Rejeitada |
| Consultar o banco a cada requisição | Vale no instante da reposição | Uma consulta por bipada para um evento raro | Rejeitada |
| Manter uma marca só | Sem migração | Trocar o PIN apagaria a exigência sobre a senha | Rejeitada |
| Só avisar, sem obrigar | Não interrompe ninguém | É o que havia, na prática | Rejeitada |

**Custo recorrente:** nenhum.

## Consequências

### Positivas

- O registro de quem vendeu, cancelou e deu desconto passa a valer como prova.
- Reposição de PIN deixa rastro.

### Negativas — o custo aceito

- **Numa loja que atualiza, quem usa há meses o PIN que recebeu terá de escolher
  outro** na próxima entrada. É o propósito, e pode surpreender com fila: o guia de
  instalação manda avisar.
- **O PIN reposto no meio do turno interrompe quem está vendendo**, na renovação
  seguinte da sessão (até 15 minutos). A venda aberta está no servidor e volta à tela;
  a que estiver só na estação, durante uma queda, precisa ser passada de novo.
- **A liberação do supervisor aceita o PIN provisório.** Bloqueá-la pararia a fila por
  uma pendência que o operador não resolve. A reposição está na auditoria, com autor.
- Trocar de novo, depois da primeira vez, continua passando pelo administrador.

## Como reverter

`reversao.sql` da migração `credencial_provisoria`. A coluna antiga continua gravada,
então a versão anterior do sistema funciona com o banco migrado.
