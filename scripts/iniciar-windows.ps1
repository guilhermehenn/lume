#Requires -Version 5.1
<#
.SYNOPSIS
    Abre o Lume no Windows: confere o ambiente, põe as bibliotecas em dia, sobe o app em
    http://lume.localhost e abre o navegador. A janela fica aberta enquanto o app roda.

.PARAMETER SemNavegador
    Não abre o navegador (o endereço aparece na janela).

.PARAMETER Porta
    Tenta abrir nesta porta (padrão: 8765, ou a próxima livre).

.PARAMETER Dev
    Recarrega o servidor ao salvar o código (para quem desenvolve).

.PARAMETER Detalhes
    Mostra na tela a saída completa das conferências.

.PARAMETER SemCor
    Sem cores (o mesmo que a variável de ambiente NO_COLOR).

.PARAMETER Atalho
    Usado pelo atalho da Área de Trabalho: num erro, espera um Enter antes de fechar a janela.

.EXAMPLE
    iniciar-windows.bat
    iniciar-windows.bat -SemNavegador -Porta 8770

.NOTES
    Este arquivo é salvo em UTF-8 com BOM e CRLF: sem o BOM, o Windows PowerShell 5.1 lê os
    acentos errado. Os testes do projeto (test_scripts.py) conferem isso.
    Não é um script "avançado" ([CmdletBinding()]) de propósito: as opções no formato do app
    (--dev, --no-browser, --port N) chegam em $args e continuam valendo.
    -Porta chega como texto e é conferido abaixo: num script simples, uma palavra solta
    ("iniciar-windows.bat xpto") vai para a primeira opção que recebe valor, e a conversão direta
    para número parava o script com um erro do PowerShell em vez de "Opção desconhecida".
