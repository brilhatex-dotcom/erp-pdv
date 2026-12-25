; Instalador do ERP + PDV para Windows.
;
; O que ele faz, em ordem:
;   1. confere espaço em disco antes de escrever qualquer coisa;
;   2. copia o Node, o PostgreSQL, o servidor e as telas;
;   3. **gera os segredos e o arquivo de configuração** — antes do banco,
;      porque é a configuração que escolhe a senha que o `initdb` vai usar;
;   4. inicializa o cluster do Postgres numa porta dedicada;
;   5. cria o banco e aplica as migrações;
;   6. registra três serviços do Windows — banco, servidor e Agente do caixa —
;      e os inicia;
;   7. **verifica** que o sistema respondeu antes de dizer "concluído".
;
; O passo 7 é o que separa este instalador de um que entrega "concluído" com um
; sistema que não sobe — o pior resultado possível, porque o lojista só
; descobre no dia seguinte, com a loja cheia.
;
; ### Rodar duas vezes não pode destruir nada
;
; Reinstalar por cima de uma loja em operação é caso real: atualização de
; versão, técnico refazendo um passo, instalador executado em duplicidade. Cada
; passo destrutivo aqui é condicionado à ausência do que ele criaria — o
; cluster não é reinicializado, o banco não é recriado, e os segredos do `.env`
; anterior são preservados pelo `preparar`. Sem isso, a segunda execução
; deixaria as vendas no disco e a chave para lê-las perdida.
;
; ⚠️ NÃO ASSINADO. Sem certificado de código, o Windows mostra "Editor
; desconhecido" no SmartScreen e o usuário precisa clicar em "Mais informações
; → Executar assim mesmo". É decisão registrada (custo recorrente de R$ 1.500 a
; 5.000/ano), e o único passo que falta para assinar é `signtool` no workflow —
; nada aqui muda.

Unicode true
ManifestDPIAware true

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!ifndef VERSAO
  !define VERSAO "0.0.0"
!endif

Name "ERP PDV"
OutFile "..\..\..\dist-instalador\erp-pdv-${VERSAO}-instalador.exe"
InstallDir "$PROGRAMFILES64\ERP PDV"
RequestExecutionLevel admin
SetCompressor /SOLID lzma

; Espaço mínimo, em **megabytes**. O Postgres embarcado ocupa ~200 MB e o banco
; cresce com as vendas; instalar num disco cheio produz uma loja que para de
; vender no meio do expediente.
;
; Megabytes e não kilobytes: a comparação do NSIS é inteiro de 32 bits com
; sinal, e um disco de 4 TB tem mais kilobytes do que cabe ali. O valor viraria
; negativo e o instalador recusaria justamente a máquina mais folgada.
!define ESPACO_MINIMO_MB 2048

!define PORTA_SERVIDOR "3000"
!define PORTA_POSTGRES "55433"

