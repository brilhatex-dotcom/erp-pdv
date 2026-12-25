; Instalador do segundo caixa (ADR-0036).
;
; Vai para o computador que não é o servidor da loja. Sem banco e sem servidor: só
; o Node e o Agente, que entrega a tela em `localhost`, imprime e guarda as vendas
; quando o servidor some.
;
; Quem o distribui é o próprio servidor da loja, em `http://SERVIDOR:3000/caixa`:
; ele viaja dentro do instalador principal, compilado antes dele, e por isso os
; dois são sempre da mesma versão.
;
; ### Rodar de novo é atualizar, e não pede código
;
; Sem código, vale a ligação que o computador já tem (`ligacao.ts`). A fila de
; vendas e a impressora ficam em `ProgramData` e não são tocadas.
;
; ⚠️ NÃO ASSINADO, como o principal. Ver `erp-pdv.nsi`.

Unicode true
ManifestDPIAware true

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "nsDialogs.nsh"

!ifndef VERSAO
  !define VERSAO "0.0.0"
!endif

!define CONTEUDO "..\..\..\dist-instalador\conteudo"
!define CHAVE "Software\Microsoft\Windows\CurrentVersion\Uninstall"

Name "ERP PDV — Caixa"
OutFile "${CONTEUDO}\caixa\instalador-do-caixa.exe"
InstallDir "$PROGRAMFILES64\ERP PDV Caixa"
RequestExecutionLevel admin
SetCompressor /SOLID lzma

Var Dados
Var Servidor
Var Codigo
Var Porta
Var CampoServidor
Var CampoCodigo
Var Andamento
; "sim" depois que o servidor aceitou o código nesta execução.
Var Ligado
; A explicação da última falha, em palavras de quem está instalando.
Var Motivo

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
Page custom PaginaLigacao SairDaPaginaLigacao
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TEXT "O caixa está pronto. Abra $\"Frente de caixa$\" na área de trabalho."
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

Function .onInit
  SetShellVarContext all
  StrCpy $Dados "$APPDATA\ERP PDV"
  StrCpy $Ligado "nao"

  ; Para o suporte e para a prova automática: `/S /SERVIDOR=X /CODIGO=Y`.
  ${GetParameters} $0
  ${GetOptions} $0 "/SERVIDOR=" $Servidor
  ${GetOptions} $0 "/CODIGO=" $Codigo
  ${GetOptions} $0 "/PORTA=" $Porta
  ${If} $Porta == ""
    StrCpy $Porta "3000"
  ${EndIf}

  ; Os dois usariam a mesma porta, a mesma fila e o mesmo serviço.
  ReadRegStr $0 HKLM "${CHAVE}\ERPPDV" "UninstallString"
  ${If} $0 != ""
    MessageBox MB_ICONSTOP "Este é o computador do servidor da loja, e o caixa dele já funciona.$\n$\nExecute este programa no outro computador." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
FunctionEnd

Function PaginaLigacao
  !insertmacro MUI_HEADER_TEXT "Ligar este caixa ao servidor" "O código aparece na retaguarda, em Computadores."

  nsDialogs::Create 1018
  Pop $0

  ${NSD_CreateLabel} 0 0 100% 12u "Nome do computador do servidor"
  Pop $0
  ${NSD_CreateText} 0 13u 100% 13u "$Servidor"
  Pop $CampoServidor
  ${NSD_SetFocus} $CampoServidor

  ${NSD_CreateLabel} 0 36u 100% 12u "Código"
  Pop $0
  ${NSD_CreateText} 0 49u 50% 13u "$Codigo"
  Pop $CampoCodigo

  ${NSD_CreateLabel} 0 74u 100% 24u "Está só atualizando um caixa que já funciona? Deixe os dois em branco."
  Pop $0
  ${NSD_CreateLabel} 0 104u 100% 24u ""
  Pop $Andamento

  nsDialogs::Show
FunctionEnd

; Liga já aqui, e não no meio da instalação: quem errou uma letra do código corrige
; no mesmo campo, sem começar de novo.
Function SairDaPaginaLigacao
  ${NSD_GetText} $CampoServidor $Servidor
  ${NSD_GetText} $CampoCodigo $Codigo

  GetDlgItem $1 $HWNDPARENT 1
  EnableWindow $1 0
  ${NSD_SetText} $Andamento "Falando com o servidor. Pode levar alguns segundos..."
  Call Ligar
  ${NSD_SetText} $Andamento ""
  EnableWindow $1 1

  ${If} $Ligado != "sim"
    MessageBox MB_ICONEXCLAMATION "$Motivo"
    Abort
  ${EndIf}
