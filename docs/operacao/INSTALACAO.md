# Instalação

> Guia do técnico que instala o ERP + PDV numa loja. Escrito para quem está lá,
> sozinho, com o lojista esperando.

---

## O que o instalador faz

Um executável só. Ele:

1. confere **espaço em disco** antes de escrever qualquer coisa, e as **portas**
   logo depois de copiar;
2. copia o Node, o PostgreSQL, o servidor, o Agente do caixa e as telas;
3. **gera os segredos** — senha do banco, segredo de token e os dois do Agente —
   com gerador criptográfico, diferentes em cada instalação;
4. inicializa o banco numa **porta dedicada** (55433), isolado de qualquer
   PostgreSQL que já exista na máquina;
5. cria o banco da loja e o do treinamento (`erp_pdv_treino`) e aplica as
   migrações nos dois;
6. registra três serviços do Windows — banco, servidor e Agente do caixa — e os
   inicia;
7. **confere que o sistema respondeu** antes de dizer "concluído". Se só o Agente
   não responder, avisa: a loja vende enquanto o servidor estiver ligado.

O passo 7 é o que separa este instalador de um que entrega "concluído" com um
sistema que não sobe — o pior resultado possível, porque o lojista só descobre
no dia seguinte, com a loja cheia.

Os segredos vêm **antes** do banco de propósito: é a configuração que escolhe a
senha que o `initdb` vai usar. Na ordem inversa, o sistema subiria com uma senha
que o banco recém-criado não reconhece.

### Rodar o instalador duas vezes é seguro

Atualização de versão, técnico refazendo um passo, clique duplo sem querer: cada
passo destrutivo é condicionado à ausência do que ele criaria. O cluster não é
reinicializado, o banco não é recriado, e **os segredos da instalação anterior
são preservados**. Sem isso, a segunda execução deixaria as vendas no disco e a
chave para lê-las perdida — um estrago que nem o backup desfaz, porque o backup
guarda o dado, não a senha.

---

## Requisitos

| Item | Mínimo |
|---|---|
| Sistema | Windows 10 ou 11, 64 bits |
| Memória | 4 GB |
| Disco livre | 2 GB |
| Permissão | Administrador |

---

## ⚠️ O aviso do Windows

**O instalador não é assinado digitalmente.** Ao executá-lo, o Windows mostra
uma tela azul dizendo *"O Windows protegeu o computador"* com **"Editor
desconhecido"**.

Isso é esperado. Clique em **Mais informações** e depois em **Executar assim
mesmo**.

> **Por que não é assinado:** um certificado de código custa entre R$ 1.500 e
> R$ 5.000 por ano, e desde 2023 exige token físico ou HSM na nuvem — o que
> também complica assinar dentro da automação. A decisão foi não pagar esse
> custo antes de haver base instalada. Quando houver, é um passo a mais no
> workflow de release; nada no produto muda.

---

## Depois de instalar

### O que fica na máquina

```
C:\Program Files\ERP PDV\          ← o programa (só leitura em uso)
├── node\            Node.js embarcado
├── postgres\        PostgreSQL embarcado
├── servidor\        A aplicação e o .env gerado (só administradores leem)
├── instalador\      Configuração, migrações e verificação
├── agente\          Agente do caixa: impressão, gaveta e venda sem servidor
└── telas\           PDV e retaguarda

C:\ProgramData\ERP PDV\            ← o que o serviço escreve
├── dados\           ⚠️ O BANCO DA LOJA. Nunca apagar.
├── agente\          ⚠️ Vendas ainda não enviadas, catálogo e config.json
├── log\             servidor.log e agente.log, com rotação a cada 10 MB
└── backup\
```

**Por que o banco não fica junto do programa.** `Program Files` concede escrita
apenas a Administradores e ao SYSTEM. Isso parece bastar num instalador que roda
elevado — e não basta: ao perceber privilégio administrativo, o `initdb` cria um
**token restrito**, sem o grupo Administradores, e se re-executa com ele, para
que o cluster não pertença a um administrador. O processo que de fato cria o
banco perdeu exatamente o grupo que dava acesso à pasta.

