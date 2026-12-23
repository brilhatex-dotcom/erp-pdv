# ADR-0031 — A senha do administrador é redefinida no computador do servidor, por quem administra o Windows

| Campo | Valor |
|---|---|
| **Status** | Aceito |
| **Data** | 23/12/2026 |
| **Decisores** | Especialista em Segurança · Analista de Negócios · UX · Arquiteto · DevOps · QA |

## Contexto

A recuperação prevista (ARQUITETURA.md §8.3) é "reset presencial pelo ADMIN". Ela
não cobre **o próprio administrador**: na loja de uma pessoa só, quem esquece a
senha não tem a quem pedir. Restava apagar o banco — com as vendas dentro — ou uma
intervenção do suporte direto nas tabelas.

Não é hipótese: aconteceu na primeira instalação da V1 num Windows, no mesmo dia.

No caminho apareceu uma falha: o `servidor\.env`, com a senha do banco e o segredo
que assina as sessões, herdava a permissão de `Program Files`, onde **qualquer
conta do Windows lê**. Quem o lesse trocaria a senha do dono sem ferramenta nenhuma.

## Decisão

1. **Um programa no menu Iniciar do servidor**, *Redefinir senha do administrador*,
   que pede a permissão de administrador do Windows. Mostra quem administra (o que
   também responde quem esqueceu a matrícula), recebe a senha nova duas vezes e,
   se a pessoa quiser, o PIN.
2. **Quem autoriza é o Windows.** O instalador fecha o `servidor\.env` a SYSTEM e
   Administradores; sem essa permissão o programa não alcança o banco.
3. **Nunca por HTTP.** O caso de uso não autentica ninguém: como rota, seria a
   porta dos fundos de toda loja instalada.
4. **Só para usuário ativo que gere usuários.** O operador pede ao administrador; o
   administrador desativado não volta por aqui.
5. **Destrava, derruba as sessões abertas e audita**, na mesma transação. O registro
   diz que foi no servidor e **não atribui autor**: o sistema não sabe quem estava
   na cadeira.
6. **O workflow do instalador instala de verdade**, no Windows do runner, e percorre
   o caminho: cria o administrador, redefine e confere que só a senha nova entra.

## Alternativas consideradas

| Alternativa | A favor | Contra | Situação |
|---|---|---|---|
| **Programa no servidor, com permissão do Windows** | Sem internet, sem custo, sem segredo novo | Exige ir até o computador; é uma janela preta | **Aceita** |
| Código por e-mail | O que todo mundo conhece | Exige internet, serviço de envio e e-mail cadastrado; custo recorrente do fabricante | Rejeitada |
| Senha mestra do fabricante | Resolve por telefone | Um vazamento abre todas as lojas | Rejeitada |
| Código de recuperação impresso na instalação | Funciona sem Windows | É perdido antes da senha | Rejeitada |
| Pergunta secreta | Simples | Numa loja, os funcionários sabem as respostas | Rejeitada |
| Não fazer nada | Custo zero | Um chamado por cliente que esquece, com intervenção no banco | Rejeitada |

**Custo recorrente:** nenhum, para o fabricante ou para o cliente.

## Consequências

### Positivas

- O dono resolve sozinho, com ou sem o suporte ao telefone.
- A senha do banco deixa de ser legível por qualquer conta da máquina.

### Negativas — o custo aceito

- **Quem administra o Windows do servidor pode trocar a senha do dono.** Já podia
  mais do que isso: tem o banco e as cópias nas mãos. A troca fica na auditoria e o
  dono percebe, porque a senha dele para de funcionar.
- **Onde todos usam a mesma conta de administrador do Windows, a proteção é só a
  auditoria.** Recomendar conta comum para o caixa é papel da implantação.
- O token de acesso já emitido vale até vencer (15 minutos).
- Editar o `.env` à mão passa a exigir o editor aberto como administrador.

## Como reverter

Remover o atalho e o `redefinir-senha.js`. A permissão do `.env` deve ficar.
