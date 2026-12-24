# Prova da atualização: a loja vende na versão antiga, instala a nova por cima e
# restaura uma cópia. O que ela faz e confere pela tela está no `loja.ts`.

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

# A tela do caixa é servida pelo servidor: a loja só atualiza com ela fechada, mas
# o banco está em uso e cheio, que é o que a instalação do zero não prova.
Write-Host "── Instalando a versão nova por cima"
Instalar $Nova

# Inclui a cópia feita na versão anterior, que nasceu aberta a qualquer conta.
Conferir-Pastas-Fechadas
Etapa "depois"

# A restauração troca o conteúdo do banco, não as permissões.
Conferir-Pastas-Fechadas

Write-Host "Vendeu na versão anterior, atualizou, conferiu e restaurou."
