# ESTADO — onde o projeto está agora

> **Leia este arquivo primeiro.** Ele existe para que qualquer sessão nova de
> desenvolvimento continue de onde a anterior parou, sem reimplementar o que já existe.
>
> Última atualização: **26/12/2026** · Ramo de referência: **`main`**
>
> ⚠️ **Há trabalho vivo fora de `main`.** Confira a §0.1 antes de começar qualquer coisa
> que toque o PDV, a impressão ou a contingência offline.

---

## 0. Regra de ouro para quem chega agora

**`main` é a fonte da verdade.** Comece dela, sempre:

```bash
git fetch origin main
git checkout -B claude/<nome-do-trabalho> origin/main
```

E ao terminar: commit → push → PR → merge em `main` → **apaga a branch**.

**Por que essa regra existe:** em 31/07/2026 duas sessões trabalharam em paralelo sem
saber uma da outra, porque `main` estava vazia e cada sessão criou sua própria branch.
As duas implementaram autenticação — o mesmo módulo, duas vezes, com modelos diferentes.
A unificação custou uma tarde. `main` sempre atualizada é o que impede a repetição.

**E se repetiu.** Em 01/08/2026 aconteceu de novo, duas vezes: uma sessão construiu
ferramentas de impressão enquanto outra ligava a contingência à tela, e uma terceira
mexia no fechamento de caixa. Desta vez o custo foi baixo — as áreas quase não se
cruzaram e o merge saiu limpo. Foi sorte, não processo.

### 0.1 O que está fora de `main` agora

**Conferir isto é o primeiro passo de qualquer sessão.** A lista abaixo envelhece; o
comando não:

```bash
git fetch origin --prune
git branch -r                       # o que existe
git log --oneline origin/main..origin/<branch>   # o que ela tem a mais
```

Em 26/12/2026, só o **menu lateral da retaguarda** (`componentes/MenuLateral.tsx`,
`secoes.ts`), em `claude/busy-knuth-nhll3x`: pedido depois que o responsável pelo produto
testou o `0.9.0-teste` no Windows dele, com a primeira venda certa. As notas simuladas do treinamento (ADR-0040)
entraram pelo PR 26; o cadastro fiscal (ADR-0039) e a comparação dos provedores, pelo
PR 25; a contagem de estoque (ADR-0038), pelo PR 24.

> `claude/jolly-planck-c0ues8` (a V1 do balcão) entrou na `main` em 22/12/2026, pelo
> PR 16, depois de **dois meses parada**. Nesse intervalo outra sessão partiu da
> `main` e refez três correções que ela já tinha. `git branch -r` teria mostrado —
> o comando acima não é formalidade. Ela e `claude/projeto-andamento-47iofe` podem ser
> apagadas.

> Já mescladas e apagadas: `claude/gestao-de-usuarios`, `claude/cadastro-de-empresa`,
> `claude/agente-local`, `claude/pwa-e-quiosque`, `claude/financeiro` e
> `claude/instalacao`.

**Se o seu trabalho encosta em PDV, impressão ou contingência**, fale com essa branch
antes: ou espere o merge, ou parta dela. Começar de `main` e mexer nos mesmos arquivos
produz um conflito grande, porque ela **move arquivos de lugar** — e conflito de
movimentação é o pior de resolver.

> **Quando esta seção ficar desatualizada, corrija-a.** Um `ESTADO.md` que afirma "não
> há trabalho fora de `main`" quando há é pior que nenhum: ele dá permissão explícita
> para a sessão nova ignorar o que existe.

---

## 1. O que já funciona

