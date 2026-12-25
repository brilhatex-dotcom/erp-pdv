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

## Usar um segundo computador (estação de caixa)

Hoje não há instalação separada para a estação: o instalador instala tudo, no
servidor. Os demais computadores só **abrem o sistema pelo navegador**.

Na estação:

1. confira que ela enxerga o servidor (`ping NOME-DO-SERVIDOR`);
2. abra `http://NOME-DO-SERVIDOR:3000/` no Chrome ou Edge;
3. entre com a matrícula e o PIN, como no servidor.

**Funciona online**, igual ao computador do servidor: venda, pagamento, fechamento
de caixa e a retaguarda (`/retaguarda/`). O comprovante sai pela impressão do
navegador.

**O que a estação não tem** (ADR-0028, `docs/adr/`):

| Falta | Por quê | Efeito |
|---|---|---|
| "Instalar como aplicativo" e tela guardada | O navegador só libera isso em HTTPS ou em `localhost`, e a loja fala HTTP | Com o servidor desligado e a página recarregada, a tela não abre |
| Fila de vendas offline, impressão direta e gaveta | Dependem do **Agente do caixa**, que hoje só é instalado no computador do servidor | Sem servidor, a venda para nesta estação; o comprovante sai pelo navegador |

O modo "somente estação", que levaria o Agente a este computador, está previsto e
não implementado (ADR-0023).

---

## Impressora do caixa

Sem ajuste nenhum, o comprovante sai pela impressão do navegador e a gaveta não
abre sozinha. Para imprimir direto, no computador do servidor:

1. abra o **Bloco de Notas como administrador**;
2. abra `C:\ProgramData\ERP PDV\agente\config.json`;
3. troque a linha da impressora. Para impressora com cabo de rede:

   ```json
   "impressora": { "tipo": "REDE", "host": "192.168.0.50", "porta": 9100 },
   ```

   Para impressora compartilhada no Windows, com a barra dobrada:

   ```json
   "impressora": { "tipo": "ARQUIVO", "caminho": "\\\\localhost\\TERMICA" },
   ```

4. papel de 58 mm: troque `"colunas": 48` por `"colunas": 32`;
5. salve e reinicie o serviço **ERP PDV — Agente do caixa**.

> A impressão direta foi provada com impressora virtual, e **ainda não com uma de
> verdade**. Faça um teste antes de contar com ela.

Não mexa nas outras linhas. A impressora continua configurada quando o instalador
roda por cima.

---

## Conferir a venda sem servidor

Faça uma vez na implantação, com o dono olhando:

1. deixe o caixa aberto, com alguém dentro;
2. em **Serviços**, pare o **ERP PDV — Servidor** (e só ele);
3. passe um produto, receba e conclua. A tela mostra **Sem conexão com o servidor**;
4. inicie o servidor de novo. Em até meio minuto o aviso some;
5. a venda aparece na retaguarda, com a hora em que foi feita.

O que isto **não** cobre: o computador desligado. Servidor e caixa estão na mesma
máquina.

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
- **Instalação da estação em modo separado.** O instalador ainda instala tudo;
  o modo "somente estação" está previsto e não implementado.
- **Tela para apontar a impressora.** Hoje é no `config.json` (acima).
- **Emissão fiscal.** O produto usa provedor simulado (ADR-0022). **Serve para
  demonstração, homologação e implantação — não para uma loja operar
  legalmente.**