FunctionEnd

; Fecha a pasta, e o que há dentro, a quem não é o serviço nem administrador. Ver
; `erp-pdv.nsi`.
!macro SoAdministradores PASTA
  nsExec::Exec 'icacls "${PASTA}" /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F /grant:r *S-1-5-32-544:(OI)(CI)F'
  Pop $0
!macroend

; Troca o código pela chave deste caixa. Roda de uma pasta temporária, com só o que
; usa: a instalação ainda não começou, e pode não começar.
Function Ligar
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\ligar\node"
  File "${CONTEUDO}\node\node.exe"
  SetOutPath "$PLUGINSDIR\ligar"
  File "${CONTEUDO}\agente\package.json"
  File "${CONTEUDO}\agente\ligar.js"
  File "${CONTEUDO}\agente\ligacao.js"
  File "${CONTEUDO}\agente\configuracao.js"
  SetOutPath "$PLUGINSDIR\ligar\node_modules\zod"
  File /r "${CONTEUDO}\agente\node_modules\zod\*.*"
  SetOutPath "$PLUGINSDIR\ligar\node_modules\@erp\agente-contrato"
  File /r "${CONTEUDO}\agente\node_modules\@erp\agente-contrato\*.*"
  ; Senão a pasta temporária fica presa, e o Windows não a apaga no fim.
  SetOutPath "$TEMP"

  ; Fechada **antes** de a chave nascer nela.
  CreateDirectory "$Dados\agente"
  !insertmacro SoAdministradores "$Dados\agente"

  nsExec::Exec '"$PLUGINSDIR\ligar\node\node.exe" "$PLUGINSDIR\ligar\ligar.js" --servidor "$Servidor" --codigo "$Codigo" --porta "$Porta" --pasta "$Dados\agente"'
  Pop $0

  ${Switch} $0
    ${Case} 0
      StrCpy $Ligado "sim"
      ${Break}
    ${Case} 10
      StrCpy $Motivo "O servidor não respondeu.$\n$\nConfira se o computador dele está ligado, se o nome está certo e se os dois estão na mesma rede. Se o nome não funcionar, use o número que aparece na retaguarda, em Computadores."
      ${Break}
    ${Case} 11
      StrCpy $Motivo "O servidor não aceitou o código.$\n$\nEle está errado, venceu ou já foi usado. Gere outro na retaguarda, em Computadores."
      ${Break}
    ${Case} 12
      StrCpy $Motivo "Este computador ainda não está ligado à loja.$\n$\nDigite o nome do servidor e o código que aparece na retaguarda, em Computadores."
      ${Break}
    ${Case} 13
      StrCpy $Motivo "O servidor respondeu, mas não sabe ligar outro caixa.$\n$\nAtualize o sistema no computador do servidor e tente de novo."
      ${Break}
    ${Case} 14
      StrCpy $Motivo "Foram tentativas demais. Espere um minuto e tente de novo."
      ${Break}
    ${Case} 15
      StrCpy $Motivo "O nome do servidor não parece certo.$\n$\nDigite como aparece na retaguarda, em Computadores. Exemplo: BALCAO-PC"
      ${Break}
    ${Default}
      StrCpy $Motivo "Não foi possível ligar este caixa.$\n$\nAnote o código $0 e envie ao suporte."
  ${EndSwitch}
FunctionEnd