| Área | Situação | Onde está |
|---|---|---|
| Monorepo, CI, portões de qualidade | ✅ Completo | `turbo.json`, `.github/workflows/ci.yml` |
| Domínio — produto, estoque, venda, caixa | ✅ Completo | `packages/domain/src/` |
| Domínio — acesso (usuário, papel, permissão) | ✅ Completo | `packages/domain/src/acesso/` |
| Casos de uso | ✅ Completo | `packages/application/src/` |
| Persistência PostgreSQL + `UnitOfWork` | ✅ Completo | `packages/database/src/` |
| API HTTP (Fastify) com autenticação | ✅ Completo | `apps/server/src/rotas/` |
| Retaguarda web (React) | ✅ Completo | `apps/web/src/` |
| **Usuários — gestão e primeiro acesso** | ✅ Completo, ponta a ponta | `casos-de-uso/usuarios/`, `rotas/usuarios.ts`, `telas/Usuarios.tsx`, `telas/PrimeiroAcesso.tsx` |
| Design system | ✅ Completo | `packages/ui/src/` |
| Cliente HTTP + sessão compartilhados | ✅ Completo | `packages/cliente-api/src/` |
| **PDV — balcão, do primeiro bipe ao troco** | ✅ Completo | `apps/pdv/src/` |
| Cadastros — categoria, cliente, fornecedor | ✅ Completo, ponta a ponta | domínio → banco → API → telas |
| **Empresa da instalação** | ✅ Completo, ponta a ponta | `domain/cadastros/Empresa.ts`, `casos-de-uso/cadastros/DefinirEmpresa.ts`, `rotas/empresa.ts`, `telas/Empresa.tsx` |
| **Produtos — cadastro completo** | ✅ Completo, ponta a ponta | `casos-de-uso/catalogo/`, `rotas/produtos.ts`, `telas/Produtos.tsx` |
| **Estoque — movimento, saldo e extrato** | ✅ Completo, ponta a ponta | `casos-de-uso/estoque/`, `consultas/estoque.ts`, `rotas/estoque.ts`, `telas/Estoque.tsx` |
| **Estoque — contagem** | ✅ Completo, ponta a ponta, com a loja aberta (ADR-0038) | `domain/src/estoque/contagem/`, `casos-de-uso/estoque/`, `consultas/contagem.ts`, `rotas/contagem.ts`, `telas/contagem/` |
| **Fiscal — cadastro** | ✅ Ligar o módulo, regras de imposto, NCM/CEST/origem e preenchimento em lote (ADR-0039). **A loja não emite nota** — §2.3 | `domain/src/fiscal/`, `casos-de-uso/fiscal/`, `consultas/fiscal.ts`, `rotas/fiscal.ts`, `telas/NotaFiscal.tsx` |
| **Fiscal — emissão, só no treinamento** | ✅ Da fila à nota na tela: recusar, corrigir, contingência e cancelar, com provedor simulado (ADR-0040) | `domain/src/fiscal/DocumentoFiscal.ts`, `casos-de-uso/fiscal/ProcessarNotasFiscais.ts`, `apps/server/src/fiscal/`, `rotas/notas.ts`, `componentes/ModalNotas.tsx` |
| **Compras — entrada de mercadoria** | ✅ Completo, ponta a ponta | `domain/compras/`, `casos-de-uso/compras/`, `rotas/compras.ts`, `telas/Compras.tsx` |
| Barreira de erro da retaguarda | ✅ Tela que quebra não derruba a página | `apps/web/src/BarreiraDeErro.tsx` |
| Cupom ESC/POS e gaveta | ✅ Completo, sem hardware nativo | `packages/printing/src/` |
| Pré-visualização e impressora virtual | ✅ Conferir o cupom sem impressora | `packages/printing/src/previsualizacao.ts`, `apps/agente/src/ferramentas/` (`pnpm --filter @erp/agente impressora:virtual`) |
| Catálogo replicado na estação | ✅ `GET /api/catalogo/replica` → arquivo local | `packages/database/src/consultas/` |
| **Agente Local** | ✅ Serviço HTTP em `127.0.0.1:9787` — impressão, fila offline e catálogo. **O instalador o registra e confere** (ADR-0030); nunca rodou como serviço num Windows | `apps/agente/` |
| Contrato tela ↔ Agente | ✅ Tipos e cliente HTTP compartilhados | `packages/agente-contrato/` |
| **Contingência offline do PDV** | ✅ Da fila à tela, inclusive com a queda no meio da venda. Provada com os processos de verdade | `apps/pdv/src/vendaComQueda.ts`, `casos-de-uso/vendas/ImportarVendaOffline.ts`, `apps/e2e/testes/servidor-fora.spec.ts` |
| **Caixa — abertura e fechamento** | ✅ Completo, com contagem às cegas. Sangria e suprimento pela tela do caixa, com liberação do supervisor | `casos-de-uso/caixa/`, `rotas/caixa.ts`, `telas/Abertura.tsx`, `telas/Fechamento.tsx`, `componentes/ModalMovimento.tsx` |
| **Configuração da loja** | ✅ Segmento, recursos, venda sem estoque, comprovante, balança e logotipo — ponta a ponta | `domain/configuracao/`, `rotas/configuracao.ts`, `telas/Configuracao.tsx` |
| **Balcão da V1** | ✅ Peso, pagamento misto, troco, desconto autorizado, venda guardada, cancelamento e devolução | `apps/pdv/src/telas/TelaDeVenda.tsx`, `casos-de-uso/vendas/` |
| **Auditoria** | ✅ Quem pediu, quem liberou, o quê — na retaguarda | `auditoria/`, `rotas/auditoria.ts`, `telas/Auditoria.tsx` |
| **Cópias de segurança** | ✅ De hora em hora e no fechamento, toda cópia provada por restauração, retenção GFS, restauração pela retaguarda (ADR-0027) | `casos-de-uso/backup/`, `database/src/backup/`, `rotas/copias.ts`, `telas/CopiasDeSeguranca.tsx`, `docs/operacao/BACKUP.md` |
| **Modo treinamento** | ✅ Segundo banco (`erp_pdv_treino`), as mesmas rotas sob `/treino`, loja de demonstração montada sozinha, "Treinar" na entrada do caixa, recomeçar pelo menu. Sem fila, sem gaveta, token e cookie próprios (ADR-0026) | `casos-de-uso/treinamento/`, `database/src/treinamento/`, `rotas/treinamento.ts`, `apps/pdv/src/modo.tsx` |
| Conferência dos caixas na retaguarda | ✅ Lista com divergência por sessão | `consultas/sessoesDeCaixa.ts`, `apps/web/src/telas/Caixas.tsx` |
| **Cenários de aceitação da V1** | ✅ Os 13 cenários do pedido do produto e os 3 exemplos de conferência, pela API contra o PostgreSQL real | `apps/server/src/testes/Aceitacao.test.ts` |
| **Teste no navegador (E2E)** | ✅ Um dia de caixa no Chromium — os 3 exemplos, peso, fechamento às cegas —, o treino sem rastro na loja e o **servidor morto no meio da venda**, com o Agente de verdade. Job próprio no CI | `apps/e2e/`, `pnpm e2e` |
| **PWA do PDV** | ✅ Manifesto, ícones e service worker — a tela abre com o servidor da loja fora do ar | `apps/pdv/public/`, `apps/pdv/src/sw/` |
| **Casca de quiosque** | ✅ Electron opcional, tela cheia, **sem lógica** (ADR-0023) | `apps/quiosque/` |
| **Financeiro — contas a receber e a pagar** | ✅ Completo, ponta a ponta. O crediário da venda vira título na mesma transação (ADR-0025) | `domain/financeiro/`, `casos-de-uso/financeiro/`, `rotas/financeiro.ts`, `telas/Financeiro.tsx` |
| **Relatórios — vendas e margem** | ✅ Completo, ponta a ponta. Por dia, forma, operador, categoria e produto, com planilha para o Excel. Já sem as devoluções; margem com custo congelado (ADR-0029) | `consultas/relatorioDe*.ts`, `rotas/relatorios.ts`, `telas/Relatorios.tsx` |
| **Dia da loja** | ✅ Período de relatório, caixa e vencimento no fuso da loja (`FUSO_HORARIO`, padrão: o da máquina) | `apps/server/src/http/periodo.ts`, `apps/web/src/periodo.ts` |
| **Servidor entrega as telas** | ✅ PDV na raiz, retaguarda em `/retaguarda`. **É o que faz o service worker registrar** | `apps/server/src/http/estaticos.ts` |
| **Instalador Windows** | ⚠️ Instalado e reinstalado num Windows em 02/08/2026 (defeitos achados, corrigidos). A V1 foi instalada pela primeira vez em 23/12/2026 (`0.4.0-teste`): o caixa e o treino abrem; falta o roteiro completo — ver §2.1.1 | `apps/instalador/`, `.github/workflows/instalador.yml` |

**4.452 testes passando**, e mais **31 no navegador** (`pnpm e2e`). Todos os portões do `CLAUDE.md` §7 verdes — o de E2E para venda completa e fechamento de caixa; o de emissão fiscal espera o fiscal.
O grafo de dependências está **sem nenhum órfão**.

Verificação completa em um comando:

```bash
pnpm verify     # format:check + lint + typecheck + arch + test:cov + audit --prod
```

> Exige o PostgreSQL de teste no ar: `pnpm db:up`.

---

## 2. O que falta — na ordem decidida em 01/08/2026

> **A ordem abaixo é decisão do responsável pelo produto, não sugestão técnica.**
> O fiscal deixou de ser bloqueador (ADR-0022): entra **depois** de tudo isto.

### 2.1 As duas frentes que destravavam o resto — ambas concluídas

- ~~**Cadastro da empresa**~~ ✅ **Pronto.** CNPJ, razão social, endereço, regime
  tributário e contato, com índice único no esquema garantindo a linha única
  (ADR-0024). O CNPJ não muda depois de salvo: trocá-lo é outra empresa, e as
  notas já emitidas passariam a apontar para um emitente que nunca as emitiu.
  **Falta o logotipo** — entra junto com a impressão comum (módulo 19), que é
  quem vai usá-lo.
- ~~**Agente Local**~~ ✅ **Pronto** (ADR-0023). `apps/agente` é um serviço Node
  em `127.0.0.1:9787`, dono da impressão, da fila offline e do catálogo
  replicado. `FilaDeVendas`, `ReplicaCatalogo` e `Sincronizador` **mudaram de
  casa, não foram reescritos**. A casca Electron e a ponte IPC saíram; a tela
  fala HTTP pelo `@erp/agente-contrato`.
  **"Pronto" era engano até 23/12/2026**: a venda da fila recebia 401 e era
  descartada, entre outros defeitos que o ADR-0030 lista. Cada peça passava
  sozinha; ninguém tinha testado as três juntas.

### 2.1.1 ⬅️ PRÓXIMO — gerar o instalador da V1 e instalá-lo num Windows de teste

O `instalador.yml` foi executado pela primeira vez em 02/08/2026 (run
30744827814). Tudo até a compilação passou: as dependências, o build, a montagem
do conteúdo, o download do Node, do PostgreSQL e do NSSM. **A compilação falhou**
— e a leitura do log expôs quatro defeitos que teriam quebrado *toda* instalação:

| Defeito | Por que quebrava | Situação |
|---|---|---|
| NSIS não vem mais no runner `windows-latest` | `makensis não encontrado` | ✅ Instalado por `choco`, versão fixada |
| `initdb --pwfile` apontava para arquivo que ninguém criava | `initdb` falhava no 1º passo | ✅ `preparar` escreve o arquivo, e roda **antes** do `initdb` |
| Segredos gerados **depois** do `initdb` | `.env` com senha que o cluster nunca teve | ✅ Ordem invertida no NSIS |
| `migrar` chamava `npx prisma` | Só o `node.exe` é embarcado: não há `npx` | ✅ CLI do Prisma vai junto, chamado por caminho |
| Banco `erp_pdv` nunca era criado | `database does not exist` | ✅ Novo comando `criar-banco` |