`C:\ProgramData` existe para isto, e é a convenção do Windows: em `Program
Files` fica o que só é lido; o que muda mora fora. Vale também para `log\` e
`backup\`.

A pasta `instalador\` **fica na máquina** de propósito: é ela que aplica as
migrações na próxima atualização de versão. Ela carrega o CLI do Prisma e o
motor de schema porque a instalação embarca só o `node.exe` — não há `npm`, não
há `npx`, e a loja pode não ter internet no dia em que a atualização rodar.

### Os três serviços

| Serviço | Nome no Windows |
|---|---|
| Banco de dados | `ERPPDVBanco` |
| Servidor | `ERP PDV — Servidor` (`ERPPDVServidor`) |
| Agente do caixa | `ERP PDV — Agente do caixa` (`ERPPDVAgente`) |

O servidor **depende** do banco: o Windows sobe os dois na ordem certa depois
de um reinício, sem ninguém tocar em nada. O Agente **não** depende do servidor:
ele existe para continuar de pé quando o servidor para.

### Como acessar

| Onde | Endereço |
|---|---|
| Frente de caixa | `http://localhost:3000/` |
| Retaguarda | `http://localhost:3000/retaguarda/` |
| De outra estação | `http://NOME-DO-SERVIDOR:3000/` |

O instalador cria os atalhos na área de trabalho e no menu Iniciar.

### Primeiro acesso

Na primeira abertura, a retaguarda pede para **criar o administrador**. Não há
usuário padrão nem senha de fábrica — senha de fábrica que ninguém troca é a
porta aberta em toda a base instalada.

Depois disso: cadastre a **empresa** (é o cabeçalho de todo relatório) e os
usuários do balcão.

---

## Ligar um segundo caixa

O outro computador ganha o próprio programa. Ele continua vendendo **mesmo com o
computador do servidor desligado**, e entrega as vendas quando ele volta.

**Antes:** os dois na mesma rede, com o servidor ligado. Se aquele computador já vendia
pelo navegador, **feche o caixa aberto nele**: para o sistema, o caixa ligado é outro.

1. No servidor, abra a retaguarda e entre em **Computadores**.
2. Dê um nome ("Caixa 2") e clique em **Adicionar caixa**. Aparece um código, que vale
   10 minutos e serve uma vez.
3. No outro computador, abra no navegador o endereço que a tela mostra, como
   `http://balcao-pc:3000/caixa`. O instalador começa a baixar.
4. Se o Chrome avisar que o arquivo não é seguro, escolha **Manter**. Execute-o e
   responda **Sim** ao Windows. No aviso azul: **Mais informações → Executar assim mesmo**.
5. Digite o nome do servidor e o código.
6. Abra **Frente de caixa**, na área de trabalho. Ela abre `http://localhost:3000/`.

A retaguarda avisa quando ele liga. **Use sempre o atalho**: aberto pelo nome do servidor,
como antes, o caixa não vende com o servidor parado.

| O que ele faz | |
|---|---|
| Vende com o servidor desligado | ✅ Dinheiro, Pix e cartão, com os preços da última vez em que falou com ele. Fiado não |
| Reabre a tela com o servidor desligado | ✅ |
| **Entra com o PIN** com o servidor desligado | ❌ Não reinicie nem saia do caixa durante a queda |
| Impressora e gaveta | ✅ Escolhidas na tela **daquele** computador (abaixo) |

**Atualizar:** a tela se atualiza sozinha pelo servidor. Quando o programa do caixa muda,
baixe de novo em `/caixa` e rode por cima, com os campos **em branco**. A impressora e as
vendas guardadas ficam.

**Trocar de computador:** em **Computadores**, gere um código novo para o mesmo caixa. O
computador antigo para de entregar vendas; confira antes se ele não tem nenhuma aguardando.

**Vendeu ou perdeu o computador:** **Desligar**, na mesma tela. Só aquele caixa para.

**O servidor mudou de número (IP):** pelo nome, nada muda. Se foi ligado pelo número, rode
o instalador do caixa outra vez com o número novo e um código novo.

> ⚠️ O Wi-Fi dos clientes tem de ser **outro**. Na rede da loja os dados passam sem
> criptografia (ADR-0028).

Para **só consultar** a retaguarda de outro computador, não precisa instalar nada: abra
`http://NOME-DO-SERVIDOR:3000/retaguarda/`.

---

## Impressora do caixa

Faça **em cada caixa**, no computador em que a impressora está. Precisa entrar com quem é
supervisor, gerente ou administrador.

1. **Impressora com cabo USB:** ligue-a e instale no Windows o programa (driver) que veio
   com ela. **Com cabo de rede ou Wi-Fi:** anote o endereço (IP) que ela imprime no
   autoteste.
2. Na frente de caixa, clique em **Impressora**, no alto da tela **Abrir o caixa**. Com o
   caixa já aberto: menu **Caixa** → **8**.
3. Escolha como ela está ligada e a largura do papel.
4. Clique em **Imprimir teste** e olhe o papel:

   | No papel | O que fazer |
   |---|---|
   | A linha `=====` quebrou em duas | Troque a largura para 58 mm |
   | Letras com acento saíram trocadas | Marque **Imprimir sem acentos** |
   | Não saiu nada | Leia o aviso da tela; confira cabo, papel e tampa |

