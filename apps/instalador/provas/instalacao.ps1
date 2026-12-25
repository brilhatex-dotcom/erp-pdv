# Prova da instalação num computador que nunca viu o sistema.

param([Parameter(Mandatory)][string]$Instalador)

. "$PSScriptRoot\comum.ps1"

Instalar $Instalador
Conferir-Pastas-Fechadas

$api = "http://localhost:3000/api"
function Pedir-Entrada($senha) {
  $corpo = @{
    matricula = "1"; segredo = $senha; contexto = "RETAGUARDA"
    dispositivoId = [guid]::NewGuid().ToString()
  } | ConvertTo-Json
  Invoke-WebRequest "$api/acesso/login" -Method Post -Body $corpo `
    -ContentType "application/json" -SkipHttpErrorCheck
}
function Entrar($senha) { (Pedir-Entrada $senha).StatusCode }

$antiga = "senha antiga da prova"
$nova = "senha nova da prova"

Invoke-RestMethod "$api/instalacao/primeiro-administrador" -Method Post `
  -ContentType "application/json" `
  -Body (@{ matricula = "1"; nome = "Prova"; senha = $antiga } | ConvertTo-Json) |
  Out-Null
if ((Entrar $antiga) -ne 200) { throw "O administrador recém-criado não entrou." }

# O mesmo programa do atalho: matrícula, senha duas vezes, PIN em
# branco e o Enter que fecha.
"1", $nova, $nova, "", "" | & "$raiz\node\node.exe" "$raiz\servidor\redefinir-senha.js"
if ($LASTEXITCODE -ne 0) { throw "A redefinição de senha falhou." }

if ((Entrar $nova) -ne 200) { throw "A senha nova não entrou." }
if ((Entrar $antiga) -ne 401) { throw "A senha antiga continuou valendo." }

$menu = [Environment]::GetFolderPath("CommonPrograms")
$atalho = "$menu\ERP PDV\Redefinir senha do administrador.lnk"
if (-not ([IO.File]::ReadAllBytes($atalho)[21] -band 0x20)) {
  throw "O atalho não pede permissão de administrador."
}
$destino = (New-Object -ComObject WScript.Shell).CreateShortcut($atalho)
if (-not (Test-Path $destino.TargetPath)) {
  throw "O atalho aponta para um programa que não existe: $($destino.TargetPath)"
}

# O serviço escreve na pasta fechada, e o arquivo nasce fechado também.
$token = ((Pedir-Entrada $nova).Content | ConvertFrom-Json).token
Invoke-RestMethod "$api/copias-de-seguranca" -Method Post `
  -Headers @{ Authorization = "Bearer $token" } `
  -ContentType "application/json" -Body "{}" | Out-Null
$copia = Get-ChildItem "$dados\backup\*.dump" | Select-Object -First 1
if ($null -eq $copia) { throw "A cópia de segurança não apareceu na pasta." }
Conferir-Pastas-Fechadas

. "$PSScriptRoot\impressora.ps1"

# A mesma versão por cima, como o técnico que refaz um passo.
Instalar $Instalador
if ((Entrar $nova) -ne 200) { throw "Depois de reinstalar, a senha não entrou." }
Conferir-Escolhida
Conferir-Pastas-Fechadas
if ((Copias-De-Antes).Count -ne 0) {
  throw "A mesma versão não muda o banco, e mesmo assim exigiu uma cópia."
}

Write-Host "── Desinstalando e instalando de novo"
Desinstalar
Instalar $Instalador
if ((Entrar $nova) -ne 200) { throw "Depois de desinstalar, os dados não abriram." }
Conferir-Pastas-Fechadas

# Sem a senha em lugar nenhum: tem de parar explicando, sem tocar nos dados.
Write-Host "── Instalando sem a senha do banco"
Desinstalar
Remove-Item "$dados\segredos" -Recurse
if ((Executar-Instalador $Instalador) -eq 0) { throw "Instalou sem a senha do banco." }
if (Test-Path "$raiz\servidor\.env") { throw "Inventou uma senha para o banco." }

# E a saída que o INSTALACAO.md dá ao suporte: a última cópia, numa instalação nova.
Write-Host "── Recuperando pela cópia"
Rename-Item $dados "ERP PDV antigo"
Instalar $Instalador
$provisoria = "senha provisoria da prova"
Invoke-RestMethod "$api/instalacao/primeiro-administrador" -Method Post `
  -ContentType "application/json" `
  -Body (@{ matricula = "1"; nome = "Prova"; senha = $provisoria } | ConvertTo-Json) |
  Out-Null
$ultima = Get-ChildItem "$env:ProgramData\ERP PDV antigo\backup\*.dump" |
  Sort-Object Name | Select-Object -Last 1
Copy-Item "$($ultima.DirectoryName)\$($ultima.BaseName)*" "$dados\backup"
$token = ((Pedir-Entrada $provisoria).Content | ConvertFrom-Json).token
Invoke-RestMethod "$api/copias-de-seguranca/$($ultima.Name)/restauracao" -Method Post `
  -MaximumRetryCount 20 -RetryIntervalSec 3 `
  -Headers @{ Authorization = "Bearer $token" } `
  -ContentType "application/json" -Body '{"confirmacao":"RESTAURAR"}' | Out-Null
if ((Entrar $nova) -ne 200) { throw "A cópia não trouxe o administrador da loja." }
Conferir-Pastas-Fechadas

Write-Host "Instalou, redefiniu a senha, copiou, reinstalou, desinstalou e recuperou."