Achados no mesmo caminho e corrigidos: reinstalar por cima de uma loja gerava
segredos novos e **perdia o acesso ao banco com as vendas dentro**; os atalhos
usavam `.lnk` para endereço `http`, que não abre nada; o `netsh` empilhava regra
duplicada a cada reinstalação; e as portas nunca eram conferidas, apesar de
`portaLivre` existir e ser testada.

| Parte | Situação |
|---|---|
| Servidor entregar as telas | ✅ **Testado** — 14 casos contra o servidor real |
| Preparação da instalação (segredos, `.env`, portas, banco) | ✅ **Testado** — 48 casos, 100% de cobertura |
| Migração pelo CLI embarcado | ✅ **Executada de verdade**, pela árvore do `pnpm deploy`, contra Postgres real |
| Montagem do conteúdo no runner Windows | ✅ **Executada** |
| Servidor subindo pela carga do instalador | ✅ **Executado** — PDV, `sw.js`, manifesto e retaguarda respondendo 200, lendo o `.env` gerado, contra Postgres real |
| Script NSIS | ✅ **Compila** — run 30746227226 |
| Executável gerado | ✅ `erp-pdv-0.8.0-teste-instalador.exe`, **100,9 MB** — run 51955734101, de `8d0fe09`, com o cadastro fiscal (ADR-0039); 22,3 MB são o instalador dele, que vai dentro. Só recebeu o nome `instalador-windows` depois de passar nas três provas abaixo |
| Provas no Windows do runner | ✅ **Instalação**: do zero, três serviços, pastas fechadas, senha redefinida, cópia, reinstalação da mesma versão; **desinstala e instala de novo** com tudo no lugar, para sem a senha do banco e recupera pela cópia. ✅ **Impressora** (ADR-0037): numa fila de verdade do Windows, lista pelo nome com acento, os bytes do cupom chegam intactos, e impressora solta ou com cupom preso é recusada. ✅ **Atualização**: vende no `0.4.2-teste`, instala a nova por cima, confere a venda, a senha e a troca de PIN, faz cópia, vende e **restaura**; recusa atualizar quando a cópia de antes não sai; e **volta** ao `0.4.2-teste` com a venda no lugar — `apps/instalador/provas/`. ✅ **Segundo caixa**: baixa o instalador do servidor, liga com o código, vende com o serviço do servidor parado, atualiza por cima sem código, entrega, fecha com a gaveta batendo e desinstala; cada instalador se recusa a rodar no computador do outro |
| Sequência completa ensaiada no Linux | ✅ `preparar` → `conferir` → `initdb` → `criar-banco` → `migrar` → `verificar`, com Postgres real, 27 tabelas, primeiro acesso e reinstalação por cima preservando os segredos |
| Instalação numa máquina Windows | ✅ **Feita em 02/08/2026** (sete correções vindas dessas instalações, ver abaixo): falhou no `initdb`, depois no serviço, e a primeira instalação que chegou ao fim (`a28420a`) subiu o serviço e abriu o PDV. Reinstalação por cima também testada. O último build verde foi o run #10 (`fb755e0`). A V1 (`0.4.0-teste`) foi instalada em 23/12/2026: servidor no ar, caixa e modo treinamento abrindo. ⚠️ **Ainda não exercitados no Windows**: venda na loja, cópias de segurança e a queda do servidor |

**Por que o resto não foi executado:** o ambiente de desenvolvimento é Linux.
Compilar NSIS e registrar serviço do Windows exige Windows. O `instalador.yml`
roda em `windows-latest` e é ali que a prova acontece — mas ele dispara **só
manualmente ou em tag `v*`**, para não gastar minuto de runner Windows a cada
commit.

> 🔴 **Não use nenhum `.exe` de agosto.** Nenhum tem a V1, e o do run 30746227226 abre
> a retaguarda **em branco**. Use o `0.7.0-teste`.

**O que as instalações reais de 02/08/2026 acharam** (cada item virou um commit,
todos já na `main`):

| Commit | Achado numa máquina Windows de verdade |
|---|---|
| `984e7c2` | `initdb` falha em `Program Files`; acentos ilegíveis na tela do instalador |
| `d9d057d`, `88e143b` | Serviço do Windows não subia: aspas do NSSM e `package.json` ausente da carga |
| `a28420a` | 1ª instalação até o fim: o serviço subiu, o PDV abriu — e a retaguarda abriu **em branco** (assets pedidos na raiz) |
| `6a4603e` | Administrador recém-criado entrava na retaguarda e **não no caixa**: faltava o PIN |
| `31a5a9c` | Reinstalar por cima: uma caixa de erro por DLL, com o serviço do banco no ar |
| `fb755e0` | O operador bipava e recebia "abra o caixa" — **sem tela de abertura** |

Em todas, o servidor era aberto por `localhost`. O que só aparece **na segunda
origem** — o 2º computador, por `http://NOME:3000` — foi achado em 18/10/2026
(ADR-0028).

**O próximo passo é:**

1. ~~gerar o instalador~~ ✅ feito em 25/12/2026 (`0.7.0-teste`). Baixar o
   artefato `instalador-windows` do run 51868612390 — **expira em 25/01/2027**; depois
   disso, Actions → **Instalador Windows** → *Run workflow* em `main`;
2. ~~instalar num Windows **de teste**~~ ✅ feito em 23/12/2026;
3. seguir `docs/operacao/PRIMEIROS-PASSOS.md` e, depois, o roteiro de usabilidade.

**O que a instalação de 23/12/2026 achou** — corrigido depois do `0.4.0-teste`,
que ainda tem todos (os da retaguarda e da senha, no `0.4.2-teste`):

| Achado | Correção |
|---|---|
| O Chrome preencheu a entrada do caixa com o acesso de outro sistema aberto antes em `localhost` | `CampoPin`: o PIN saiu do gerenciador de senhas; matrícula (caixa e retaguarda) e PIN só aceitam números. Provado num Chromium com senha guardada: o campo antigo era preenchido, o novo não |
| O atalho abre o caixa, e nada dizia onde criar o primeiro acesso | A entrada avisa que ninguém está cadastrado e leva à retaguarda |
| O administrador de uma instalação anterior não entrava mais, e não havia como recuperar a senha | *Redefinir senha do administrador*, no menu Iniciar do servidor (ADR-0031). Junto: o `servidor\.env` era legível por qualquer conta do Windows |
| Produto sem foto mostrava "▢" e parecia figura quebrada | Aparece o desenho da categoria |

O workflow do instalador passou a **instalar de verdade** no Windows do runner, criar
o administrador e redefinir a senha pelo programa do atalho. ✅ Passou no run
51418875948. No run 51518771983 (24/12/2026) passou também a conferir as pastas
fechadas, fazer uma cópia pela API e reinstalar por cima, com a senha continuando a
valer. No run 51648622293 passou a **atualização** a partir do `0.4.2-teste`, com
migração a aplicar, e a **restauração**. ⚠️ O clique no atalho, com o pedido de permissão
do Windows, só se prova à mão.

A versão anterior é fixa no `instalador.yml` (`COMMIT` e `VERSAO` do job `anterior`):
**troque quando uma mais nova chegar a uma loja**. O roteiro da loja (`loja.ts`) roda com
o Node puro contra qualquer servidor no ar, e dá para ensaiá-lo no Linux.

**O que o ensaio dessa prova achou:**

- ✅ Corrigido: a cópia feita à mão sumia na cópia seguinte da mesma hora, como a do
  fechamento do caixa. Agora fica sete dias.
- ✅ Corrigido: o instalador aplicava as migrações sem cópia antes, e não havia como
  voltar. Agora copia e confere **antes de trocar arquivos**, desiste se não conseguir, e o
  suporte tem o `voltar-versao.js` (ADR-0034). A prova faz os três caminhos.