5. Clique em **Abrir a gaveta**. O cabo dela vai na impressora, e não no computador.
6. Clique em **Salvar**. Vale a partir do próximo comprovante.

A escolha continua valendo quando o instalador roda por cima. A troca e o teste da gaveta
ficam na **Auditoria**. No modo treinamento, nada disso aparece.

> A impressão direta foi provada com impressoras simuladas, e **ainda não com uma de
> verdade**. Faça o teste antes de contar com ela.

**Só para o suporte:** a escolha fica em `C:\ProgramData\ERP PDV\agente\impressora.json` e
vale mais do que a linha `impressora` do `config.json`. Quem já tinha apontado a impressora
à mão não precisa refazer nada.

---

## Conferir a venda sem servidor

Faça uma vez na implantação, com o dono olhando:

1. deixe o caixa aberto, com alguém dentro;
2. em **Serviços**, pare o **ERP PDV — Servidor** (e só ele);
3. passe um produto, receba e conclua. A tela mostra **Sem conexão com o servidor**;
4. inicie o servidor de novo. Em até meio minuto o aviso some;
5. a venda aparece na retaguarda, com a hora em que foi feita.

No computador do servidor, isto não cobre a máquina desligada. Quem cobre é o segundo
caixa: nele, faça o mesmo teste **desligando o computador do servidor**.

---

## Quando algo dá errado

### O instalador avisou que o Agente do caixa não respondeu

A loja pode vender: o que falta é a venda com o servidor parado, a impressão
direta e a gaveta. Em **Serviços**, inicie **ERP PDV — Agente do caixa**. Se ele
voltar a parar, o motivo está em `C:\ProgramData\ERP PDV\log\agente.log` — em
geral, `config.json` com erro de digitação ou a porta 9787 ocupada.

### O caixa mostra "venda sem conexão não entrou no sistema"

O servidor recusou uma venda feita sem ele. Ela **continua guardada** no
computador do caixa. A tela diz o motivo; resolva-o e toque em **Tentar de novo**.

### O instalador terminou com aviso de que o sistema não respondeu

O sistema está instalado; o que falhou foi a subida. Abra **Serviços** do
Windows (`services.msc`) e veja `ERP PDV — Servidor`:

| Estado | O que fazer |
|---|---|
| Parado | Clique com o botão direito → **Iniciar**. Se voltar a parar, veja o log |
| Em execução | O sistema deve estar no ar. Tente `http://localhost:3000/` |

O log fica em `C:\ProgramData\ERP PDV\log\servidor.log`. As últimas linhas
dizem o que houve.

### A estação não enxerga o servidor

Nesta ordem:

1. **Ping**: `ping NOME-DO-SERVIDOR` a partir da estação;
2. **Firewall**: o instalador libera a porta 3000 no perfil **privado**. Se a
   rede da loja estiver marcada como *pública* no Windows, a regra não vale.
   Mude a rede para privada em **Configurações → Rede**;
3. **Nome**: se o ping por nome falha e por IP funciona, use o IP no endereço.

### O instalador do caixa não aceitou

| Aviso | O que fazer |
|---|---|
| O servidor não respondeu | Os três passos acima. Se só o número funcionar, digite o número |
| O servidor não aceitou o código | Venceu ou já foi usado: gere outro em **Computadores** |
| Este é o computador do servidor | Rode no outro. O caixa do servidor já funciona |
| Este computador é um segundo caixa (no instalador principal) | Use o instalador do caixa, em `/caixa` |
| Instalado, mas a tela não respondeu | Outro programa usa a porta 3000: feche-o, e o caixa assume sozinho |

### Depois de restaurar uma cópia, um caixa parou de entregar

A cópia é de antes de ele ser ligado. Em **Computadores**, adicione-o de novo e rode o
instalador do caixa com o código. Antes de restaurar, confira em cada caixa que **nenhuma
venda está aguardando envio**: a que ficar para trás pertence ao caixa que a cópia não
conhece, e o servidor vai recusá-la.

### A porta 3000 já está em uso

Outro programa a ocupou. Descubra qual:

```
netstat -ano | findstr :3000
```

O último número é o PID; procure-o no Gerenciador de Tarefas. Feche o programa
ou reinstale escolhendo outra porta.

### O administrador esqueceu a senha

No **computador do servidor**, com o sistema instalado:

1. menu Iniciar → **ERP PDV** → **Redefinir senha do administrador**;
2. responda **Sim** quando o Windows pedir permissão;
3. a janela mostra quem administra: digite a matrícula e aperte Enter;
4. digite a senha nova duas vezes — aparecem só asteriscos;
5. digite um PIN novo para o caixa, ou só Enter para manter o atual.

