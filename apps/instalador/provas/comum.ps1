# O que as provas do instalador têm em comum. Rodam num Windows descartável, como
# administrador: instalam o sistema de verdade.

$ErrorActionPreference = "Stop"

$raiz = "$env:ProgramFiles\ERP PDV"
$dados = "$env:ProgramData\ERP PDV"
$registros = "$dados\log"

function Mostrar-Registros {
  Get-ChildItem $registros -ErrorAction SilentlyContinue |
    ForEach-Object { Write-Host "── $($_.Name)"; Get-Content $_.FullName -Tail 40 }
}

function Executar-Instalador($exe, $opcoes = @()) {
  # Uma caixa de erro do NSIS espera um clique que não vem: o limite de
  # tempo é o que transforma isso em falha.
  $processo = Start-Process $exe -ArgumentList (@("/S") + $opcoes) -PassThru
  if (-not $processo.WaitForExit(300000)) {
    $processo.Kill()
    Mostrar-Registros
    throw "O instalador não terminou em 5 minutos."
  }
  $processo.ExitCode
}

function Conferir-Servicos {
  foreach ($servico in "ERPPDVBanco", "ERPPDVServidor", "ERPPDVAgente") {
    $situacao = (Get-Service $servico -ErrorAction SilentlyContinue).Status
    if ($situacao -ne "Running") {
      Mostrar-Registros
      throw "O serviço $servico não está em execução: '$situacao'."
    }
  }
}

function Instalar($exe) {
  $codigo = Executar-Instalador $exe
  if ($codigo -ne 0) {
    Mostrar-Registros
    throw "O instalador saiu com código $codigo."
  }
  Conferir-Servicos
}

# Até a 0.4.5, o desinstalador mostra uma caixa no fim mesmo em silêncio: quando a
# chave sai do registro, o que falta é só o clique.
function Desinstalar {
  $chaves = "Software", "Software\WOW6432Node" |
    ForEach-Object { "HKLM:\$_\Microsoft\Windows\CurrentVersion\Uninstall\ERPPDV" }

  # O serviço só some quando ninguém mais o segura, e o `Get-Service` segura.
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()

  # Sem o `_?=`, ele se copia para outra pasta e volta na hora.
  $processo = Start-Process "$raiz\desinstalar.exe" -ArgumentList "/S _?=$raiz" -PassThru
  $limite = (Get-Date).AddMinutes(3)
  while ($chaves | Where-Object { Test-Path $_ }) {
    if ((Get-Date) -gt $limite) { throw "A desinstalação não terminou em 3 minutos." }
    Start-Sleep 1
  }
  if (-not $processo.WaitForExit(5000)) { $processo.Kill() }

  if (Test-Path "$raiz\servidor\.env") { throw "A desinstalação deixou o programa." }
  if (-not (Test-Path "$dados\dados\PG_VERSION")) { throw "A desinstalação apagou o banco." }
}

function Copias-De-Antes { @(Get-ChildItem "$dados\backup\*-antes-de-atualizar.dump") }

# Só SYSTEM e Administradores (ADR-0031 e ADR-0033).
function Conferir-Fechado($caminho) {
  $quem = (Get-Acl $caminho).Access |
    ForEach-Object {
      $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
    } | Sort-Object -Unique
  if (($quem -join " ") -ne "S-1-5-18 S-1-5-32-544") {
    throw "$caminho pode ser lido por quem não devia: $($quem -join ' ')"
  }
}

function Conferir-Pastas-Fechadas {
  Conferir-Fechado "$raiz\servidor\.env"
  Conferir-Fechado "$dados\backup"
  Conferir-Fechado "$dados\segredos"
  Conferir-Fechado "$dados\segredos\servidor.env"
  Conferir-Fechado "$dados\agente"
  Conferir-Fechado "$dados\dados"
  # Os arquivos de dentro: a pasta fechada não garante o que já existia nela.
  Conferir-Fechado "$dados\dados\global\pg_control"
  Get-ChildItem "$dados\backup" -File | ForEach-Object { Conferir-Fechado $_.FullName }
}