- ✅ Corrigido: desinstalar apagava a senha do banco, e a instalação seguinte não abria as
  vendas que ficaram. A senha agora fica também em `segredos`, junto do banco (ADR-0035), e
  a cópia de antes de atualizar vale também para quem desinstalou primeiro. Quem
  desinstalou até a `0.4.5` recupera pela última cópia (`INSTALACAO.md`).

**O que a construção do segundo caixa achou** (25/12/2026):

- ✅ A tela só reabria sem servidor a partir da **segunda** visita: o service worker não
  guardava o que a primeira tinha baixado antes dele.
- ✅ Com o servidor já de volta, o fechamento do caixa ainda recebia "sem conexão" por até
  dois segundos. Achado no teste com o navegador.
- ✅ Um link para `localhost:3000//outro.site/` abriria a página de fora com a origem do
  caixa. O `0.5.0-teste` tem essa falha: não o use.

**O que observar**, em ordem de risco:

1. ~~a migração roda nos **dois** bancos (loja e treino) pelo motor embarcado, e o
   treino aparece na entrada do caixa~~ ✅ 23/12/2026;
2. ~~a cópia de segurança roda com o `pg_dump` embarcado (`PASTA_BINARIOS_POSTGRES`)~~
   ✅ 24/12/2026, no runner, e a **restauração** também;
3. reinstalar por cima atualiza o `.env` (acrescenta `DATABASE_URL_TREINAMENTO`) e
   preserva os segredos e o banco;
4. um **segundo caixa**, com duas máquinas de verdade: baixar em `/caixa`, ligar, desligar
   o computador do servidor da tomada e vender (ADR-0036);
5. uma **impressora térmica de verdade** (ADR-0037): escolher na tela, imprimir o teste,
   conferir largura, acentos e corte, e abrir a gaveta.

O instalador `0.2.0-teste` **não tem o Início** nem as duas correções de 22/12/2026:
devolução em dinheiro aparecia como falta na conferência de caixa, e a lista do
Financeiro escondia contas vencidas atrás das já quitadas. O `0.3.0-teste` tem tudo.

O `0.3.0-teste` **não ativa o Agente Local**; o `0.4.0-teste` registra três
serviços, e há mais a observar no Windows:

1. `ERP PDV — Agente do caixa` aparece em execução nos Serviços;
2. com o caixa aberto, parar **só** o `ERP PDV — Servidor`, vender, iniciá-lo de
   novo: a venda entra sozinha e o fechamento bate;
3. escolher uma impressora na tela do caixa e reinstalar por cima: ela continua lá.

> ✅ **O servidor da loja serve a PWA** (`apps/server/src/http/estaticos.ts`): PDV na
> raiz, retaguarda em `/retaguarda`, e o service worker registra porque a origem é a
> mesma. O teste no navegador (`pnpm e2e`) usa exatamente esse caminho.

### 2.2 Módulos do ERP, na ordem pedida

| # | Módulo | Situação |
|---|---|---|
| 1 | Login | ✅ Pronto |
| 2 | Usuários | ✅ Pronto — domínio, casos de uso, rotas, tela e **primeiro acesso da instalação** |
| 3 | Empresas | ✅ Pronto — cadastro único por instalação, com aviso de aptidão a emitir. O logotipo mora na configuração da loja e sai no PDV e no comprovante |
| 4 | Clientes | ✅ Pronto |
| 5 | Fornecedores | ✅ Pronto |
| 6 | Produtos | ✅ Pronto — cadastro, alteração, busca da retaguarda e correção de preço pelo supervisor |
| 7 | Estoque | ✅ Movimento, saldo, extrato e contagem da loja (ADR-0038) |
| 8 | Compras | ✅ Nota de entrada, cancelamento com estorno e lista. **Falta o pedido de compra** — ver §2.4 |
| 9 | Vendas | ✅ Pronto |
| 10 | PDV | ✅ A V1 do balcão completa, PWA servida pelo servidor da loja, modo treinamento — e testada no navegador (`pnpm e2e`) |
| 11 | Caixa | ✅ Abertura, fechamento, conferência, sangria e suprimento |
| 12 | Financeiro | ✅ Contas a receber e a pagar, baixa parcial, estorno, parcelamento, adiamento e cancelamento. **Falta a conciliação bancária** — ver §2.4 |
| 13 | Relatórios | ✅ Vendas e margem por período, conferência de caixa e planilha para o Excel. **Faltam** curva ABC, giro de estoque e DRE — ver §2.4 |
| 14 | **Dashboard** | ✅ Pronto — tela **Início** da retaguarda (`/api/painel`): o dia contra o mesmo dia da semana passada até a mesma hora, o mês, 14 dias em gráfico, caixas abertos e avisos que levam à lista já filtrada |
| 15 | **Backup** | ✅ Camada local completa (ADR-0027). **Faltam** a cópia externa automática e cifrada e o PITR — decisão de custo pendente |
| 16 | Instalação | ⚠️ NSIS, PostgreSQL embarcado, três serviços, firewall e verificação de saúde. Instalado e reinstalado num Windows em 02/08/2026; a V1, em 23/12/2026, com o roteiro ainda por fazer — ver §2.1.1 |
| 17 | **Atualização** | ⬜ Com PWA, a tela se atualiza sozinha; falta o Agente Local e o servidor, que se atualizam rodando o instalador por cima |
| 18 | PWA | ✅ Manifesto, ícones, service worker e instalação na área de trabalho, servidos pelo servidor da loja |
| 19 | **Impressão comum** | ⬜ Impressora de folha A4, para relatórios e pedidos |
| 20 | **Impressoras térmicas por marca** | ⚠️ ESC/POS genérico pronto, escolhido e testado na tela do caixa (ADR-0037). Falta provar em Bematech, Elgin, Epson e Daruma de verdade |

### 2.3 Só depois de tudo acima — fiscal com provedor real

Até lá, o `ProvedorFiscalSimulado` cobre emissão, rejeição, cancelamento, inutilização,
XML, contingência e eventos, **só no treinamento**.

| Passo, sem contratar ninguém | Situação em 26/12/2026 |
|---|---|
| Cadastro fiscal: módulo, regras, NCM/CEST/origem, lote | ✅ ADR-0039 |
| Porta `ProvedorFiscal` e o simulado | ✅ ADR-0040 |
| Documento, série e número por caixa, fila de emissão, tela de notas | ✅ ADR-0040 |
| Nota recusada e contingência no treinamento | ✅ ADR-0040 |
| DANFE impresso, com QR Code | ⬜ Depende do estado e do CSC da loja |

⚠️ **Na loja de verdade ninguém lê a `eventos_outbox`.** Ao compor o provedor real, os
eventos anteriores têm de ser entregues sem abrir nota (ADR-0040, consequências).

Provedores, preços e o que provar antes de escolher:
`docs/fiscal/COMPARATIVO-PROVEDORES.md`. A primeira loja é em
**Pernambuco** e a segunda no **Maranhão**: começar por Pernambuco (§5.1 de lá). ⚠️ No
Maranhão, o texto da lei deixa em dúvida a nota sem internet.

**Instalação com simulado é válida para demonstração, homologação e implantação —
não para uma loja operar legalmente.** Quem vender o produto precisa saber disso.

### 2.3.1 Pagamento integrado — adiado em 26/12/2026 pelo responsável pelo produto

Fica para depois do teste do PDV como está. O pedido: a maquininha recebendo o valor do caixa e o Pix se
confirmando sozinho. Alternativas, custo e recomendação (Mercado Pago Point) em
`docs/pagamentos/COMPARATIVO-PAGAMENTOS.md`. Nada foi construído.

### 2.4 Dívidas conhecidas, pequenas e nomeadas

- ~~Venda offline entra no dia em que sincronizou~~ ✅ **Resolvido** (ADR-0030): entra na
  hora em que foi feita, nunca no futuro.