Section "Caixa" SEC_CAIXA
  SectionIn RO

  ; Em silêncio não há página, e a ligação acontece aqui.
  ${If} $Ligado != "sim"
    Call Ligar
  ${EndIf}
  ${If} $Ligado != "sim"
    DetailPrint "$Motivo"
    MessageBox MB_ICONSTOP "$Motivo" /SD IDOK
    Abort
  ${EndIf}

  ${GetRoot} "$INSTDIR" $0
  ${DriveSpace} "$0" "/D=F /S=M" $1
  ${If} $1 < 500
    MessageBox MB_ICONSTOP "Espaço insuficiente no disco $0. São necessários 500 MB livres." /SD IDOK
    Abort
  ${EndIf}

  ; O Windows não deixa trocar o arquivo de um programa aberto.
  nsExec::ExecToLog 'net stop ERPPDVAgente'
  Pop $0
  Sleep 2000

  DetailPrint "Copiando arquivos..."
  SetOutPath "$INSTDIR"
  File "${CONTEUDO}\nssm.exe"
  SetOutPath "$INSTDIR\node"
  File "${CONTEUDO}\node\node.exe"
  SetOutPath "$INSTDIR\agente"
  File /r "${CONTEUDO}\agente\*.*"

  ; As mesmas opções do `erp-pdv.nsi`, que explica cada uma.
  DetailPrint "Registrando o serviço..."
  CreateDirectory "$Dados\log"
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" install "ERPPDVAgente" "$INSTDIR\node\node.exe"'
  Pop $0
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

  ; Os atalhos vêm antes da conferência: com a porta ocupada, basta fechar o outro
  ; programa, e o caixa assume sozinho.
  CreateDirectory "$SMPROGRAMS\ERP PDV"
  FileOpen $9 "$SMPROGRAMS\ERP PDV\Frente de caixa.url" w
  FileWrite $9 "[InternetShortcut]$\r$\nURL=http://localhost:$Porta/$\r$\n"
  FileClose $9
  FileOpen $9 "$DESKTOP\Frente de caixa.url" w
  FileWrite $9 "[InternetShortcut]$\r$\nURL=http://localhost:$Porta/$\r$\n"
  FileClose $9

  WriteUninstaller "$INSTDIR\desinstalar.exe"
  WriteRegStr HKLM "${CHAVE}\ERPPDVCaixa" "DisplayName" "ERP PDV — Caixa"
  WriteRegStr HKLM "${CHAVE}\ERPPDVCaixa" "DisplayVersion" "${VERSAO}"
  WriteRegStr HKLM "${CHAVE}\ERPPDVCaixa" "UninstallString" "$INSTDIR\desinstalar.exe"
  WriteRegStr HKLM "${CHAVE}\ERPPDVCaixa" "InstallLocation" "$INSTDIR"

  DetailPrint "Conferindo se a tela do caixa respondeu..."
  nsExec::ExecToLog '"$INSTDIR\node\node.exe" "$INSTDIR\agente\ligar.js" --conferir --pasta "$Dados\agente"'
  Pop $0
  ${If} $0 != 0
    SetErrorLevel 3
    MessageBox MB_ICONEXCLAMATION "O caixa foi instalado, mas a tela não respondeu.$\n$\nOutro programa pode estar usando a porta $Porta: feche-o e abra $\"Frente de caixa$\" daqui a pouco.$\n$\nSe não abrir, envie ao suporte o arquivo:$\n$Dados\log\agente.log" /SD IDOK
  ${EndIf}
SectionEnd

; A fila de vendas e a ligação ficam em `$Dados\agente`: uma venda feita sem
; servidor pode ainda não ter sido entregue.
Section "Uninstall"
  SetShellVarContext all
  StrCpy $Dados "$APPDATA\ERP PDV"

  nsExec::ExecToLog 'net stop ERPPDVAgente'
  Pop $0
  nsExec::ExecToLog '"$INSTDIR\nssm.exe" remove "ERPPDVAgente" confirm'
  Pop $0
  Sleep 2000

  RMDir /r "$INSTDIR\node"
  RMDir /r "$INSTDIR\agente"
  Delete "$INSTDIR\nssm.exe"
  Delete "$INSTDIR\desinstalar.exe"
  RMDir "$INSTDIR"

  Delete "$SMPROGRAMS\ERP PDV\Frente de caixa.url"
  RMDir "$SMPROGRAMS\ERP PDV"
  Delete "$DESKTOP\Frente de caixa.url"
  DeleteRegKey HKLM "${CHAVE}\ERPPDVCaixa"

  MessageBox MB_ICONINFORMATION "O caixa foi removido deste computador.$\n$\nSe ele não vai voltar, desligue-o também na retaguarda, em Computadores.$\n$\nVendas ainda não entregues continuam guardadas em:$\n$Dados\agente" /SD IDOK
SectionEnd