#>
param(
    [switch]$SemNavegador,
    [string]$Porta = '',
    [switch]$Dev,
    [switch]$Detalhes,
    [switch]$SemCor,
    [switch]$Atalho,
    [switch]$Ajuda
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONUNBUFFERED = '1'

$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Backend = Join-Path $Root 'backend'
$Frontend = Join-Path $Root 'frontend'
$Configure = 'clique duas vezes em configurar-windows.bat'

$usage = @'
Abre o Lume no Windows: confere o ambiente, põe as bibliotecas em dia, sobe o app em
http://lume.localhost e abre o navegador. A janela fica aberta enquanto o app roda.

Uso:  iniciar-windows.bat [opções]
  -SemNavegador   não abre o navegador (o endereço aparece na janela)
  -Porta N        tenta abrir nesta porta (padrão: 8765, ou a próxima livre)
  -Dev            recarrega o servidor ao salvar o código (para quem desenvolve)
  -Detalhes       mostra na tela a saída completa das conferências
  -SemCor         sem cores (o mesmo que NO_COLOR=1)
  -Ajuda          mostra esta ajuda

Para encerrar: feche a janela ou aperte Ctrl+C.
'@

# As opções no formato do app (de antes desta versão) continuam valendo.
$extra = @($args)
$i = 0
while ($i -lt $extra.Count) {
    $arg = [string]$extra[$i]
    switch -Exact ($arg) {
        '--dev' { $Dev = $true }
        '--no-browser' { $SemNavegador = $true }
        '--port' {
            $i++
            $number = 0
            if ($i -ge $extra.Count -or -not [int]::TryParse([string]$extra[$i], [ref]$number) -or $number -lt 1) {
                Write-Host 'A opção --port precisa de um número de porta, por exemplo: -Porta 8770'
                Write-Host ''
                Write-Host $usage
                exit 2
            }
            $Porta = [string]$number
        }
        default {
            Write-Host "Opção desconhecida: $arg"
            Write-Host ''
            Write-Host $usage
            exit 2
        }
    }
    $i++
}
if ($Ajuda) {
    Write-Host $usage
    exit 0
}
$portNumber = 0
if ($Porta -ne '' -and (-not [int]::TryParse($Porta, [ref]$portNumber) -or $portNumber -lt 1 -or $portNumber -gt 65535)) {
    Write-Host "Opção desconhecida: $Porta"
    Write-Host ''
    Write-Host $usage
    exit 2
}

$appArgs = New-Object System.Collections.Generic.List[string]
if ($Dev) { $appArgs.Add('--dev') }
if ($SemNavegador) { $appArgs.Add('--no-browser') }
if ($portNumber -gt 0) { $appArgs.Add('--port'); $appArgs.Add([string]$portNumber) }
$appArgArray = $appArgs.ToArray()

# O app segue as mesmas escolhas de cor e de símbolos.
if ($SemCor) { $env:NO_COLOR = '1' }
$script:UiNoColor = [bool]$SemCor
$script:UiVerbose = [bool]$Detalhes
. (Join-Path $PSScriptRoot 'lib\ui.ps1')

function Update-SessionPath {
    # Programas instalados depois que esta janela abriu atualizam o PATH do registro, não o dela.
    $parts = New-Object System.Collections.Generic.List[string]
    $sources = @(
        [Environment]::GetEnvironmentVariable('Path', 'Machine'),
        [Environment]::GetEnvironmentVariable('Path', 'User'),
        $env:Path
    )
    foreach ($source in $sources) {
        if (-not $source) { continue }
        foreach ($entry in $source.Split(';')) {
            $clean = $entry.Trim()
            if ($clean -and -not $parts.Contains($clean)) { $parts.Add($clean) }
        }
    }
    foreach ($candidate in @((Join-Path $env:USERPROFILE '.local\bin'), (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links'))) {
        if ((Test-Path -LiteralPath $candidate) -and -not $parts.Contains($candidate)) { $parts.Add($candidate) }
    }
    $env:Path = [string]::Join(';', $parts)
}

# Sem frontend\dist, mas com a cópia anterior guardada (a janela fechou bem na troca da interface
# nova pela atual, na configuração): volta com ela.
function Restore-LumeDist {
    $dist = Join-Path $Frontend 'dist'
    $old = Join-Path $Frontend 'dist.anterior'
    if ((Test-Path -LiteralPath (Join-Path $old 'index.html')) -and -not (Test-Path -LiteralPath (Join-Path $dist 'index.html'))) {
        if (Test-Path -LiteralPath $dist) { Remove-Item -LiteralPath $dist -Recurse -Force }
        Move-Item -LiteralPath $old -Destination $dist
    }
    elseif ((Test-Path -LiteralPath (Join-Path $dist 'index.html')) -and (Test-Path -LiteralPath $old)) {
        Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Get-LumeVersion {
    $initFile = Join-Path $Backend 'app\__init__.py'
    if ((Test-Path -LiteralPath $initFile) -and ((Get-Content -LiteralPath $initFile -Raw) -match '__version__ = "([^"]+)"')) {
        return $Matches[1]
    }
    return '?'
}

# Um log só, reescrito a cada abertura (os registros do app ficam na pasta de dados).
Initialize-Ui -Name 'iniciar-windows' -LogFile (Join-Path $Root 'scripts\logs\iniciar-windows.log')
if ($script:UiGlyphs.Ok -eq 'ok') { $env:UI_ASCII = '1' }

$exitCode = Invoke-UiMain {
    Show-UiBanner 'Lume' "versão $(Get-LumeVersion) · suas finanças, com clareza"

    # Conferências rápidas: nada aqui abre o Python.
    Update-SessionPath
    if (-not (Test-UiCommand 'uv')) {
        Stop-UiWithError 'O uv não foi encontrado.' "Rode a configuração: $Configure."
    }
    if (-not (Test-Path -LiteralPath (Join-Path $Backend '.venv')) -or -not (Test-Path -LiteralPath (Join-Path $Backend 'uv.lock'))) {
        Stop-UiWithError 'O Lume ainda não foi configurado neste computador.' "Rode a configuração: $Configure."
    }
    $dist = Join-Path $Frontend 'dist\index.html'
    $interface = 'interface compilada'
    Restore-LumeDist
    if (-not (Test-Path -LiteralPath $dist)) {
        if (-not $Dev) {
            Stop-UiWithError 'A interface ainda não foi compilada (frontend\dist).' "Rode a configuração, que compila a interface: $Configure."
        }
        $interface = 'interface pelo npm run dev'
    }
    $uvVersion = ''
    try { $uvVersion = Get-UiVersion ((& uv --version) | Out-String) } catch { }
    Write-UiOk "Ambiente pronto: uv $uvVersion, back-end e $interface"

    # Num clone do Git, código da interface mais novo que a compilação: alguém atualizou e não
    # compilou. (No ZIP da versão, a interface já vem pronta.)
    $src = Join-Path $Frontend 'src'
    if (-not $Dev -and (Test-Path -LiteralPath $dist) -and (Test-Path -LiteralPath (Join-Path $Root '.git')) -and (Test-Path -LiteralPath $src)) {
        $built = (Get-Item -LiteralPath $dist).LastWriteTime
        $newer = Get-ChildItem -LiteralPath $src -Recurse -File -ErrorAction SilentlyContinue |
            Where-Object { $_.LastWriteTime -gt $built } | Select-Object -First 1
        if ($null -ne $newer) {
            Write-UiWarn 'O código da interface mudou depois da última compilação. Para ver as mudanças, rode a configuração de novo (configurar-windows.bat).'
        }
    }

    # Bibliotecas: depois de uma atualização, as que faltarem são instaladas aqui (precisa de
    # internet só nesse caso).
    Push-Location -LiteralPath $Backend
    try { $code = Invoke-UiRun 'Bibliotecas do back-end' 'uv' @('sync', '--frozen') }
    finally { Pop-Location }
    if ($code -ne 0) {
        Stop-UiWithError 'Não foi possível conferir as bibliotecas do back-end.' "Se você acabou de atualizar o Lume, conecte-se à internet e abra de novo, ou rode a configuração: $Configure."
    }
}

if ($exitCode -eq 0) {
    # O app continua a janela no mesmo padrão (app\core\terminal.py) e fica rodando até ela fechar.
    try { $Host.UI.RawUI.WindowTitle = 'Lume (aberto) - feche esta janela para encerrar' } catch { }
    Set-Location -LiteralPath $Backend
    $ErrorActionPreference = 'Continue'
    & uv run --frozen --no-sync python -m app @appArgArray
    $exitCode = $LASTEXITCODE
}

# Aberto pelo atalho, a janela fecha junto com o script: num erro, dá tempo de ler.
if ($Atalho -and $exitCode -ne 0) {
    Write-Host ''
    Write-Host '  Pressione Enter para fechar. ' -NoNewline
    try { [void][Console]::ReadLine() } catch { }
}
exit $exitCode