- **Crediário vendido depois das 21h vence um dia depois.** O vencimento soma dias
  ao instante em UTC. Erra a favor do cliente, e corrigir passa por levar o fuso
  até `planoDeParcelas`, no domínio.
- **Relatórios que faltam:** curva ABC, giro de estoque e DRE. Os dois primeiros
  saem dos dados que já existem; o DRE depende de classificar as contas a pagar.
- **Quatro versões forçadas em `pnpm-workspace.yaml`** (`overrides`), por
  vulnerabilidade alta. Duas vêm do Prisma 6, que não terá correção: o destino é
  migrar para o Prisma 7. Sobram 4 avisos **moderados** em `glob` e `minimatch`, via
  `@fastify/static`.
- **O Início não se atualiza sozinho, de propósito.** Cada requisição pode renovar a
  sessão da retaguarda; uma tela que consulta de minuto em minuto manteria o login
  vivo para sempre num computador abandonado. Atualiza ao voltar para a janela.
  **Gatilho:** se houver encerramento por inatividade medido na tela, dá para rever.
- **`disableRequestLogging` do Fastify está obsoleto** e escreve um aviso na
  partida. Sai no Fastify 6; trocar por `logController` antes de atualizar.
- ~~Sangria e suprimento não têm tela~~ ✅ **Resolvido**: o menu do caixa abre `ModalMovimento`, com a
  liberação do supervisor quando a rota devolve `AUTORIZACAO_NECESSARIA`.
- ~~`sessoes_caixa.operador_id` não tem FK~~ ✅ **Resolvido** na migração
  `balcao_completo`, como `NOT VALID`: vale para toda linha nova, e as antigas
  não são varridas na migração. **Gatilho:** um `VALIDATE CONSTRAINT` numa
  migração futura, depois de conferir que nenhuma linha antiga aponta para
  usuário inexistente.
- **A restauração de cópia espera os caixas fecharem** (ADR-0027). O motivo original —
  a venda recusada saía da fila — não existe mais: a recusada fica guardada e a tela
  oferece "Tentar de novo" (ADR-0030). A trava pode virar aviso, e ainda não virou.
- **Reabertura de caixa não existe.** A permissão `caixa:reabrir` está definida e
  não é usada por nada. Não foi implementada de propósito: reabrir invertendo o
  status é o `UPDATE` que o princípio 5 proíbe. Se o negócio precisar, o caminho é
  um evento de correção — e isso exige ADR.
- ~~O servidor da loja não serve a PWA~~ ✅ **Resolvido.** `http/estaticos.ts`
  entrega o PDV na raiz e a retaguarda em `/retaguarda`, com `sw.js` sem cache e
  arquivo com hash cacheado por um ano.
- **A V1 foi instalada, e ainda não exercitada, num Windows** (§2.1.1): caixa e
  treino abrem; venda na loja, cópias de segurança e queda do servidor, não. É a
  maior incerteza aberta no projeto hoje.
- **O instalador não é assinado.** Decisão registrada: certificado custa de
  R$ 1.500 a R$ 5.000 por ano e exige token físico ou HSM desde 2023. O Windows
  mostra "Editor desconhecido"; o `docs/operacao/INSTALACAO.md` explica ao
  técnico o que fazer. Quando houver certificado, é um passo `signtool` no
  workflow — nada no produto muda.
- ~~O modo "somente estação de caixa" não existe~~ ✅ **Resolvido** (ADR-0036): o servidor
  entrega em `/caixa` um instalador só do caixa, compilado antes do principal e posto
  dentro dele.
- ~~A troca obrigatória de senha não é cobrada~~ e ~~o reset feito em Usuários não vai
  para a auditoria~~ ✅ **Resolvidos** (ADR-0032): o servidor recusa tudo até a pessoa
  escolher a própria credencial, uma marca para o PIN e outra para a senha.
- ~~As cópias de segurança são legíveis por qualquer conta do Windows~~ ✅ **Resolvido no
  instalador** (ADR-0033), junto com a pasta do banco. Conferido no
  Windows do runner (run 51518771983).
- **`usuarios.precisa_trocar_credencial` sai numa migração futura.** Só continua gravada
  para a versão anterior poder voltar.
- **Ninguém troca a própria credencial fora do primeiro acesso.** Passa pelo
  administrador. Se for pedido, a tela tem de perguntar a atual (ADR-0032).
- ~~O 2º computador não tem Agente~~ ✅ **Resolvido** (ADR-0036). ⚠️ Falta testar com
  **duas máquinas de verdade**: nome do servidor na rede, firewall e desligar o computador
  dele. Um Windows só, fazendo os dois papéis, não prova isso.
- **O caixa reiniciado durante a queda não entra**: o PIN exige o servidor. Decidido assim
  (ADR-0036); se as lojas pedirem, é outro ADR.
- **Nada avisa que um caixa está com o programa antigo.** A tela se atualiza pelo servidor,
  o Agente não. Enquanto isso, o servidor aceita o contrato da versão anterior.
- ~~A impressora se aponta à mão~~ ✅ **Resolvido** (ADR-0037): escolhida e testada na frente
  de caixa. ⚠️ **Nenhuma impressora de verdade foi testada ainda.**
- **O Agente não sabe quem está na tela**: quem tem o segredo dele abre a gaveta sem passar
  pelo servidor (ADR-0037).
- **Aberto pelo nome do servidor, o 2º computador funciona online, sem tela guardada**
  (ADR-0028). O caixa ligado (ADR-0036) abre em `localhost` e não tem esse limite.
- **O ícone do PWA é provisório.** Gerado por `apps/pdv/scripts/gerar-icones.mjs`,
  um cupom estilizado sem tipografia. Serve para a instalabilidade; a marca do
  produto substitui os três PNG sem tocar em código.
- ~~O segredo do Agente vem no build da PWA~~ ✅ **Resolvido** (ADR-0030): o servidor o
  entrega depois do login.
- ~~Cancelar a venda não cancela os títulos dela~~ ✅ **Resolvido**:
  `CancelarVenda` alcança
  `titulos.porDocumento(vendaId)` na mesma transação.
- **Conciliação bancária não existe.** A permissão `financeiro:conciliar` está
  definida e **não é usada por nada**, como `estoque:inventario` e
  `caixa:reabrir`. Conciliar exige importar extrato (OFX) e casar lançamentos —
  domínio novo, não rota faltando. Não bloqueia nada: o lojista de bairro
  confere o extrato no aplicativo do banco.
- **O recebimento de fiado não entra na sessão de caixa.** É deliberado e está
  comentado em `MovimentarTitulo.ts`: a sessão é conferida contra a contagem
  física do turno da **venda**, e o fiado chega dias depois, muitas vezes com
  outro operador. Somá-lo faria o fechamento não bater por construção. Se o
  negócio quiser o dinheiro do fiado na gaveta, é decisão que exige ADR.
- **O PDV ainda não pergunta o número de parcelas.** O servidor aceita
  (`crediario: { parcelas }` em `FinalizarVenda`) e a retaguarda parcela no
  lançamento manual, mas a tela do balcão sempre manda uma parcela — a caderneta
  clássica. Falta o passo no fechamento da venda, que é onde a pressa é maior e
  o desenho precisa de cuidado.
- **Pedido de compra não existe.** O que existe é a **nota de entrada**: o
  documento do que já chegou. Falta o passo anterior — pedir ao fornecedor e
  conferir o recebimento contra o pedido. Não bloqueia a operação (a loja de
  bairro compra por telefone e confere com o papel na mão), e entra junto com a
  importação do XML da nota, que é quando o rascunho de nota passa a valer a pena.