A senha antiga para de valer na hora, o bloqueio por tentativas some, e a troca
fica na **Auditoria**. Quem não é administrador não passa por aqui: o
administrador define a senha dele em **Usuários**.

Não use uma conta de administrador do Windows no dia a dia do caixa: quem tem essa
permissão consegue trocar a senha do dono (ADR-0031).

### Preciso reinstalar

Execute o instalador **por cima**, sem desinstalar: ele reaproveita o banco e os segredos.

Desinstalar pelo Painel de Controle também não perde nada. **Nada em
`C:\ProgramData\ERP PDV` é apagado**: banco, senha dele, log e cópias ficam, e a
instalação seguinte abre tudo (ADR-0035).

#### "A senha que os abre não foi encontrada"

Acontece com quem **desinstalou uma versão até a `0.4.5`**, que levava a senha embora. O
banco daquela pasta não abre mais, mas as cópias de segurança abrem:

1. **Não apague nada.** Renomeie `C:\ProgramData\ERP PDV` para `ERP PDV antigo`.
2. Execute o instalador da **mesma versão** que estava em uso e crie um administrador
   provisório.
3. De `ERP PDV antigo\backup`, copie os **dois** arquivos da cópia mais nova (`.dump` e
   `.json`) para `ERP PDV\backup`.
4. Em **Cópias de segurança**, restaure essa cópia. Voltam as vendas, os usuários e as
   senhas de antes.

O que foi vendido depois da última cópia não volta: ela sai de hora em hora e no
fechamento do caixa. As vendas feitas sem o servidor ficam em `ERP PDV antigo\agente`:
chame o suporte antes de descartar a pasta.

**Ao atualizar, o instalador faz uma cópia de segurança antes** e a confere. Se ela não
sair, aparece "A atualização NÃO foi feita": a loja continua na versão em que estava, e o
motivo está em *Mostrar detalhes*. O mais comum é o disco cheio: ela pede 1 GB livre. Para
desfazer uma atualização, veja "Voltar para a versão anterior" em `BACKUP.md` (ADR-0034).

**Atualizando de uma versão até a `0.4.2`**, avise a equipe antes: quem ainda usa o
PIN ou a senha que o administrador criou terá de escolher outro na próxima entrada
(ADR-0032).

As pastas `backup`, `dados`, `agente` e `segredos` só abrem para administradores do Windows, porque
têm a loja inteira dentro (ADR-0033). A `log` abre para todos.

Para começar do zero — e **perder tudo** —, apague `C:\ProgramData\ERP PDV` à
mão antes de reinstalar.

### Treinamento

A entrada do caixa tem o botão **Treinar, sem valer de verdade**. Ele abre o
mesmo caixa sobre um **banco separado** (`erp_pdv_treino`), com uma loja de
demonstração pronta — produtos por unidade, por peso e com código de barras,
clientes com fiado — e três pessoas de treino:

| Matrícula | PIN | Quem é |
|---|---|---|
| 901 | 121212 | Operador |
| 902 | 232323 | Supervisor (libera desconto, cancela, devolve) |
| 903 | 343434 | Gerente |

Nada do que acontece no treino chega à loja: outro banco, outro login, e a
gaveta não abre. **Recomeçar o treino** (menu do caixa, opção 8) volta tudo ao
começo. O treino não entra nas cópias de segurança.

Se o banco do treino falhar, o caixa de verdade funciona normalmente e o botão
some da entrada; o log do servidor diz o motivo. Para **desligar** o treino,
apague a linha `DATABASE_URL_TREINAMENTO` do `servidor\.env` (com o Bloco de
Notas aberto como administrador) e reinicie o
serviço do servidor — mas a instalação e a atualização regravam esse arquivo, e
a linha volta.

### Cópias de segurança

O sistema copia e confere o banco sozinho, de hora em hora e a cada fechamento
de caixa, em `C:\ProgramData\ERP PDV\backup`. Na implantação, mostre ao dono a
tela **Cópias de segurança** e combine com ele a cópia semanal para um pendrive
guardado fora da loja: é a única proteção contra roubo e incêndio nesta versão.
Restaurar, pela tela ou sem ela: `docs/operacao/BACKUP.md`.

---

## O que ainda não existe

Registrado com honestidade, para o técnico não procurar o que não há:

- **Atualização automática.** Atualizar hoje é rodar o instalador da versão
  nova por cima (módulo 17).
- **Emissão fiscal.** O produto ainda não emite nota. Só o modo treinamento tem notas,
  simuladas e sem valor (ADR-0040). **Serve para demonstração, homologação e
  implantação — não para uma loja operar legalmente.** Depois de atualizar uma
  instalação antiga, as notas do treino aparecem ao **Recomeçar o treino**.
