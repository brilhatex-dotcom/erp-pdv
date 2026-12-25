# Prova do segundo caixa: do código da retaguarda à venda feita sem servidor (ADR-0036).
#
# Um computador só faz os dois papéis. Os dois usam o mesmo serviço e a mesma porta
# do Agente — por isso o instalador do caixa se recusa a rodar no servidor —, e a
# prova, depois de conferir a recusa, tira o Agente do servidor do caminho.
#
# O que isto não prova: a rede entre dois computadores de verdade.

param([Parameter(Mandatory)][string]$Instalador)

. "$PSScriptRoot\comum.ps1"

$raizDoCaixa = "$env:ProgramFiles\ERP PDV Caixa"
$anotacoes = "$PSScriptRoot\anotacoes.json"
$tela = "http://localhost:3100"

function Etapa($nome) {
  node "$PSScriptRoot\loja.ts" $nome
  if ($LASTEXITCODE -ne 0) {
    Mostrar-Registros
    throw "A etapa '$nome' falhou."
  }
}

function Instalar-Caixa($opcoes) {
  $codigo = Executar-Instalador $baixado (@("/PORTA=3100") + $opcoes)
  if ($codigo -ne 0) {
    Mostrar-Registros
    throw "O instalador do caixa saiu com código $codigo."
  }
  $quem = Invoke-RestMethod "$tela/agente/estacao"
  if ($quem.nome -ne "Caixa 2") { throw "A tela não é a do Caixa 2: $($quem.nome)" }
}

Instalar $Instalador
Etapa "adicionar-caixa"
$codigo = (Get-Content $anotacoes -Raw | ConvertFrom-Json).codigo

Write-Host "── Baixando o instalador do caixa do servidor da loja"
$baixado = "$env:TEMP\instalador-do-caixa.exe"
Invoke-WebRequest "http://localhost:3000/caixa" -OutFile $baixado
Write-Host "  $([math]::Round((Get-Item $baixado).Length / 1MB, 1)) MB"

Write-Host "── No servidor, ele se recusa"
if ((Executar-Instalador $baixado @("/SERVIDOR=localhost", "/CODIGO=$codigo")) -eq 0) {
  throw "O instalador do caixa rodou no computador do servidor."
}
Conferir-Servicos

Write-Host "── Virando o segundo computador"
net stop ERPPDVAgente
& "$raiz\nssm.exe" remove ERPPDVAgente confirm
Rename-Item "$dados\agente" "agente-do-servidor"
"Software", "Software\WOW6432Node" |
  ForEach-Object { "HKLM:\$_\Microsoft\Windows\CurrentVersion\Uninstall\ERPPDV" } |
  Where-Object { Test-Path $_ } | Remove-Item -Recurse
[GC]::Collect()
[GC]::WaitForPendingFinalizers()

Write-Host "── Código errado: explica e não instala nada"
if ((Executar-Instalador $baixado @("/SERVIDOR=localhost", "/CODIGO=ZZZZ-ZZZZ")) -eq 0) {
  throw "O código errado foi aceito."
}
if (Test-Path "$raizDoCaixa\node") { throw "O código errado deixou programa instalado." }

Write-Host "── Código certo"
Instalar-Caixa @("/SERVIDOR=localhost", "/CODIGO=$codigo")
Conferir-Servicos
Conferir-Fechado "$dados\agente"
Conferir-Fechado "$dados\agente\config.json"
$atalho = "$([Environment]::GetFolderPath('CommonDesktopDirectory'))\Frente de caixa.url"
if ((Get-Content $atalho -Raw) -notmatch "localhost:3100") {
  throw "O atalho não abre a tela deste computador."
}
Etapa "abrir-caixa"

Write-Host "── O servidor para"
net stop ERPPDVServidor
Etapa "vender-sem-servidor"

Write-Host "── Atualizando o caixa sem código e sem servidor"
Instalar-Caixa @()
Etapa "conferir-guardada"

Write-Host "── O instalador do servidor se recusa a rodar num segundo caixa"
if ((Executar-Instalador $Instalador) -eq 0) {
  throw "O instalador do servidor passou por cima de um segundo caixa."
}
Etapa "conferir-guardada"

Write-Host "── O servidor volta"
net start ERPPDVServidor
Etapa "conferir-entregue"

Write-Host "── Desinstalando o caixa"
[GC]::Collect()
[GC]::WaitForPendingFinalizers()
$processo = Start-Process "$raizDoCaixa\desinstalar.exe" -PassThru `
  -ArgumentList "/S _?=$raizDoCaixa"
if (-not $processo.WaitForExit(120000)) { throw "A desinstalação do caixa não terminou." }
if (Test-Path "$raizDoCaixa\agente") { throw "A desinstalação deixou o programa." }
if (-not (Test-Path "$dados\agente\config.json")) {
  throw "A desinstalação apagou a pasta em que as vendas esperam."
}

Write-Host "Ligou com o código, vendeu sem o servidor, atualizou, entregou e desinstalou."