- **Cancelar nota não desfaz o custo médio.** O estorno é `AJUSTE_NEGATIVO`, que
  corrige quantidade e **não** valor — o correto para um ajuste. Mas o custo médio
  já foi contaminado pela entrada errada e continua contaminado depois do
  cancelamento. Corrigi-lo exigiria reprojetar o saldo a partir dos movimentos,
  que é operação de manutenção e ainda não existe. **Gatilho:** quando houver
  recálculo de projeção, ligar os dois.
- ~~Contagem de inventário em lote não existe~~ ✅ **Resolvido** (ADR-0038). Limites
  aceitos: produto no carrinho aparece como falta; venda de caixa sem sinal, entregue
  depois de confirmar, deixa o estoque a menos (a conferência avisa); etiqueta de balança
  não vale na contagem. **Gatilho:** se a loja pedir para contar pela câmera do celular,
  o que falta é HTTPS na rede local (ADR-0028).
- **Busca de produto da retaguarda faz varredura.** `ProdutoRepositorioPrisma.buscar`
  usa `contains` sobre `descricao_busca`: o índice B-tree só atende prefixo, e quem
  procura "coca" dentro de "REFRIGERANTE COCA COLA" precisa de contenção. Foi
  decisão consciente — **não** é o caminho quente (a bipada do balcão é `porCodigo`,
  por igualdade), o resultado é limitado a dezenas de linhas, e a alternativa (índice
  GIN com `pg_trgm`) acrescentaria uma extensão do PostgreSQL à responsabilidade do
  instalador. **Gatilho de revisão:** acima de ~50 mil produtos, ou busca passando de
  300 ms, medir e reconsiderar.

## 3. Armadilhas já pagas — não caia de novo

Cada item abaixo custou tempo real. Estão aqui para não custar duas vezes.

