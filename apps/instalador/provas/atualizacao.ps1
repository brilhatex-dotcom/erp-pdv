# Prova da atualização: a loja vende na versão antiga, instala a nova por cima,
# restaura uma cópia e volta para a versão antiga. O que ela faz e confere pela tela está no `loja.ts`.

param(
  [Parameter(Mandatory)][string]$Anterior,
  [Parameter(Mandatory)][string]$Nova
)

. "$PSScriptRoot\comum.ps1"

function Etapa($nome) {
  Write-Host "── $nome"
  node "$PSScriptRoot\loja.ts" $nome
  if ($LASTEXITCODE -ne 0) {
    Mostrar-Registros
    throw "A etapa '$nome' falhou."
  }
}

Write-Host "── Instalando a versão anterior"
Instalar $Anterior
Etapa "antes"

# Sem conseguir copiar, a atualização tem de desistir sem tocar em nada (ADR-0034).
Write-Host "── Atualizando sem conseguir fazer a cópia"
$pgDump = "$raiz\postgres\bin\pg_dump.exe"
Rename-Item $pgDump "pg_dump.guardado"
if ((Executar-Instalador $Nova) -eq 0) { throw "Atualizou sem fazer a cópia de antes." }
Rename-Item "$raiz\postgres\bin\pg_dump.guardado" "pg_dump.exe"
if (Test-Path "$raiz\servidor\copiar-antes-de-atualizar.js") {
  throw "A atualização recusada trocou arquivos."
}
Conferir-Servicos
Etapa "intacta"

# A tela do caixa é servida pelo servidor: a loja só atualiza com ela fechada, mas
# o banco está em uso e cheio, que é o que a instalação do zero não prova.
Write-Host "── Instalando a versão nova por cima"
Instalar $Nova
if ((Copias-De-Antes).Count -ne 1) { throw "Faltou a cópia de antes de atualizar." }

# Inclui a cópia feita na versão anterior, que nasceu aberta a qualquer conta.
Conferir-Pastas-Fechadas
Etapa "depois"

# A restauração troca o conteúdo do banco, não as permissões.
Conferir-Pastas-Fechadas

# A volta, como o suporte faz: devolve o banco e instala a versão anterior.
Write-Host "── Voltando para a versão anterior"
$voltar = "$raiz\servidor\voltar-versao.js"
"1", "VOLTAR" | & "$raiz\node\node.exe" $voltar
if ($LASTEXITCODE -eq 0) { throw "Trocou o banco com o sistema no ar." }
Stop-Service ERPPDVServidor
"1", "VOLTAR" | & "$raiz\node\node.exe" $voltar
if ($LASTEXITCODE -ne 0) { Mostrar-Registros; throw "A volta falhou." }
Instalar $Anterior
Etapa "intacta"

# Desinstalar também não pode custar as vendas, nem pular a cópia de antes (ADR-0035).
Write-Host "── Desinstalando a versão anterior e instalando a nova"
Desinstalar
$deAntes = (Copias-De-Antes).Count
Instalar $Nova
if ((Copias-De-Antes).Count -ne $deAntes + 1) {
  throw "A versão nova mudou o banco sem a cópia de antes."
}
Conferir-Pastas-Fechadas
Etapa "reinstalada"

Write-Host "Atualizou, recusou sem cópia, restaurou e voltou para a versão anterior."
