# Prova da impressora do cabo USB (ADR-0037), com o sistema já instalado.
#
# A fila é uma de verdade do Windows, e do outro lado dela está um programa que
# guarda os bytes: o caminho é o da loja — o serviço, o `erp-impressora.exe`, o
# spooler — até onde começaria o cabo. O papel e a gaveta continuam pedindo o
# equipamento na mesa.

. "$PSScriptRoot\comum.ps1"

$nome = "TÉRMICA DA PROVA"
$papel = "$env:RUNNER_TEMP\papel.prn"
$porta = 9155

function Pedir-Ao-Agente($caminho, $corpo) {
  $segredo = (Get-Content "$dados\agente\config.json" -Raw | ConvertFrom-Json).segredo
  $pedido = @{
    Uri = "http://127.0.0.1:9787$caminho"
    Headers = @{ "x-erp-agente" = $segredo }
  }
  if ($null -ne $corpo) {
    $pedido.Method = "Post"
    $pedido.ContentType = "application/json; charset=utf-8"
    $pedido.Body = $corpo | ConvertTo-Json -Depth 5
  }
  Invoke-RestMethod @pedido
}

function Esperar-Papel {
  $limite = (Get-Date).AddSeconds(30)
  while (-not (Test-Path $papel) -or (Get-Item $papel).Length -eq 0) {
    if ((Get-Date) -gt $limite) {
      Get-PrintJob -PrinterName $nome | Format-List | Out-String | Write-Host
      Mostrar-Registros
      throw "O cupom não saiu da fila do Windows."
    }
    Start-Sleep -Milliseconds 200
  }
  Start-Sleep 1
  [IO.File]::ReadAllBytes($papel)
}

function Conferir-Escolhida {
  $agora = (Pedir-Ao-Agente "/impressora").impressora
  if ($agora.tipo -ne "WINDOWS" -or $agora.nome -ne $nome) {
    throw "A escolha não ficou guardada: $($agora | ConvertTo-Json -Compress)"
  }
}

function Ligar-Impressora {
  $programa = "require('net').createServer(c => c.on('error', () => {}).on('data', d => " +
    "require('fs').appendFileSync(process.argv[1], d))).listen($porta, '127.0.0.1')"
  Start-Process "$raiz\node\node.exe" -ArgumentList "-e", "`"$programa`"", "`"$papel`"" `
    -PassThru -WindowStyle Hidden
}

$impressora = Ligar-Impressora
Add-PrinterDriver -Name "Generic / Text Only"
Add-PrinterPort -Name "prova" -PrinterHostAddress "127.0.0.1" -PortNumber $porta
Add-Printer -Name $nome -DriverName "Generic / Text Only" -PortName "prova"

Write-Host "── A lista"
$instaladas = @((Pedir-Ao-Agente "/impressora").instaladas)
Write-Host ($instaladas | ConvertTo-Json -Compress)
if (-not ($instaladas | Where-Object { $_.nome -eq $nome -and -not $_.desconectada })) {
  throw "A impressora instalada não apareceu na lista."
}
if ($instaladas | Where-Object { $_.nome -like "*PDF*" }) {
  throw "A lista ofereceu uma impressora que não é de papel."
}

$escolha = @{
  impressora = @{ tipo = "WINDOWS"; nome = $nome }
  larguraPapel = 80
  semAcentos = $false
}

Write-Host "── O teste de impressão"
$aviso = Pedir-Ao-Agente "/impressora/teste" @{ escolha = $escolha; alvo = "PAPEL" }
if ($aviso.tipo -ne "IMPRESSO") {
  Mostrar-Registros
  throw "O teste não foi aceito: $($aviso.mensagem)"
}
$bytes = Esperar-Papel
# ESC @, ESC t 3: o começo do cupom, sem nada que o Windows tenha posto na frente.
if (($bytes[0..4] -join ",") -ne "27,64,27,116,3") {
  throw "O cupom chegou mexido: começa com $($bytes[0..9] -join ',')."
}
# O "ã" da tabela 860, e o corte no fim.
if ($bytes -notcontains 0x84) { throw "Os acentos se perderam no caminho." }
if (($bytes[-4..-1] -join ",") -ne "29,86,66,0") {
  throw "O fim do cupom chegou mexido: $($bytes[-10..-1] -join ',')."
}

Write-Host "── Impressora que não existe"
$outra = @{ impressora = @{ tipo = "WINDOWS"; nome = "NÃO EXISTE" }; larguraPapel = 80; semAcentos = $false }
$aviso = Pedir-Ao-Agente "/impressora/teste" @{ escolha = $outra; alvo = "PAPEL" }
if ($aviso.tipo -ne "NAO_IMPRESSO") { throw "Disse que imprimiu numa impressora que não existe." }

Write-Host "── Cabo solto"
Get-CimInstance Win32_Printer -Filter "Name = '$nome'" |
  Set-CimInstance -Property @{ WorkOffline = $true }
$solta = @((Pedir-Ao-Agente "/impressora").instaladas) | Where-Object { $_.nome -eq $nome }
if (-not $solta.desconectada) { throw "A lista não mostrou que o cabo está solto." }
$aviso = Pedir-Ao-Agente "/impressora/teste" @{ escolha = $escolha; alvo = "GAVETA" }
if ($aviso.tipo -ne "NAO_IMPRESSO") { throw "Disse que a gaveta abriu com o cabo solto." }
if (@(Get-PrintJob -PrinterName $nome).Count -ne 0) {
  throw "O comando ficou na fila: a gaveta abriria sozinha quando o cabo voltasse."
}
Get-CimInstance Win32_Printer -Filter "Name = '$nome'" |
  Set-CimInstance -Property @{ WorkOffline = $false }

Write-Host "── Cupom preso"
Stop-Process -Id $impressora.Id -Force
$aviso = Pedir-Ao-Agente "/impressora/teste" @{ escolha = $escolha; alvo = "PAPEL" }
$limite = (Get-Date).AddMinutes(3)
while (-not (Get-PrintJob -PrinterName $nome | Where-Object { "$($_.JobStatus)" -match "Error" })) {
  if ((Get-Date) -gt $limite) {
    Get-PrintJob -PrinterName $nome | Format-List | Out-String | Write-Host
    throw "O Windows não marcou o cupom como preso."
  }
  Start-Sleep 1
}
$presos = @(Get-PrintJob -PrinterName $nome).Count
$aviso = Pedir-Ao-Agente "/impressora/teste" @{ escolha = $escolha; alvo = "GAVETA" }
if ($aviso.tipo -ne "NAO_IMPRESSO") { throw "Pôs mais um comando atrás de um cupom preso." }
if (@(Get-PrintJob -PrinterName $nome).Count -ne $presos) { throw "O comando entrou na fila mesmo recusado." }
Get-PrintJob -PrinterName $nome | Remove-PrintJob

Write-Host "── A escolha sobrevive ao reinício"
Pedir-Ao-Agente "/impressora/escolha" $escolha | Out-Null
Restart-Service ERPPDVAgente
Start-Sleep 3
Conferir-Escolhida
Conferir-Fechado "$dados\agente\impressora.json"