| Armadilha | Como se manifesta | Regra |
|---|---|---|
| **Cobertura que não vê o arquivo** | Relatório verde, arquivo nunca medido | Todo `vitest.config.ts` precisa de `include: ["src/**/*.{ts,tsx}"]`. Ocorreu **três vezes** |
| **Helper de teste barrando o merge** | Cobertura reprova em `src/testes/**` | Excluir `src/testes/**` do `coverage` — helper com `VAR ?? padrão` tem ramo que só executa em outra máquina |
| **Turborepo apaga variável de ambiente** | Prisma falha com `self-signed certificate` | Modo estrito: variável não declarada não chega à tarefa. Suíte nova com banco próprio **declara a variável dela** em `turbo.json` |
| **`verify` divergir do CI** | Passa local, quebra no CI | `verify` roda exatamente o que o CI roda. Se o CI usa `test:cov`, `verify` também |
| **Dinheiro virando `double`** | Centavo somindo no fechamento | Dinheiro trafega como **texto** de inteiro (ADR-0019). `JSON.parse` transforma número em `double` |
| **CI rodando duas vezes** | 4 checks por push | Gatilho é `push:` puro. `push` + `pull_request` na mesma branch duplica |
| **Tamanho do artefato como prova de conteúdo** | Portão verde com peça faltando | `instalador.yml` conferia "o `.exe` tem 100 MB". Passa com o Postgres dentro e o `psql.exe` fora, e a compressão sólida move o limiar a cada dependência nova. **Confira os arquivos que importam, um a um** |
| **`pnpm deploy` não leva binário baixado** | `engine not found` na máquina do cliente | `deploy` remonta a árvore do armazém de pacotes; o que o `postinstall` baixou depois **não está lá**. Binário nativo de que a instalação depende é copiado explicitamente no workflow |
| **`npx` numa instalação embarcada** | Falha na loja sem internet | A instalação embarca só o `node.exe`. Nada de `npm`, `npx` ou download em tempo de instalação: o que for preciso viaja dentro do instalador |
| **Reinstalar regenerando segredo** | Vendas intactas e inalcançáveis | Instalador que gera senha nova por cima de banco existente destrói o **acesso** sem destruir o dado — nem o backup resolve. Segredo de instalação anterior é sempre preservado (`lerSegredosDoEnv`) |
| **Reinstalar por cima de serviço no ar** | Enxurrada de "erro ao abrir o arquivo pra gravação", uma por DLL | O serviço do banco segura os próprios binários. Quem clica em "Ignorar" fica com **binários de duas versões misturados**, e o estrago aparece longe da causa. O NSIS para os dois serviços **antes** do `File /r` |
| **API pronta sem tela que a chame** | Função "completa" que o usuário não alcança | `POST /api/caixa/abrir` existia desde sempre, testada, sem **nenhuma** tela chamando: o operador entrava, bipava e levava "abra o caixa antes de iniciar uma venda", sem lugar onde abrir. Achado na primeira instalação real. Ao dar um módulo por pronto, confira que cada rota tem quem a chame |
| **200 no HTML não prova que a tela abre** | Página em branco, documento respondendo 200 | A retaguarda pedia `/assets/…` absoluto e recebia o 404 do PDV. Conferir o status do documento não pega: é preciso buscar **o que o HTML referencia**. O `base` do Vite é `/retaguarda/`, e o workflow reprova se o `index.html` apontar para a raiz |
| **`nssm install` com caminho que tem espaço** | Serviço em laço de reinício, depois `Paused`; "o sistema não respondeu" | `nssm install <svc> <exe> <args>` junta os argumentos **sem re-aspar**: o Node recebia `C:\Program` e morria. O script vai em `AppParameters` com aspas literais (`$\"`) |
| **Carga sem `package.json`** | Node sobe por detecção de sintaxe e procura configuração até `C:\` | `"type": "module"` precisa estar ao lado do `index.js`. O `package.json` do `pnpm deploy` viaja junto, e a conferência do workflow o exige |
| **`initdb` em `Program Files`** | `alterando permissões no diretório existente … falha` | O `initdb` cria um **token restrito** sem o grupo Administradores e se re-executa; `Program Files` só dá escrita a esse grupo. Dado de serviço vai em `C:\ProgramData` |
| **`.nsi` sem BOM** | `Anote o cÃ³digo 1` na tela do lojista | O `makensis` lê como ACP quando não há BOM UTF-8. O log do build diz qual usou: `(ACP)` contra `(UTF8)` |
| **`.env` que ninguém lê** | Serviço morre na partida; verificação diz "não respondeu" | O Node **não** lê `.env` sozinho — exige `--env-file`, e o serviço sobe com `node index.js` e mais nada. `index.ts` chama `carregarArquivoDeAmbiente` ao lado do executável. Só apareceu porque a carga foi **executada**, não lida |
| **Caminho longo do pnpm no Windows** | `File: failed opening file` no meio do NSIS | O armazém `.pnpm` põe o nome do pacote com hash no caminho e passa de 230 caracteres, contra o limite de 260. `NPM_CONFIG_NODE_LINKER=hoisted` no `deploy`, e o workflow reprova qualquer caminho relativo acima de 180 |
| **Comparação de 32 bits no NSIS** | Recusa a máquina mais folgada | `${DriveSpace}` em kilobytes estoura em disco de 4 TB e vira negativo. Medir em megabytes |
| **Banco em `Program Files`** | `initdb` falha em "alterando permissões no diretório existente" | Ao ver privilégio de administrador, o `initdb` cria um **token restrito** sem o grupo Administradores — justamente o único com escrita ali. Dado de serviço vai em `C:\ProgramData`, e a pasta do cluster é criada **pelo `initdb`**, nunca antes |
| **`.nsi` UTF-8 sem BOM** | `código` vira `cÃ³digo` na tela do lojista | `Unicode true` diz respeito ao instalador gerado, não à leitura do script: sem BOM o `makensis` lê como ACP (o log do build diz `(ACP)`) |
| **Aviso de commit "Unverified"** | Hook aponta `8ba140f` | Falso positivo: é o merge commit do próprio GitHub. **Não reescrever** — está em `main` e exigiria force-push |
| **Dublê guarda referência, não cópia** | Teste de unicidade passa quando deveria falhar | O repositório em memória devolve a **mesma instância** que o caso de uso acabou de alterar. Verificação de duplicidade tem de vir **antes** da mutação — o que também é o certo contra o banco de verdade |
| **`unbound-method` em fábrica de objeto de valor** | Lint reprova `interpretarOpcional(x, Telefone.criar, erros)` | Passar método estático solto desassocia o `this`. Embrulhe: `(valor) => Telefone.criar(valor)` |
| **`/* v8 ignore next */` cobre uma linha só** | Guarda inalcançável de 3 linhas reprova a cobertura | Use `/* v8 ignore next 3 */` quando o `if` inalcançável tem corpo |
| **`.env` sumido em ambiente novo** | `P1012: Environment variable not found: DATABASE_URL` | O `.env` é ignorado pelo git e não sobrevive a um contêiner novo. Recrie: `cp packages/database/.env.example packages/database/.env` |
| **`prisma migrate dev` trava sem saída** | Comando fica parado; matá-lo deixa `P1002: timed out acquiring advisory lock` | `migrate dev` é **interativo** (pede nome da migração). Em sessão automatizada use `pnpm db:deploy`. Se já travou, mate o processo e derrube a conexão presa: `pg_terminate_backend` no banco |
| **`as CodigoUnidade` num dado de disco** | `Cannot read properties of undefined (reading 'fracionavel')` no meio da bipada | O domínio procura a unidade numa tabela. Afirmar o tipo sem checar troca recusa clara por tela branca — use `ehCodigoUnidade` antes |
| **Mock de teste desatualizado passa despercebido** | Teste verde com `An error occurred in the <p> component` no log | Ao mudar o que uma função devolve, o dublê que ainda devolve o formato antigo **não** quebra o teste — só faz o React estourar em segundo plano. Ler o log do `test:cov`, não só o placar |
| **`BigInt(texto)` de arquivo externo** | Exceção não tratada em vez de recusa | `BigInt("abc")` **lança**. Todo centavo lido de disco ou rede passa por `/^\d+$/` antes |
| **Variável de cancelamento em laço com `await`** | Lint acusa "value is always falsy" na segunda verificação | O compilador analisa a função de parada antes de ela existir. Leia por função (`const foiCancelado = () => cancelado`) |
| **Só o teste do pacote conta para a cobertura dele** | Consulta exercitada pelo servidor reprova em `packages/database` | Cobertura é medida por pacote. Código novo em `packages/` precisa de teste **naquele** pacote |
| **Docker morre no reinício do contêiner** | `P1001: Can't reach database server` e testes pulados em silêncio | `nohup dockerd > /tmp/dockerd.log 2>&1 &` e `docker compose up -d`. Suíte que não alcança o banco é **pulada**, não reprovada — verde enganoso |
| **Teste de desempenho com número cravado** | Verde local, vermelho no CI, sem nada ter mudado | Limite absoluto (`toBeLessThan(1000)`) mede a **máquina**, não o código: o runner roda dez pacotes em duas vCPUs e entregou 1.072 ms num trecho que leva ~200 ms ocioso. Guarde **ordem de grandeza** com teto folgado, e prove o que importa comparando duas medidas da mesma execução |
| **Ordenação sem desempate** | Consulta devolve uma ordem local e outra no CI, sem nada ter mudado | `ORDER BY` só por instante deixa a sequência a cargo do plano de execução quando há empate — e empate é normal: uma nota de entrada grava todos os itens no mesmo `ocorrido_em`. Desempate com o id, que é UUIDv7 e portanto monotônico (ADR-0008) |
| **Formulário grande digitado tecla a tecla estoura o CI** | Verde local, `Test timed out in 5000ms` no runner — e o estouro **contamina os casos seguintes**, que falham com valor de outro teste | `userEvent.type` re-renderiza o formulário a cada caractere. Em tela com mais de dez campos, preencha com `fireEvent.change` e guarde o teclado para o campo que o caso investiga (máscara, atalho). O sintoma enganoso é o teste **vizinho** falhando |
| **Componente de design system criado duas vezes** | Conflito `add/add` no merge, com duas APIs para a mesma coisa | Em 01/08/2026 duas sessões criaram `CampoSelecao` — uma com `value`/`onChange`, outra com `valor`/`aoMudar`. Antes de criar componente em `packages/ui`, rode `git log origin/main --oneline -20` e `ls packages/ui/src/componentes`. Quem chega depois **adota o que está em `main`** e estende, em vez de defender o seu |
| **`corpos[0]` capturando a chamada errada** | Teste "não chamou nada" falha sem motivo aparente | `ProvedorSessao` consulta `/api/acesso/eu` ao montar. Filtre o dublê de `fetch` pela rota que interessa |
| **"Hoje" em UTC** | Depois das 21h a tela de Caixas abria em **amanhã**, vazia, na hora do fechamento | `toISOString().slice(0, 10)` é o dia de Greenwich. No servidor, `http/periodo.ts`; na tela, `diaLocal()`. Teste que não falseia a hora para as 22h30 nunca vê isto |
| **200 com o conteúdo errado** | Retaguarda em branco com toda verificação verde | O servidor devolvia `index.html` no lugar do script que faltava. Tela construída se confere **abrindo num navegador**, não por código de resposta |
| **403 confundido com 401** | Cliente tenta renovar token e joga o operador no login | Sem token é **401**; sem alçada é **403**. Trocar faz o operador achar que a sessão caiu |
| **Dublê em memória escondendo o efeito no disco** | Restauração pela API falhando com `could not open input file` | A cópia "de antes de restaurar", feita na mesma hora, disparava a retenção, que apagava a cópia que ia ser restaurada. Os 70 testes com dublê passavam: a ferramenta falsa não confere se o arquivo existe. Só o teste ponta a ponta com `pg_dump` de verdade pegou. **Fluxo que mexe em arquivo tem ao menos um teste com o disco e a ferramenta reais** |
| **`pg_dump` mais velho que o servidor** | `server version mismatch`, e nenhuma cópia sai | O `pg_dump` recusa servidor de versão mais nova. O instalador aponta `PASTA_BINARIOS_POSTGRES` para os que embarca; o CI instala o cliente 17 do repositório oficial |
| **Nome grande na rota vira 414, não 400** | Teste esperava a recusa do Zod e recebeu 414 | O Fastify corta parâmetro de rota acima de 100 caracteres antes da validação. Esquema com `max(120)` num parâmetro é ramo morto |
| **Tela inteira no jsdom estoura os 5 s do CI** | Verde aqui em 1,2 s, `Test timed out in 5000ms` no runner — duas execuções seguidas | Cada `getByRole` com nome custa de 50 a 130 ms num núcleo, e o runner é ~4 vezes mais lento com as suítes em paralelo. A retaguarda tem `testTimeout: 15_000` (guarda contra travamento, não meta); o teste que se aproximar dele fica mais leve: consulta dentro de `within(seção)`, `getByLabelText` para campo de formulário |
| **Log do CI soterrado** | A suíte que falhou não aparece no log | O MCP do GitHub devolve só as últimas 5.000 linhas, e o servidor imprimia cada consulta do Prisma no teste. Consulta registrada só com `NODE_ENV=development` |
| **`inject` dispara o `onReady`** | Relógio de fundo ligando no meio da suíte | Gancho de `onReady` roda em todo teste com `inject`. Relógio de fundo leva `unref()` e para no `onClose` |
| **Proteção que outra camada esconde** | Teste de isolamento verde mesmo sem a proteção | O teste "o token do treino não abre a loja" passava **com o emissor igual nos dois modos**: a rota consultada procurava o usuário, que não existe no outro banco. Rotas que só exigem token (`/api/caixa/aberto`) ficariam abertas ao PIN público do treino. **Prove cada trava com uma mutação**: tire-a e veja o teste cair |
| **Peças testadas sozinhas, com o par simulado** | "Pronta e testada", e a venda offline se perdia | Fila, sincronizador, rota e tela tinham cobertura alta, cada um contra um dublê que concordava com ele. O que atravessa processos só conta como pronto com teste que atravessa processos (`servidor-fora.spec.ts`, ADR-0030) |
| **Contingência atravessando o modo** | Venda de treino entregue ao banco da loja | No treino, a queda do servidor levava a venda para a fila do Agente — que a entrega ao servidor **de verdade**. Todo caminho que grava fora do servidor (fila, `localStorage`, gaveta) pergunta o modo antes (ADR-0026) |
| **Testar só no servidor prova só o servidor** | Instalação testada cinco vezes, e o 2º computador **não entrava**: "Sem conexão com o servidor" com o servidor de pé; depois, sessão derrubada a cada 15 min | `localhost` é contexto seguro; `http://NOME:3000` não é. Lá faltam `crypto.randomUUID`, service worker, e o cookie `Secure` é descartado. Código de navegador não usa essas APIs (o lint reprova), `Secure` segue o protocolo, e o E2E abre o sistema **pelo IP da máquina** (ADR-0028). Teste novo de tela ou instalação passa também pela segunda origem |
| **Prefixo novo de API fora das listas** | Resposta de API guardada no cache da PWA; HTML no lugar de JSON | `NUNCA_CACHEIA` (service worker) e `NAO_SAO_TELA` (servidor) só conheciam `/api/`. Prefixo novo de API — como `/treino/` — entra **nas duas** |