; ── Onde ficam os dados ───────────────────────────────────────────────────
;
; **Fora de `Program Files`, e isto não é preferência.** Ao perceber privilégio
; administrativo, o `initdb` cria um token restrito — sem o grupo
; Administradores — e se re-executa com ele, para que o cluster não pertença a
; um administrador. `Program Files` concede escrita só a Administradores e ao
; SYSTEM, exatamente o que o token acabou de perder: o `initdb` falha ao ajustar
; as permissões da própria pasta de dados.
;
; `SetShellVarContext all` faz `$APPDATA` apontar para `C:\ProgramData`, que é o
; lugar do Windows para dado que um serviço escreve. Resolve junto o `log\` e o
; `backup\`, que têm o mesmo impedimento. Ver `caminhos.ts`.
Var Dados
; "sim" quando há um banco com vendas que ainda não foi copiado nesta instalação.
Var FaltaCopiar

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

; No computador de um segundo caixa, isto criaria outra loja, vazia, e tomaria a fila
; de vendas que é da loja de verdade (ADR-0036).
Function .onInit
  ReadRegStr $0 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\ERPPDVCaixa" "UninstallString"
  ${If} $0 != ""
    MessageBox MB_ICONSTOP "Este computador é um segundo caixa, ligado ao servidor da loja.$\n$\nPara atualizá-lo, use o instalador do caixa: na retaguarda, abra Computadores.$\n$\nPara ele virar o servidor, entregue as vendas pendentes e desinstale antes o ERP PDV — Caixa." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
FunctionEnd

; Fecha a pasta, e o que há dentro, a quem não é o serviço nem administrador:
; `ProgramData`, por padrão, deixa qualquer conta do Windows ler.
;
; Os números são os do Windows para SYSTEM e Administradores: os nomes mudam com
; o idioma da máquina. `(OI)(CI)` faz valer também para o arquivo que ainda vai
; nascer ali, como a cópia da próxima hora.
!macro SoAdministradores PASTA
  nsExec::ExecToLog 'icacls "${PASTA}" /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F /grant:r *S-1-5-32-544:(OI)(CI)F'
  Pop $0
!macroend

Section "Sistema" SEC_SISTEMA
  SectionIn RO

  SetShellVarContext all
  StrCpy $Dados "$APPDATA\ERP PDV"

  ; ── Verificação antes de escrever qualquer coisa ────────────────────────
  ;
  ; Aqui, e não em `.onInit`: naquele momento `$INSTDIR` ainda é o padrão, e o
  ; técnico que escolhe outro disco justamente porque o C: está cheio seria
  ; barrado antes de conseguir escolher.
  ;
  ; Falhar aqui custa um clique. Falhar no meio da cópia deixa a máquina com
  ; metade de um sistema instalado, e o técnico sem saber o que remover.
  ${GetRoot} "$INSTDIR" $0
  ${DriveSpace} "$0" "/D=F /S=M" $1

  ${If} $1 < ${ESPACO_MINIMO_MB}
    MessageBox MB_ICONSTOP "Espaço insuficiente no disco $0.$\n$\nSão necessários 2 GB livres.$\n$\nLibere espaço ou instale em outro disco."
    Abort
  ${EndIf}

  ; ── Cópia de segurança antes de atualizar ───────────────────────────────
  ;
  ; A migração é o único momento em que o instalador mexe nos dados da loja. A
  ; cópia vem **antes de trocar qualquer arquivo**: se ela falhar, a loja continua
  ; na versão em que estava, com tudo no lugar (ADR-0034).
  ;
  ; Por isso o programa novo roda de uma pasta temporária, com só o que a cópia
  ; usa; o motor do Prisma fica de fora. O NSIS guarda uma vez só o arquivo
  ; repetido, e o instalador não cresce.
  ;
  ; Com o banco e sem o `.env`, o sistema foi desinstalado: não há programa no ar a
  ; preservar, nem ferramenta para copiar. A cópia sai adiante, antes da migração.
  StrCpy $FaltaCopiar "nao"
  ${If} ${FileExists} "$Dados\dados\PG_VERSION"
    StrCpy $FaltaCopiar "sim"
  ${EndIf}

  ${If} ${FileExists} "$Dados\dados\PG_VERSION"
  ${AndIf} ${FileExists} "$INSTDIR\servidor\.env"
    DetailPrint "Fazendo uma cópia de segurança antes de atualizar. Pode levar alguns minutos..."
    InitPluginsDir
    SetOutPath "$PLUGINSDIR\antes\node"
    File "..\..\..\dist-instalador\conteudo\node\node.exe"
    SetOutPath "$PLUGINSDIR\antes"
    File "..\..\..\dist-instalador\conteudo\servidor\package.json"
    File "..\..\..\dist-instalador\conteudo\servidor\copiar-antes-de-atualizar.js"
    SetOutPath "$PLUGINSDIR\antes\atualizacao"
    File /r "..\..\..\dist-instalador\conteudo\servidor\atualizacao\*.*"
    SetOutPath "$PLUGINSDIR\antes\prisma\migrations"
    File /r "..\..\..\dist-instalador\conteudo\servidor\prisma\migrations\*.*"
    SetOutPath "$PLUGINSDIR\antes\node_modules\zod"
    File /r "..\..\..\dist-instalador\conteudo\servidor\node_modules\zod\*.*"
    SetOutPath "$PLUGINSDIR\antes\node_modules\@erp"
    File /r /x "gerado" "..\..\..\dist-instalador\conteudo\servidor\node_modules\@erp\*.*"
    ; Senão a pasta temporária fica presa, e o Windows não a apaga no fim.
    SetOutPath "$TEMP"

    ; Só o servidor para: uma venda depois da cópia não estaria nela. O caixa
    ; continua vendendo pela fila do Agente, que entrega quando ele voltar.
    nsExec::ExecToLog 'net stop ERPPDVServidor'
    Pop $0
    ; O banco pode estar parado por uma instalação interrompida.
    nsExec::ExecToLog 'net start ERPPDVBanco'
    Pop $0

    nsExec::ExecToLog '"$PLUGINSDIR\antes\node\node.exe" "$PLUGINSDIR\antes\copiar-antes-de-atualizar.js" "$INSTDIR" "$Dados\backup"'
    Pop $0
    ${If} $0 != 0
      nsExec::ExecToLog 'net start ERPPDVServidor'
      Pop $0
      MessageBox MB_ICONSTOP "A atualização NÃO foi feita: a cópia de segurança de antes não saiu.$\n$\nNada foi alterado, e a loja continua na versão em que estava.$\n$\nO motivo está em $\"Mostrar detalhes$\". Fotografe a tela e envie ao suporte." /SD IDOK
      Abort
    ${EndIf}
    StrCpy $FaltaCopiar "nao"
  ${EndIf}

  ; ── Parar os serviços antes de copiar ───────────────────────────────────
  ;
  ; Numa reinstalação, o serviço do banco continua no ar segurando os próprios
  ; binários: `libssl-3-x64.dll`, `libpgtypes.dll` e companhia. O Windows não
  ; deixa sobrescrever arquivo aberto, e o `File /r` desanda numa enxurrada de
  ; "erro ao abrir o arquivo pra gravação", uma caixa por DLL.
  ;
  ; O pior não é o incômodo: quem clica em "Ignorar" — a saída óbvia — termina a
  ; instalação com **binários de duas versões misturados**, e o estrago aparece
  ; depois, numa troca de versão do PostgreSQL, longe da causa.
  ;
  ; Falha aqui é esperada e ignorada: numa instalação nova não há serviço nenhum
  ; para parar.
  DetailPrint "Parando os serviços, se já estiverem instalados..."
  nsExec::ExecToLog 'net stop ERPPDVAgente'
  Pop $0
  nsExec::ExecToLog 'net stop ERPPDVServidor'
  Pop $0
  nsExec::ExecToLog 'net stop ERPPDVBanco'
  Pop $0

  ; O `net stop` volta quando o gerenciador de serviços dá o processo por
  ; encerrado; o Windows ainda leva um instante para soltar os arquivos.
  Sleep 2000

  SetOutPath "$INSTDIR"

  DetailPrint "Copiando arquivos..."
  File /r "..\..\..\dist-instalador\conteudo\*.*"

  ; ── Configuração ────────────────────────────────────────────────────────
  ;
  ; **Antes do banco.** Os segredos são gerados aqui, por instalação, e a senha
  ; do banco fica em `senha-inicial.txt` para o `initdb` ler logo abaixo.
  ; Inverter esta ordem — gerar a senha depois de criar o cluster — produziria
  ; um `.env` que não abre o banco recém-criado. Ver `configuracao.ts`.
  CreateDirectory "$Dados"

  ; Os segredos ficam também junto do banco: desinstalar leva o `.env`, e sem a
  ; senha as vendas ficariam no disco sem ninguém conseguir abri-las (ADR-0035).
  ; Fechada **antes** de o arquivo nascer nela.
  CreateDirectory "$Dados\segredos"
  !insertmacro SoAdministradores "$Dados\segredos"

  DetailPrint "Configurando..."
  nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\instalador\index.js" preparar --raiz "$INSTDIR" --dados "$Dados" --porta ${PORTA_SERVIDOR} --porta-postgres ${PORTA_POSTGRES}'
  Pop $0
  ${If} $0 == 3
    MessageBox MB_ICONSTOP "Os dados da loja estão neste computador, mas a senha que os abre não foi encontrada.$\n$\nNada foi apagado nem alterado. NÃO apague esta pasta:$\n$Dados$\n$\nChame o suporte." /SD IDOK
    Abort
  ${EndIf}
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "Falha ao configurar o sistema.$\n$\nAnote o código $0 e envie ao suporte."
    Abort
  ${EndIf}

  ; O `.env` tem a senha do banco e o segredo que assina as sessões. Em
  ; `Program Files`, por padrão, qualquer conta do Windows o lê — e com ele
  ; trocaria a senha do dono sem passar por administrador nenhum (ADR-0031).
  ; Só o serviço e os administradores ficam com acesso.
  nsExec::ExecToLog 'icacls "$INSTDIR\servidor\.env" /inheritance:r /grant:r *S-1-5-18:F /grant:r *S-1-5-32-544:F'
  Pop $0

  ; Cada cópia de segurança é a loja inteira, com os clientes dentro (ADR-0033).
  !insertmacro SoAdministradores "$Dados\backup"

  ; ── Portas ──────────────────────────────────────────────────────────────
  ;
  ; Antes de registrar serviço nenhum. Porta ocupada descoberta no fim apareceria
  ; como "o sistema não respondeu", e o técnico — que já instalou tudo — não teria
  ; como ligar o sintoma à causa. Ver `verificacao.ts`.
  ;
  ; Numa reinstalação as portas estão ocupadas pelos **nossos próprios**
  ; serviços; por isso a conferência só vale quando o banco ainda não existe.
  ${IfNot} ${FileExists} "$Dados\dados\PG_VERSION"
    DetailPrint "Conferindo as portas..."
    nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\instalador\index.js" conferir --porta ${PORTA_SERVIDOR} --porta-postgres ${PORTA_POSTGRES}'
    Pop $0
    ${If} $0 != 0
      MessageBox MB_ICONSTOP "Uma das portas necessárias já está em uso.$\n$\nFeche o programa que a ocupa e instale novamente.$\n$\nPortas: ${PORTA_SERVIDOR} (sistema) e ${PORTA_POSTGRES} (banco)."
      Abort
    ${EndIf}
  ${EndIf}

  ; ── PostgreSQL ──────────────────────────────────────────────────────────
  ;
  ; `PG_VERSION` só existe num cluster já inicializado. Rodar `initdb` sobre ele
  ; falharia — e, se não falhasse, apagaria as vendas da loja.
  ${IfNot} ${FileExists} "$Dados\dados\PG_VERSION"
    DetailPrint "Preparando o banco de dados..."

    ; A pasta do cluster **não** é criada aqui: quem a cria tem de ser o próprio
    ; `initdb`, para que o token restrito dele seja o dono. Criá-la antes, com o
    ; instalador elevado, produz o "alterando permissões no diretório existente"
    ; seguido de falha — foi assim que este defeito apareceu.

    ; `initdb` com ICU pt-BR: a mesma collation do desenvolvimento e do CI. Sem
    ; isto, ordenação e índice se comportam diferente na loja — e o defeito
    ; aparece como lista fora de ordem que ninguém consegue reproduzir.
    ;
    ; A senha vai por arquivo, nunca por argumento: argumento de processo é
    ; legível por qualquer usuário da máquina.
    nsExec::ExecToLog '"$INSTDIR\postgres\bin\initdb.exe" -D "$Dados\dados" -U erp --auth=scram-sha-256 --pwfile="$Dados\senha-inicial.txt" --locale-provider=icu --icu-locale=pt-BR --encoding=UTF8'
    Pop $0
    ${If} $0 != 0
      Delete "$Dados\senha-inicial.txt"
      MessageBox MB_ICONSTOP "Falha ao preparar o banco de dados.$\n$\nAnote o código $0 e envie ao suporte."
      Abort
    ${EndIf}

    ; Escuta só em localhost, na porta dedicada. O servidor da loja é o único
    ; que fala com o banco; as estações falam com o servidor, nunca com o banco.
    FileOpen $9 "$Dados\dados\postgresql.auto.conf" a
    FileSeek $9 0 END
    FileWrite $9 "$\r$\nport = ${PORTA_POSTGRES}$\r$\n"
    FileWrite $9 "listen_addresses = 'localhost'$\r$\n"
    ; Integridade contra queda de energia — a preocupação é real neste público.
    FileWrite $9 "synchronous_commit = on$\r$\n"
    FileWrite $9 "full_page_writes = on$\r$\n"
    FileWrite $9 "wal_level = replica$\r$\n"
    ; Perfil conservador, dimensionado para máquina de 4 GB.
    FileWrite $9 "shared_buffers = 256MB$\r$\n"
    FileWrite $9 "work_mem = 8MB$\r$\n"
    FileWrite $9 "max_connections = 20$\r$\n"
    FileClose $9
  ${EndIf}

  ; Fora do `${If}`: se o `initdb` foi pulado, o arquivo ainda assim foi escrito
  ; pelo `preparar` — e um arquivo com a senha do banco não pode ficar no disco.
  Delete "$Dados\senha-inicial.txt"

  ; Os arquivos do banco contam o mesmo que as cópias: fechar só as cópias seria
  ; enfeite. **Depois** do `initdb`, que roda sem o poder de administrador e não
  ; conseguiria escrever na pasta já fechada; e com o serviço parado.
  !insertmacro SoAdministradores "$Dados\dados"

  DetailPrint "Registrando o banco como serviço..."
  ; Numa reinstalação o serviço já existe e o `register` falha; o que importa é
  ; que ele esteja no ar para os passos seguintes.
  nsExec::ExecToLog '"$INSTDIR\postgres\bin\pg_ctl.exe" register -N "ERPPDVBanco" -D "$Dados\dados" -S auto'
  Pop $0
  nsExec::ExecToLog 'net start ERPPDVBanco'
  Pop $0

  ; ── Banco e migrações ───────────────────────────────────────────────────
  ;
  ; `initdb` cria o cluster e o papel, não o banco. Ver `banco.ts`.
  DetailPrint "Criando o banco..."
  nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\instalador\index.js" criar-banco --raiz "$INSTDIR" --porta-postgres ${PORTA_POSTGRES}'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "Falha ao criar o banco.$\n$\nAnote o código $0 e envie ao suporte."
    Abort
  ${EndIf}

  ; Reinstalação depois de desinstalar: a versão nova pode mudar o banco, e a cópia
  ; de antes ainda não foi feita (ADR-0034).
  ${If} $FaltaCopiar == "sim"
    DetailPrint "Fazendo uma cópia de segurança antes de atualizar o banco..."
    nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\servidor\copiar-antes-de-atualizar.js" "$INSTDIR" "$Dados\backup"'
    Pop $0
    ${If} $0 != 0
      MessageBox MB_ICONSTOP "A instalação parou: a cópia de segurança do banco não saiu.$\n$\nOs dados da loja não foram alterados. O motivo está em $\"Mostrar detalhes$\".$\n$\nCorrija e execute o instalador de novo, ou chame o suporte." /SD IDOK
      Abort
    ${EndIf}
  ${EndIf}

  DetailPrint "Criando as tabelas..."
  nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\instalador\index.js" migrar --raiz "$INSTDIR"'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "Falha ao criar as tabelas.$\n$\nAnote o código $0 e envie ao suporte."
    Abort
  ${EndIf}

  ; ── Serviços ────────────────────────────────────────────────────────────
  ;
  ; `nssm` porque o Windows não sabe supervisionar um processo comum: sem ele,
  ; o servidor cairia numa exceção e ninguém o levantaria até alguém reiniciar
  ; a máquina. O papel do DevOps veta deploy sem supervisão.
  DetailPrint "Registrando os serviços..."
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" stop "ERPPDVServidor"'
  Pop $0
  ; O script é passado por caminho **relativo**, contra o `AppDirectory`.
  ;
  ; ### Por que não o caminho completo
  ;
  ; `nssm install <serviço> <programa> <args...>` junta os argumentos com espaço
  ; e **não os re-aspa**. Como o caminho contém "Program Files", a linha de
  ; comando do serviço virava `node.exe C:\Program Files\...\index.js` sem
  ; aspas, e o Node lia só até o primeiro espaço: `Cannot find module
  ; 'C:\Program'`. O serviço reiniciava em laço até o NSSM o pausar, e o sintoma
  ; que chegava ao técnico era "o sistema não respondeu" — três passos adiante
  ; da causa.
  ;
  ; Escapar as aspas resolveria no papel e é onde a segunda tentativa falhou: o
  ; nível de escape tem que sobreviver ao NSIS, ao `CommandLineToArgvW` do
  ; `nssm` e à linha de comando que o `nssm` monta depois. Três parsers em
  ; sequência, cada um com regra própria de aspas.
  ;
  ; `index.js` não tem espaço, então **não há nada para escapar** em nenhum dos
  ; três. O `AppDirectory` logo abaixo é quem diz de onde. Uma classe inteira de
  ; defeito deixa de existir em vez de ser contornada.
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" install "ERPPDVServidor" "$INSTDIR\node\node.exe"'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVServidor" AppParameters index.js'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVServidor" AppDirectory "$INSTDIR\servidor"'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVServidor" DisplayName "ERP PDV — Servidor"'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVServidor" Start SERVICE_AUTO_START'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVServidor" DependOnService "ERPPDVBanco"'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVServidor" AppStdout "$Dados\log\servidor.log"'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVServidor" AppStderr "$Dados\log\servidor.log"'
  Pop $0
  ; Rotação por tamanho: log que cresce sem limite enche o disco da loja em
  ; alguns meses, e aí o Postgres para de escrever.
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVServidor" AppRotateFiles 1'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVServidor" AppRotateBytes 10485760'
  Pop $0

  nsExec::ExecToLog 'net start ERPPDVServidor'
  Pop $0

  ; ── Agente do caixa ─────────────────────────────────────────────────────
  ;
  ; É ele que imprime, abre a gaveta e guarda as vendas quando o servidor para
  ; (ADR-0030). **Nada aqui aborta a instalação**: sem o Agente, o caixa ainda
  ; vende com o servidor no ar.
  ;
  ; Sem `DependOnService`, e não é esquecimento: com ele, o Windows pararia o
  ; Agente junto com o servidor — no exato momento em que ele é necessário.
  ;
  ; Sem regra de firewall: ele só escuta na própria máquina.
  DetailPrint "Registrando o Agente do caixa..."

  ; O arquivo tem a credencial que registra venda no servidor. Só o serviço e
  ; os administradores o leem.
  !insertmacro SoAdministradores "$Dados\agente"

  nsExec::ExecToLog '"$INSTDIR\nssm.exe" install "ERPPDVAgente" "$INSTDIR\node\node.exe"'
  Pop $0
  ; Caminho relativo pelo mesmo motivo do servidor, logo acima.
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVAgente" AppParameters index.js'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVAgente" AppDirectory "$INSTDIR\agente"'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVAgente" AppEnvironmentExtra "ERP_AGENTE_CONFIG=$Dados\agente\config.json"'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVAgente" DisplayName "ERP PDV — Agente do caixa"'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVAgente" Start SERVICE_AUTO_START'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVAgente" AppStdout "$Dados\log\agente.log"'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVAgente" AppStderr "$Dados\log\agente.log"'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVAgente" AppRotateFiles 1'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" set "ERPPDVAgente" AppRotateBytes 10485760'
  Pop $0

  nsExec::ExecToLog 'net start ERPPDVAgente'
  Pop $0

  ; ── Firewall ────────────────────────────────────────────────────────────
  ;
  ; Só a porta do servidor, e só na rede privada. Sem a regra, a segunda
  ; estação não enxerga o servidor e o sintoma é "não conecta" sem mais nada.
  ;
  ; Remove antes de adicionar: `netsh` empilha regras homônimas em vez de
  ; substituir, e uma reinstalação por ano deixa o firewall cheio de cópias.
  DetailPrint "Liberando a porta na rede da loja..."
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="ERP PDV"'
  Pop $0
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="ERP PDV" dir=in action=allow protocol=TCP localport=${PORTA_SERVIDOR} profile=private'
  Pop $0

  ; ── Verificação ─────────────────────────────────────────────────────────
  ;
  ; Sem este passo, o instalador diria "concluído" para um sistema que não
  ; sobe. Ver `verificacao.ts`.
  DetailPrint "Conferindo se o sistema respondeu..."
  nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\instalador\index.js" verificar --porta ${PORTA_SERVIDOR}'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "O sistema foi instalado, mas não respondeu na verificação.$\n$\nAbra os Serviços do Windows e confira se $\"ERP PDV — Servidor$\" está em execução.$\n$\nO relatório está em:$\n$Dados\log\servidor.log"
  ${EndIf}

  DetailPrint "Conferindo o Agente do caixa..."
  nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\instalador\index.js" verificar-agente --dados "$Dados"'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "O sistema foi instalado, mas o Agente do caixa não respondeu.$\n$\nO caixa vende normalmente enquanto o servidor estiver ligado, mas ainda não vende com ele parado.$\n$\nAbra os Serviços do Windows e confira se $\"ERP PDV — Agente do caixa$\" está em execução.$\n$\nO relatório está em:$\n$Dados\log\agente.log"
  ${EndIf}

  ; ── Atalhos ─────────────────────────────────────────────────────────────
  ;
  ; Arquivo `.url`, não `.lnk`: atalho do Windows aponta para um **programa**, e
  ; `CreateShortcut` com um endereço http produz um atalho que não abre nada. O
  ; `.url` é o formato de atalho de internet, e abre no navegador padrão da
  ; máquina — que é onde a PWA roda (ADR-0023).
  CreateDirectory "$SMPROGRAMS\ERP PDV"
  Call CriarAtalhos

  WriteUninstaller "$INSTDIR\desinstalar.exe"

  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\ERPPDV" "DisplayName" "ERP PDV"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\ERPPDV" "DisplayVersion" "${VERSAO}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\ERPPDV" "UninstallString" "$INSTDIR\desinstalar.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\ERPPDV" "InstallLocation" "$INSTDIR"
SectionEnd

Function CriarAtalhos
  FileOpen $9 "$SMPROGRAMS\ERP PDV\Frente de caixa.url" w
  FileWrite $9 "[InternetShortcut]$\r$\nURL=http://localhost:${PORTA_SERVIDOR}/$\r$\n"
  FileClose $9

  FileOpen $9 "$SMPROGRAMS\ERP PDV\Retaguarda.url" w
  FileWrite $9 "[InternetShortcut]$\r$\nURL=http://localhost:${PORTA_SERVIDOR}/retaguarda/$\r$\n"
  FileClose $9

  ; Este é um programa, e não um endereço: aqui o `.lnk` é o certo.
  CreateShortcut "$SMPROGRAMS\ERP PDV\Redefinir senha do administrador.lnk" "$INSTDIR\node\node.exe" '"$INSTDIR\servidor\redefinir-senha.js"'

  ; Liga o "Executar como administrador" do atalho, que o `CreateShortcut` não
  ; oferece: é o bit 0x20 do 22º byte do arquivo. Sem ele o programa abriria sem
  ; poder ler o `.env`, e o dono teria de saber clicar com o botão direito.
  FileOpen $9 "$SMPROGRAMS\ERP PDV\Redefinir senha do administrador.lnk" a
  FileSeek $9 21 SET
  FileReadByte $9 $0
  IntOp $0 $0 | 0x20
  FileSeek $9 21 SET
  FileWriteByte $9 $0
  FileClose $9

  FileOpen $9 "$DESKTOP\Frente de caixa.url" w
  FileWrite $9 "[InternetShortcut]$\r$\nURL=http://localhost:${PORTA_SERVIDOR}/$\r$\n"
  FileClose $9
FunctionEnd

; ── Desinstalação ─────────────────────────────────────────────────────────
;
; **Nada em `C:\ProgramData\ERP PDV` é apagado** — é lá que moram o banco e os
; backups. Um desinstalador que leva as vendas junto é perda irreversível por um
; clique errado. Quem quiser removê-las faz isso à mão, sabendo o que faz.
;
; Só o `log\` poderia sair sem prejuízo, e mesmo ele fica: é o primeiro lugar que
; o suporte pede quando a loja liga depois de uma reinstalação que deu errado.
Section "Uninstall"
  SetShellVarContext all
  StrCpy $Dados "$APPDATA\ERP PDV"

  ; A fila de vendas e a configuração do Agente ficam em `$Dados\agente`: uma
  ; venda feita sem servidor pode ainda não ter chegado ao banco.
  nsExec::ExecToLog 'net stop ERPPDVAgente'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" remove "ERPPDVAgente" confirm'
  Pop $0

  nsExec::ExecToLog 'net stop ERPPDVServidor'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" remove "ERPPDVServidor" confirm'
  Pop $0

  nsExec::ExecToLog 'net stop ERPPDVBanco'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\postgres\bin\pg_ctl.exe" unregister -N "ERPPDVBanco"'
  Pop $0

  ; O Windows leva um instante para soltar os arquivos do serviço parado.
  Sleep 2000

  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="ERP PDV"'
  Pop $0

  RMDir /r "$INSTDIR\node"
  RMDir /r "$INSTDIR\postgres"
  RMDir /r "$INSTDIR\servidor"
  RMDir /r "$INSTDIR\telas"
  RMDir /r "$INSTDIR\instalador"
  RMDir /r "$INSTDIR\agente"
  RMDir /r "$INSTDIR\caixa"
  Delete "$INSTDIR\nssm.exe"
  Delete "$INSTDIR\desinstalar.exe"

  Delete "$SMPROGRAMS\ERP PDV\*.url"
  Delete "$SMPROGRAMS\ERP PDV\*.lnk"
  RMDir "$SMPROGRAMS\ERP PDV"
  Delete "$DESKTOP\Frente de caixa.url"

  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\ERPPDV"

  MessageBox MB_ICONINFORMATION "O ERP PDV foi removido.$\n$\nOs dados da loja foram mantidos em:$\n$Dados$\n$\nApague essa pasta apenas se tiver certeza — ela contém todas as vendas e os backups." /SD IDOK
SectionEnd