---

## 4. Decisões que não se reabrem sem ADR

Resumo; a fonte é `CLAUDE.md` §5 e `docs/adr/`.

- PostgreSQL 17 único, embarcado no instalador — **sem SQLite como sistema de registro**
  (ADR-0013). A contingência do PDV é **arquivo append-only, não SQLite** (ADR-0021).
- `@erp/cliente-api` é compartilhado entre retaguarda e PDV (ADR-0020).
- Fiscal via **provedor externo** atrás da porta `ProvedorFiscal`; o ERP nunca fala com
  SEFAZ nem conhece o fornecedor (ADR-0015).
- Módulo fiscal **opcional por empresa**, via Null Object. O domínio não tem
  `if (fiscalHabilitado)` (ADR-0016).
- Escopo é **varejo apenas**. Serviços, Ordem de Serviço e NFS-e estão **fora**
  (ADR-0014). Emite só NFC-e (65) e NF-e (55).
- Um papel por usuário (ADR-0018). PIN no PDV, senha forte na retaguarda (ADR-0011).
- **Sem a permissão base, limite não se discute**: o operador de caixa não sangra
  a gaveta nem com supervisor ao lado — ele **chama** o supervisor, que executa com
  a própria conta. A escalação por supervisor só vale para quem tem a permissão e
  estoura o teto de valor (`PoliticaAutorizacao`).
- **A contagem do fechamento é às cegas.** Nem a tela nem a API entregam o esperado
  em dinheiro antes de o operador contar — conferência com a resposta à vista não
  detecta falta nenhuma.
- Dinheiro em centavos `bigint` (ADR-0009). Quantidade em milésimos. Percentual em
  centésimos de por cento — 5% é `500`.
- **O segundo caixa abre a tela em `localhost`**, entregue pelo Agente dele, com uma chave
  só dele. O PIN não é guardado no caixa (ADR-0036).
- **A rede da loja é HTTP puro** (ADR-0028): nada de API de navegador que só existe
  em HTTPS ou `localhost`, e `Secure` no cookie só quando a requisição veio por HTTPS.
- **O treino mora noutro banco** (`erp_pdv_treino`), com as mesmas rotas sob
  `/treino`, token e cookie próprios, **sem fila e sem gaveta**. O banco confere o
  próprio nome antes de montar ou esvaziar (ADR-0026).

---

## 5. Ambiente de desenvolvimento

```bash
pnpm install
cp packages/database/.env.example packages/database/.env   # não vem do git
pnpm db:up          # PostgreSQL 17 na porta 55432 (três bancos)
pnpm db:deploy      # aplica migrações; `db:migrate` é interativo, ver §3
pnpm verify         # suíte completa
pnpm e2e            # o caixa no Chromium, contra o servidor e o banco de verdade

pnpm --filter @erp/server dev   # API   → 3000
pnpm --filter @erp/web dev      # web   → 5173
pnpm --filter @erp/pdv dev      # PDV   → 5174
```

**O teste no navegador** (`pnpm e2e`) constrói o servidor e a PWA do PDV, sobe o
servidor de verdade na porta 3999 e recria do zero os bancos `erp_teste_e2e` e
`erp_teste_e2e_treino` (`DATABASE_URL_E2E` troca o endereço). O Chromium vem do
Playwright: no contêiner de desenvolvimento ele já está em `/opt/pw-browsers`; noutra
máquina, `pnpm --filter @erp/e2e exec playwright install chromium`. Quando falha, o
rastro de cada tela fica em `apps/e2e/test-results/` (`npx playwright show-trace`).

**Se o Docker estiver morto** (acontece após reinício do contêiner):

```bash
nohup dockerd > /tmp/dockerd.log 2>&1 &
sleep 5 && docker compose up -d
```

**Se o `docker compose up` não conseguir baixar a imagem** (aconteceu em 31/07/2026:
o proxy de saída recusou `production.cloudfront.docker.com` com 403), há um PostgreSQL
instalado no próprio contêiner. Serve para rodar a suíte, com a ressalva de ser a
versão **16**, e não a 17 do ADR-0013 — divergência aceitável para desenvolvimento,
nunca para validar migração antes de release:

```bash
pg_ctlcluster 16 main start
su postgres -c "psql -c \"ALTER SYSTEM SET port = 55432;\""
pg_ctlcluster 16 main restart
su postgres -c "psql -p 55432 -c \"CREATE USER erp WITH PASSWORD 'erp_dev_only' SUPERUSER;\""
su postgres -c "psql -p 55432 -c 'CREATE DATABASE erp_pdv OWNER erp;' \
  -c 'CREATE DATABASE erp_teste OWNER erp;' -c 'CREATE DATABASE erp_teste_api OWNER erp;'"
DATABASE_URL="postgresql://erp:erp_dev_only@localhost:55432/erp_pdv" pnpm db:deploy
```

---

## 6. Ordem de leitura para entrar no projeto

1. `CLAUDE.md` — diretrizes permanentes. **Prevalece sobre qualquer outra coisa.**
2. Este arquivo — onde o trabalho parou.
3. `docs/ENTREGA-V1.md` — o que a V1 entrega, como foi testada e o que falta.
4. `docs/ARQUITETURA.md` — fonte da verdade técnica.
5. `docs/adr/README.md` — por que cada decisão foi tomada.
6. `docs/operacao/` — instalação, primeiros passos, manual do operador, backup e
   roteiro de usabilidade: o que a loja lê.

> **Manter este arquivo atualizado é parte da etapa 9 do fluxo** (`CLAUDE.md` §3:
> "Documentar a etapa"). Uma sessão que avança e não atualiza o `ESTADO.md` recria
> exatamente o problema que ele existe para evitar.

### Isto já aconteceu — atualize ao final de cada etapa, não só ao parar

Em 31/07 uma sessão escreveu aqui "trabalho em andamento na branch X, 1.296 testes" e
seguiu por mais oito commits sem voltar. No dia seguinte a branch não existia mais, eram
1.714 testes, e três itens listados como pendentes já estavam prontos — persistência, API
e telas dos cadastros. Quem lesse refaria trabalho concluído.

**Documento desatualizado engana com a autoridade de estar no lugar certo.** O `README.md`
sobreviveu porque foi atualizado a cada etapa; este arquivo não foi. A regra prática:
o commit que conclui uma etapa é o mesmo commit que atualiza o `ESTADO.md`.
