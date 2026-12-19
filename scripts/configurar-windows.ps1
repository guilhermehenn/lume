#Requires -Version 5.1
<#
.SYNOPSIS
    Configura o ambiente do Lume no Windows 10 (1809+) ou 11, 64 bits.

.DESCRIPTION
    Instala o que faltar e prepara o projeto para rodar:
      - Git              pelo winget (fonte oficial)
      - uv               gerenciador do Python, pelo winget ou pelo instalador oficial da Astral
      - Python 3.13      pelo uv, separado de outros Pythons do computador
      - Node.js LTS      pelo winget (só para compilar a interface)
      - o projeto        interface, dependências, banco local + backup, testes e verificação
      - atalho           Lume, na Área de Trabalho (pergunta antes)

    Pode rodar quantas vezes quiser: o que já está pronto é mantido.
    Não altera configurações de segurança do Windows. A política de execução do PowerShell é
    liberada só para este processo (pelo .bat), não para o sistema.

.PARAMETER Modo
    completa (padrão), rapida (sem os testes), projeto (não instala programas) ou diagnostico
    (só confere; não muda nada). Sem -Modo e com alguém no terminal, aparece um menu.

.PARAMETER Sim
    Responde "sim" a tudo e não mostra o menu (para automação).

.PARAMETER InstalarVSCode
    Também instala o Visual Studio Code.

.PARAMETER PularTestes
    Não roda os testes automáticos.

.PARAMETER SemFerramentas
    Não instala programas; só prepara o projeto (precisa do uv).

.PARAMETER Atalho
    Cria o atalho na Área de Trabalho sem perguntar (-SemAtalho: não cria).

.PARAMETER Detalhes
    Mostra na tela a saída completa dos comandos.

.PARAMETER SemCor
    Sem cores (o mesmo que a variável de ambiente NO_COLOR).

.EXAMPLE
    configurar-windows.bat
    configurar-windows.bat -Modo rapida
    configurar-windows.bat -Diagnostico

.NOTES
    Este arquivo é salvo em UTF-8 com BOM e CRLF: sem o BOM, o Windows PowerShell 5.1 lê os
    acentos errado. Os testes do projeto (test_scripts.py) conferem isso.
#>
[CmdletBinding(PositionalBinding = $false)]
param(
    [ValidateSet('', 'completa', 'rapida', 'projeto', 'diagnostico')]
    [string]$Modo = '',
    [switch]$Rapida,
    [switch]$Diagnostico,
    [switch]$Sim,
    [switch]$InstalarVSCode,
    [switch]$PularTestes,
    [switch]$SemFerramentas,
    [switch]$Atalho,
    [switch]$SemAtalho,
    [switch]$Detalhes,
    [switch]$SemCor,
    [switch]$Ajuda,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Resto = @()
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$global:LASTEXITCODE = 0

try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONUNBUFFERED = '1'
$env:npm_config_update_notifier = 'false'
$env:npm_config_fund = 'false'

$usage = @'
Configura o ambiente do Lume no Windows 10 (1809+) ou 11, 64 bits.

Instala o que faltar (Git, uv, Python 3.13, Node.js LTS) e prepara o projeto: interface,
dependências, banco local + backup, testes e verificação final. Pode rodar quantas vezes quiser.

Uso:  configurar-windows.bat [opções]
  -Modo M           completa (padrão), rapida, projeto ou diagnostico
  -Rapida           o mesmo que -Modo rapida: sem os testes automáticos
  -Diagnostico      só confere o que há; não muda nada
  -SemFerramentas   não instala programas; só prepara o projeto (precisa do uv)
  -PularTestes      não roda os testes automáticos
  -Sim              responde "sim" a tudo e não mostra o menu (para automação)
  -Atalho           cria o atalho sem perguntar (-SemAtalho: não cria)
  -InstalarVSCode   também instala o Visual Studio Code
  -Detalhes         mostra na tela a saída completa dos comandos
  -SemCor           sem cores (o mesmo que NO_COLOR=1)
  -Ajuda            mostra esta ajuda
'@
if (@($Resto).Count -gt 0) {
    Write-Host "Opção desconhecida: $($Resto -join ' ')"
    Write-Host ''
    Write-Host $usage
    exit 2
}
if ($Ajuda) {
    Write-Host $usage
    exit 0
}

# ---------------------------------------------------------------------------
# Constantes e opções
# ---------------------------------------------------------------------------
$PythonVersion = '3.13'
$MinUvVersion = [version]'0.5.0'
$MinNodeMajor = 22
$MinFreeGB = 2

$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Backend = Join-Path $Root 'backend'
$Frontend = Join-Path $Root 'frontend'
$LogDir = Join-Path $Root 'scripts\logs'
$OpenHint = 'clique duas vezes em iniciar-windows.bat'

$script:UiAssumeYes = [bool]$Sim
$script:UiVerbose = [bool]$Detalhes
$script:UiNoColor = [bool]$SemCor
. (Join-Path $PSScriptRoot 'lib\ui.ps1')

$script:Tools = -not $SemFerramentas
$script:Tests = -not $PularTestes
$script:Diag = $false
$script:ModeSet = [bool]($SemFerramentas -or $PularTestes)
switch ($Modo) {
    'completa' { $script:Tools = $true; $script:Tests = $true; $script:ModeSet = $true }
    'rapida' { $script:Tools = $true; $script:Tests = $false; $script:ModeSet = $true }
    'projeto' { $script:Tools = $false; $script:ModeSet = $true }
    'diagnostico' { $script:Diag = $true; $script:ModeSet = $true }
}
if ($Rapida) { $script:Tests = $false; $script:ModeSet = $true }
if ($Diagnostico) { $script:Diag = $true; $script:ModeSet = $true }
$script:Shortcut = ''
if ($Atalho) { $script:Shortcut = 'yes' }
if ($SemAtalho) { $script:Shortcut = 'no' }

$script:Components = New-Object System.Collections.Generic.List[object]
$script:Pending = 0
$script:LumeVersion = '?'
$initFile = Join-Path $Backend 'app\__init__.py'
if ((Test-Path -LiteralPath $initFile) -and ((Get-Content -LiteralPath $initFile -Raw) -match '__version__ = "([^"]+)"')) {
    $script:LumeVersion = $Matches[1]
}
$script:Edition = 'Windows'
$script:Build = 0
$script:HasWinget = $false
$script:WingetVersion = ''
$script:GitVersion = $null
$script:UvVersion = $null
$script:NodeVersion = $null
$script:HasNpm = $false
$script:NpmPlanned = $false
$script:UvKind = 'kept'
$script:TestsFailed = $false

# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------
function Update-SessionPath {
    # Programas recém-instalados atualizam o PATH do registro, não o desta janela.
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
    $known = @(
        (Join-Path $env:USERPROFILE '.local\bin'),
        (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links'),
        (Join-Path $env:ProgramFiles 'nodejs'),
        (Join-Path $env:ProgramFiles 'Git\cmd')
    )
    foreach ($candidate in $known) {
        if ((Test-Path -LiteralPath $candidate) -and -not $parts.Contains($candidate)) {
            $parts.Add($candidate)
        }
    }
    $env:Path = [string]::Join(';', $parts)
}

# Saída curta de um programa (versões), sem ir para o log.
function Get-NativeOutput([string]$FilePath, [string[]]$ArgumentList = @()) {
    if (-not (Test-UiCommand $FilePath)) { return '' }
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $text = (& $FilePath @ArgumentList 2>$null | Out-String)
    }
    catch {
        $text = ''
    }
    finally {
        $ErrorActionPreference = $previous
    }
    if ($null -eq $text) { return '' }
    return $text.Trim()
}

function Test-Url([string]$Url) {
    try {
        Invoke-WebRequest -Uri $Url -Method Head -UseBasicParsing -TimeoutSec 20 | Out-Null
        return $true
    }
    catch {
        return $false
    }
}

function Invoke-Winget([string]$Verb, [string]$Id, [string]$Description) {
    $null = Invoke-UiRun $Description 'winget' @(
        $Verb, '--id', $Id, '--exact', '--source', 'winget',
        '--accept-package-agreements', '--accept-source-agreements', '--silent'
    )
    Update-SessionPath
}

function Get-NodeMajor {
    $version = Get-UiVersion (Get-NativeOutput 'node' @('--version'))
    if ($null -eq $version) { return 0 }
    return $version.Major
}

function Add-Component([string]$Name, [string]$Value, [string]$Kind, [string]$Label = '') {
    $script:Components.Add([pscustomobject]@{ Name = $Name; Value = $Value; Kind = $Kind; Label = $Label })
}

# Linha do plano; no diagnóstico, o que seria instalado ou atualizado vira pendência.
function Write-LumeRow([string]$Action, [string]$Name, [string]$Detail, [string]$DiagDetail = '') {
    if ($script:Diag) {
        if ($DiagDetail) { $Detail = $DiagDetail }
        if (@('run', 'ask') -contains $Action) { return }
        if (@('install', 'update', 'warn') -contains $Action) {
            $Action = 'warn'
            $script:Pending++
        }
    }
    Write-UiPlanRow $Action $Name $Detail
}

# Saída do app.cli com as marcas do padrão: "[ ok  ]" -> ✓, "[aviso]" -> !, "[falha]" -> ×.
function Write-LumeReport([string]$Text) {
    foreach ($raw in ($Text -split "`r?`n")) {
        $line = ($raw.Trim() -replace ':\s{2,}', ': ')
        if (-not $line) { continue }
        if ($line.StartsWith('[ ok  ] ')) { Write-UiOk $line.Substring(8) }
        elseif ($line.StartsWith('[aviso] ')) { Write-UiWarn $line.Substring(8) }
        elseif ($line.StartsWith('[falha] ')) { Write-UiError $line.Substring(8) }
        elseif ($line.StartsWith('[info ] ')) { Write-UiInfo $line.Substring(8) }
        else { Write-UiInfo $line }
    }
}

function Invoke-LumeCli([string[]]$CliArgs) {
    Push-Location -LiteralPath $Backend
    try {
        return Invoke-UiCapture 'uv' (@('run', '--frozen', 'python', '-m', 'app.cli') + $CliArgs)
    }
    finally {
        Pop-Location
    }
}

# ---------------------------------------------------------------------------
# Antes das etapas: sistema, modo, o que há e o plano
# ---------------------------------------------------------------------------
function Test-Preflight {
    if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') {
        Stop-UiWithError 'O PowerShell está em modo restrito (política da empresa).' 'Peça ao suporte de TI para liberar scripts do PowerShell para este usuário.'
    }
    $os = [Environment]::OSVersion.Version
    $script:Build = $os.Build
    if ($os.Major -lt 10 -or $os.Build -lt 17763) {
        Stop-UiWithError "Este Windows é antigo demais para o Lume (build $($os.Build))." 'É preciso o Windows 10 versão 1809 ou mais novo, ou o Windows 11.'
    }
    if (-not [Environment]::Is64BitOperatingSystem) {
        Stop-UiWithError 'Este Windows é de 32 bits.' 'O Lume precisa de um Windows de 64 bits.'
    }
    $script:Edition = 'Windows 10'
    if ($os.Build -ge 22000) { $script:Edition = 'Windows 11' }
}

function Read-Mode {
    if (-not $script:ModeSet) {
        $choice = Read-UiMenu 'Como você quer configurar?' '1' @(
            '1|Completa|instala o que faltar, testa e verifica',
            '2|Rápida|o mesmo, sem os testes automáticos',
            '3|Só o projeto|não instala programas (precisa do uv)',
            '4|Diagnóstico|só confere o que há; não muda nada',
            '0|Sair|'
        )
        switch ($choice) {
            '2' { $script:Tests = $false }
            '3' { $script:Tools = $false }
            '4' { $script:Diag = $true }
            '0' { return $false }
        }
    }
    $label = 'Completa'
    if ($script:Diag) { $label = 'Diagnóstico (só confere; não muda nada)' }
    elseif ($script:Tools -and -not $script:Tests) { $label = 'Rápida (sem os testes automáticos)' }
    elseif (-not $script:Tools -and $script:Tests) { $label = 'Só o projeto (não instala programas)' }
    elseif (-not $script:Tools) { $label = 'Só o projeto, sem os testes automáticos' }
    Write-Host ''
    Write-UiKeyValue 'Modo' $label
    return $true
}

function Get-Inventory {
    Update-SessionPath
    $script:HasWinget = Test-UiCommand 'winget'
    if ($script:HasWinget) { $script:WingetVersion = Get-NativeOutput 'winget' @('--version') }
    $script:GitVersion = Get-UiVersion (Get-NativeOutput 'git' @('--version'))
    $script:UvVersion = Get-UiVersion (Get-NativeOutput 'uv' @('--version'))
    $script:NodeVersion = Get-UiVersion (Get-NativeOutput 'node' @('--version'))
    $script:HasNpm = Test-UiCommand 'npm.cmd'
    $nodeOk = ($null -ne $script:NodeVersion) -and ($script:NodeVersion.Major -ge $MinNodeMajor) -and $script:HasNpm
    $script:NpmPlanned = $nodeOk -or ($script:Tools -and $script:HasWinget)
}

function Write-ToolsPlan {
    Write-LumeRow 'ok' 'Sistema' "$($script:Edition) · build $($script:Build) · $env:PROCESSOR_ARCHITECTURE"
    if ($script:HasWinget) {
        Write-LumeRow 'ok' 'winget' $script:WingetVersion
    }
    elseif ($script:Tools) {
        Write-LumeRow 'warn' 'winget' 'não encontrado: Git e Node.js ficam de fora (instale o "Instalador de Aplicativo" pela Microsoft Store)'
    }

    if ($null -ne $script:GitVersion) {
        Write-LumeRow 'ok' 'Git' "$($script:GitVersion)"
    }
    elseif ($script:Tools -and $script:HasWinget) {
        Write-LumeRow 'install' 'Git' 'pelo winget (pode pedir permissão de administrador)' 'não instalado'
    }
    else {
        Write-LumeRow 'warn' 'Git' 'não instalado (opcional; https://git-scm.com/download/win)'
    }

    if ($null -eq $script:UvVersion) {
        if (-not $script:Tools) { Write-LumeRow 'warn' 'uv' 'não instalado: este modo precisa dele' }
        elseif ($script:HasWinget) { Write-LumeRow 'install' 'uv' 'pelo winget' 'não instalado' }
        else { Write-LumeRow 'install' 'uv' 'instalador oficial (astral.sh)' 'não instalado' }
    }
    elseif ($script:UvVersion -lt $MinUvVersion) {
        Write-LumeRow 'update' 'uv' "$($script:UvVersion) $($script:UiGlyphs.Arrow) mais novo" "$($script:UvVersion): antigo (precisa do $MinUvVersion+)"
    }
    else {
        Write-LumeRow 'ok' 'uv' "$($script:UvVersion)"
    }

    $nodeOk = ($null -ne $script:NodeVersion) -and ($script:NodeVersion.Major -ge $MinNodeMajor) -and $script:HasNpm
    if ($nodeOk) {
        Write-LumeRow 'ok' 'Node.js' "$($script:NodeVersion) · npm $(Get-NativeOutput 'npm.cmd' @('--version'))"
    }
    elseif (-not $script:Tools) {
        Write-LumeRow 'skip' 'Node.js' 'não instalado; só serve para compilar a interface'
    }
    elseif ($script:HasWinget) {
        if ($null -ne $script:NodeVersion) {
            Write-LumeRow 'update' 'Node.js' "$($script:NodeVersion) $($script:UiGlyphs.Arrow) LTS pelo winget" "$($script:NodeVersion): antigo (precisa do $MinNodeMajor+)"
        }
        else {
            Write-LumeRow 'install' 'Node.js' 'LTS pelo winget (pode pedir permissão de administrador)' 'não instalado'
        }
    }
    else {
        Write-LumeRow 'warn' 'Node.js' 'sem winget: a interface pronta do pacote é usada'
    }

    if ($InstalarVSCode) {
        if (Test-UiCommand 'code') { Write-LumeRow 'ok' 'VS Code' 'já instalado' }
        elseif ($script:HasWinget) { Write-LumeRow 'install' 'VS Code' 'pelo winget' }
        else { Write-LumeRow 'warn' 'VS Code' 'sem winget: baixe em https://code.visualstudio.com' }
    }
}

# O código da interface está aqui (clone do repositório). O ZIP da página de versões traz a
# interface pronta (frontend\dist) e não traz o código dela (frontend\src): compilar ali falharia.
function Test-LumeFrontSource {
    (Test-Path -LiteralPath (Join-Path $Frontend 'package.json')) -and (Test-Path -LiteralPath (Join-Path $Frontend 'src'))
}

# Os testes automáticos estão aqui. O ZIP da página de versões não traz backend\tests: sem a
# pasta, o pytest sai com o código 5 e a configuração avisaria de uma falha que não existe.
function Test-LumeHasTests {
    Test-Path -LiteralPath (Join-Path $Backend 'tests')
}

function Write-ProjectPlan {
    $hasSource = Test-LumeFrontSource
    $hasDist = Test-Path -LiteralPath (Join-Path $Frontend 'dist\index.html')
    $detail = 'npm ci e compilação'
    if ($script:Tests) { $detail = 'npm ci, testes e compilação' }
    if (-not $hasSource) { Write-LumeRow 'ok' 'Interface' 'a que veio pronta no pacote' }
    elseif ($script:NpmPlanned) { Write-LumeRow 'run' 'Interface' $detail }
    elseif ($hasDist) { Write-LumeRow 'warn' 'Interface' 'sem npm: usa a que veio pronta no pacote' }
    else { Write-LumeRow 'warn' 'Interface' 'sem npm e sem interface pronta: a configuração vai parar' }
    Write-LumeRow 'run' "Python $PythonVersion" 'pelo uv, separado de outros Pythons'
    Write-LumeRow 'run' 'Dependências' 'versões travadas no uv.lock (backend\.venv)'
    Write-LumeRow 'run' 'Banco e backup' 'cria ou atualiza; seus dados são mantidos'
    if (-not $script:Tests) { Write-LumeRow 'skip' 'Testes' 'ficam de fora nesta execução' }
    elseif (-not (Test-LumeHasTests)) { Write-LumeRow 'skip' 'Testes' 'não vêm neste pacote' }
    else { Write-LumeRow 'run' 'Testes' 'back-end e interface' }
    Write-LumeRow 'run' 'Verificação final' 'Python, SQLite, pasta de dados, banco e backups'
}

function Show-Diagnosis {
    Write-UiTitle 'Ferramentas'
    Write-ToolsPlan
    Write-UiTitle 'Projeto'
    if (Test-Path -LiteralPath (Join-Path $Frontend 'dist\index.html')) {
        Write-LumeRow 'ok' 'Interface' 'compilada (frontend\dist)'
    }
    else {
        Write-LumeRow 'install' 'Interface' 'não compilada' 'não compilada; a configuração compila'
    }
    $hasVenv = Test-Path -LiteralPath (Join-Path $Backend '.venv')
    if ($hasVenv) { Write-LumeRow 'ok' 'Back-end' 'ambiente pronto (backend\.venv)' }
    else { Write-LumeRow 'install' 'Back-end' 'não configurado' 'não configurado; a configuração prepara' }
    if ($hasVenv -and (Test-UiCommand 'uv')) {
        Write-UiTitle 'Verificação'
        Push-Location -LiteralPath $Backend
        try { $result = Invoke-UiCapture 'uv' @('run', '--no-sync', 'python', '-m', 'app.cli', 'doctor') }
        finally { Pop-Location }
        Write-LumeReport $result.Text
        if ($result.Code -ne 0) { $script:Pending++ }
    }
    Show-UiWarnings
    $warnCount = $script:UiWarnings.Count
    if ($script:Pending -eq 0 -and $warnCount -eq 0) {
        Show-UiResult 'ok' 'Tudo certo' @("Nada a fazer. Para abrir o app: $OpenHint.")
    }
    elseif ($script:Pending -eq 0) {
        Show-UiResult 'ok' 'Tudo certo' @("Nenhuma pendência; $warnCount aviso(s) acima. Para abrir o app: $OpenHint.")
    }
    else {
        Show-UiResult 'warn' 'Diagnóstico concluído' @("$($script:Pending) pendência(s) e $warnCount aviso(s). A configuração resolve o que estiver ao alcance dela: configurar-windows.bat")
    }
    Write-UiKeyValue 'Log' $script:UiLogFile
    Write-Host ''
}

function Test-AppClosed {
    # Com o app aberto, o Windows trava os arquivos do backend\.venv e a configuração mexeria na
    # pasta de dados que ele usa. Uma falha aqui (ambiente antigo ou quebrado) não impede nada:
    # só o código 3 (app aberto) importa.
    if (-not (Test-Path -LiteralPath (Join-Path $Backend '.venv'))) { return }
    if (-not (Test-UiCommand 'uv')) { return }
    Push-Location -LiteralPath $Backend
    try { $result = Invoke-UiCapture 'uv' @('run', '--no-sync', 'python', '-m', 'app.cli', 'aberto') }
    finally { Pop-Location }
    if ($result.Code -eq 3) {
        Stop-UiWithError $result.Text.Trim() 'Feche a janela do Lume e rode a configuração de novo.'
    }
}

# ---------------------------------------------------------------------------
# Etapas
# ---------------------------------------------------------------------------
function Step-System {
    Write-UiStep 'Verificando o sistema'
    Write-UiOk "$($script:Edition) (build $($script:Build), $env:PROCESSOR_ARCHITECTURE)"

    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        Write-UiInfo 'Rodando como administrador. Não é necessário: o Windows pede permissão quando precisar.'
    }

    if (-not $script:Tools) {
        if ($null -ne $script:GitVersion) { Add-Component 'Git' "$($script:GitVersion)" 'kept' }
        else { Add-Component 'Git' '-' 'skip' 'não instalado' }
    }

    $drive = (Get-Item -LiteralPath $Root).PSDrive
    if ($null -ne $drive -and $null -ne $drive.Free) {
        $freeGB = [math]::Round($drive.Free / 1GB, 1)
        if ($freeGB -lt $MinFreeGB) {
            Write-UiWarn "Pouco espaço livre em ${drive}: ($freeGB GB). Recomendado: $MinFreeGB GB ou mais."
        }
        else {
            Write-UiOk "Espaço livre em ${drive}: $freeGB GB"
        }
    }

    if ($Root -match '(?i)onedrive|dropbox|google drive|icloud') {
        Write-UiWarn 'O projeto está numa pasta sincronizada com a nuvem. Funciona, mas a sincronização de .venv e node_modules deixa tudo lento. Prefira algo como C:\Projetos\lume.'
    }

    $longPaths = Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' -Name 'LongPathsEnabled' -ErrorAction SilentlyContinue
    $longPathsOn = ($null -ne $longPaths) -and ($longPaths.LongPathsEnabled -eq 1)
    if (-not $longPathsOn -and $Root.Length -gt 80) {
        Write-UiWarn "O caminho do projeto é longo ($($Root.Length) caracteres) e o Windows não está com caminhos longos ativados. Se der erro de caminho, mova o projeto para uma pasta mais curta."
    }

    if (Test-Url 'https://pypi.org/simple/') {
        Write-UiOk 'Internet ok (pypi.org)'
    }
    else {
        Stop-UiWithError 'Sem acesso a https://pypi.org.' 'Verifique a internet, o proxy ou o firewall e rode de novo.'
    }

    # Arquivos extraídos de um ZIP baixado ficam marcados como "vindos da internet".
    # Desbloqueia só os scripts deste projeto, para os próximos cliques não mostrarem alerta.
    Get-ChildItem -LiteralPath $Root -Recurse -Depth 2 -File -ErrorAction SilentlyContinue |
        Where-Object { @('.ps1', '.bat', '.cmd') -contains $_.Extension.ToLowerInvariant() } |
        Unblock-File -ErrorAction SilentlyContinue
}

function Step-Git {
    Write-UiStep 'Git'
    $kind = 'kept'
    if (-not (Test-UiCommand 'git') -and $script:HasWinget) {
        Write-UiInfo 'Pode aparecer uma janela pedindo permissão de administrador (UAC).'
        Invoke-Winget 'install' 'Git.Git' 'Git pelo winget'
        $kind = 'new'
    }
    $version = Get-UiVersion (Get-NativeOutput 'git' @('--version'))
    if ($null -ne $version) {
        Write-UiOk (Get-NativeOutput 'git' @('--version'))
        Add-Component 'Git' "$version" $kind
    }
    else {
        Write-UiWarn 'Git não instalado. Ele serve para versionar o código, não para rodar o app. Instale em https://git-scm.com/download/win e rode a configuração de novo.'
        Add-Component 'Git' '-' 'skip' 'não instalado'
    }
}

function Step-Uv {
    Write-UiStep 'uv (gerenciador do Python)'
    if (-not (Test-UiCommand 'uv')) {
        if (-not $script:Tools) {
            Stop-UiWithError 'O uv não está instalado, e o modo "Só o projeto" não instala programas.' 'Rode no modo completo (sem -SemFerramentas) ou instale o uv: https://docs.astral.sh/uv/'
        }
        if ($script:HasWinget) {
            Invoke-Winget 'install' 'astral-sh.uv' 'uv pelo winget'
        }
        if (-not (Test-UiCommand 'uv')) {
            $installer = Join-Path $env:TEMP ('uv-install-{0}.ps1' -f [guid]::NewGuid())
            try {
                Invoke-WebRequest -Uri 'https://astral.sh/uv/install.ps1' -OutFile $installer -UseBasicParsing
                $null = Invoke-UiRun 'uv pelo instalador oficial (astral.sh)' 'powershell.exe' @(
                    '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $installer
                )
            }
            catch {
                Write-UiError "Download do instalador do uv: $($_.Exception.Message)"
            }
            finally {
                Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
            }
            Update-SessionPath
        }
        $script:UvKind = 'new'
    }
    if (-not (Test-UiCommand 'uv')) {
        Stop-UiWithError 'O uv não ficou disponível nesta janela.' 'Feche esta janela, abra de novo e rode a configuração mais uma vez. Se persistir, instale o uv: https://docs.astral.sh/uv/'
    }

    $version = Get-UiVersion (Get-NativeOutput 'uv' @('--version'))
    if ($null -eq $version) { Stop-UiWithError 'Não foi possível ler a versão do uv.' 'Reinstale o uv (winget install astral-sh.uv) e rode de novo.' }
    if ($version -lt $MinUvVersion) {
        Write-UiInfo "uv $version é antigo (precisa do $MinUvVersion ou mais novo)."
        $code = 1
        if ($script:Tools) { $code = Invoke-UiRun 'Atualização do uv (uv self update)' 'uv' @('self', 'update') }
        if ($code -ne 0 -and $script:Tools -and $script:HasWinget) {
            Invoke-Winget 'upgrade' 'astral-sh.uv' 'Atualização do uv pelo winget'
        }
        $version = Get-UiVersion (Get-NativeOutput 'uv' @('--version'))
        if ($null -eq $version -or $version -lt $MinUvVersion) {
            Stop-UiWithError "É preciso o uv $MinUvVersion ou mais novo." 'Atualize com: winget upgrade astral-sh.uv (ou uv self update) e rode de novo.'
        }
        $script:UvKind = 'upd'
    }
    Write-UiOk "uv $version"
    Add-Component 'uv' "$version" $script:UvKind
}

function Step-Node {
    Write-UiStep 'Node.js LTS (para compilar a interface)'
    $major = Get-NodeMajor
    $kind = 'kept'
    if (($major -lt $MinNodeMajor -or -not (Test-UiCommand 'npm.cmd')) -and $script:HasWinget) {
        Write-UiInfo 'Pode aparecer uma janela pedindo permissão de administrador (UAC).'
        if ($major -gt 0) {
            Invoke-Winget 'upgrade' 'OpenJS.NodeJS.LTS' 'Node.js LTS pelo winget'
            $kind = 'upd'
        }
        else {
            Invoke-Winget 'install' 'OpenJS.NodeJS.LTS' 'Node.js LTS pelo winget'
            $kind = 'new'
        }
        $major = Get-NodeMajor
    }
    if ($major -ge $MinNodeMajor -and (Test-UiCommand 'npm.cmd')) {
        $nodeVersion = Get-UiVersion (Get-NativeOutput 'node' @('--version'))
        Write-UiOk "Node.js $nodeVersion, npm $(Get-NativeOutput 'npm.cmd' @('--version'))"
        Add-Component 'Node.js' "$nodeVersion" $kind
    }
    else {
        Write-UiWarn "Node.js $MinNodeMajor+ não encontrado. Ele só serve para compilar a interface: sem ele, o app usa a que veio pronta. Para instalar: https://nodejs.org (versão LTS)."
        Add-Component 'Node.js' '-' 'warn' 'não instalado'
    }
}

function Step-VSCode {
    Write-UiStep 'Visual Studio Code'
    if (-not (Test-UiCommand 'code') -and $script:HasWinget) {
        Invoke-Winget 'install' 'Microsoft.VisualStudioCode' 'Visual Studio Code pelo winget'
    }
    if (Test-UiCommand 'code') { Write-UiOk 'Visual Studio Code instalado' }
    else { Write-UiWarn 'Não consegui instalar o VS Code. Baixe em https://code.visualstudio.com' }
}

function Step-Frontend {
    Write-UiStep 'Interface (front-end)'
    if (-not (Test-LumeFrontSource)) {
        Restore-LumeDist
        if (-not (Test-Path -LiteralPath (Join-Path $Frontend 'dist\index.html'))) {
            Stop-UiWithError 'Este pacote veio sem a interface (frontend\dist).' 'Baixe o ZIP de novo na página de versões do Lume e extraia numa pasta vazia.'
        }
        Write-UiOk 'Este pacote traz a interface pronta.'
        Add-Component 'Interface' 'a que veio pronta' 'ok' 'pronta'
        return
    }
    $dist = Join-Path $Frontend 'dist'
    $fresh = Join-Path $Frontend 'dist.novo'
    # Sobras de uma configuração fechada no meio: a compilação pela metade vai embora e, se a
    # janela fechou bem na troca, a interface anterior volta para o lugar.
    if (Test-Path -LiteralPath $fresh) { Remove-Item -LiteralPath $fresh -Recurse -Force }
    Restore-LumeDist
    $hasDist = Test-Path -LiteralPath (Join-Path $dist 'index.html')
    if (-not (Test-UiCommand 'npm.cmd')) {
        if ($hasDist) {
            Write-UiWarn 'Sem o npm, a interface não foi compilada: o app usa a que veio pronta no pacote.'
            Add-Component 'Interface' 'a que veio pronta' 'warn'
            return
        }
        Stop-UiWithError 'Não há o npm nem uma interface já compilada.' 'Instale o Node.js LTS (o modo completo desta configuração instala) e rode de novo.'
    }

    # A compilação vai para dist.novo; a interface em uso (dist) só é trocada no fim, já completa.
    $ok = $true
    Push-Location -LiteralPath $Frontend
    try {
        if ((Invoke-UiRun 'Bibliotecas da interface (npm ci)' 'npm.cmd' @('ci', '--no-audit', '--no-fund')) -ne 0) { $ok = $false }
        if ($ok -and $script:Tests) {
            if ((Invoke-UiRun 'Testes da interface' 'npm.cmd' @('run', 'test:unit')) -ne 0) { $ok = $false }
        }
        if ($ok) {
            if ((Invoke-UiRun 'Compilação da interface' 'npm.cmd' @('run', 'build:dist-novo')) -ne 0) { $ok = $false }
        }
    }
    finally {
        Pop-Location
    }

    if ($ok -and -not (Test-Path -LiteralPath (Join-Path $fresh 'index.html'))) { $ok = $false }

    if ($ok) {
        Switch-LumeDist
        Add-Component 'Interface' 'frontend\dist' 'new' 'compilada agora'
        return
    }
    if (Test-Path -LiteralPath $fresh) { Remove-Item -LiteralPath $fresh -Recurse -Force -ErrorAction SilentlyContinue }
    if (-not $hasDist) {
        Stop-UiWithError 'Não foi possível compilar a interface.' 'Veja as últimas linhas acima e o log. Falhas de rede costumam passar rodando de novo.'
    }
    Write-UiWarn 'A compilação da interface falhou; mantive a que já estava pronta, e o app funciona normalmente.'
    Add-Component 'Interface' 'a que já estava pronta' 'warn'
}

# A interface compilada nova (dist.novo) entra no lugar da atual (dist) em duas trocas de nome,
# com a anterior guardada em dist.anterior até o fim. Fechar a janela em qualquer ponto deixa
# uma interface inteira: a nova, a atual, ou a anterior em dist.anterior (que Restore-LumeDist,
# o iniciar e o próprio app usam).
function Switch-LumeDist {
    $dist = Join-Path $Frontend 'dist'
    $old = Join-Path $Frontend 'dist.anterior'
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }
    if (Test-Path -LiteralPath $dist) { Move-Item -LiteralPath $dist -Destination $old }
    Move-Item -LiteralPath (Join-Path $Frontend 'dist.novo') -Destination $dist
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue }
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


function Step-Python {
    Write-UiStep "Python $PythonVersion"
    $kind = 'new'
    if (Get-NativeOutput 'uv' @('python', 'find', $PythonVersion)) { $kind = 'kept' }
    if ((Invoke-UiRun "Python $PythonVersion pelo uv (separado de outros Pythons)" 'uv' @('python', 'install', $PythonVersion)) -ne 0) {
        Stop-UiWithError "Não foi possível instalar o Python $PythonVersion." 'O uv baixa o Python do GitHub (github.com). Verifique a internet ou o proxy e rode de novo.'
    }
    $python = Get-NativeOutput 'uv' @('python', 'find', $PythonVersion)
    $version = $null
    if ($python) { $version = Get-UiVersion (Get-NativeOutput $python @('--version')) }
    if ($null -eq $version) { $version = $PythonVersion }
    Add-Component 'Python' "$version" $kind
}

function Step-Deps {
    Write-UiStep 'Dependências do back-end'
    Push-Location -LiteralPath $Backend
    try { $code = Invoke-UiRun 'Versões travadas no uv.lock (backend\.venv)' 'uv' @('sync', '--locked') }
    finally { Pop-Location }
    if ($code -ne 0) {
        Stop-UiWithError 'Não foi possível instalar as dependências do back-end.' 'Verifique a internet ou o proxy (o uv baixa de pypi.org). Se o erro falar do uv.lock, baixe o pacote de novo: ele pode ter vindo incompleto.'
    }
}

function Step-Data {
    Write-UiStep 'Banco de dados e backup'
    $result = Invoke-LumeCli @('setup')
    Write-LumeReport $result.Text
    if ($result.Code -eq 3) {
        Stop-UiWithError 'O Lume está aberto.' 'Feche a janela do Lume e rode a configuração de novo.'
    }
    elseif ($result.Code -ne 0) {
        Stop-UiWithError "Não foi possível preparar o banco de dados (código $($result.Code))." 'Veja a mensagem acima. Seus dados não foram apagados: a configuração nunca apaga a pasta de dados.'
    }
    $dataDir = 'pasta de dados'
    if ($result.Text -match 'Pasta de dados:\s*(.+)') { $dataDir = $Matches[1].Trim() }
    if ($env:LOCALAPPDATA -and $dataDir.StartsWith($env:LOCALAPPDATA)) {
        $dataDir = '%LOCALAPPDATA%' + $dataDir.Substring($env:LOCALAPPDATA.Length)
    }
    Add-Component 'Banco e backup' $dataDir 'ok' 'pronto'
}

# Um teste que falha não impede o app de funcionar: vira aviso, e a configuração vai até o fim.
function Step-Tests {
    Write-UiStep 'Testes automáticos'
    Push-Location -LiteralPath $Backend
    try { $code = Invoke-UiRun 'Testes do back-end (pytest)' 'uv' @('run', '--frozen', 'pytest') }
    finally { Pop-Location }
    $passed = ''
    $failed = ''
    foreach ($line in $script:UiLastOutput) {
        if ($line -match '(\d+) passed') { $passed = $Matches[1] }
        if ($line -match '(\d+) failed') { $failed = $Matches[1] }
    }
    if ($code -eq 0) {
        if (-not $passed) { $passed = 'todos' }
        Add-Component 'Testes' "$passed do back-end" 'ok' 'passaram'
        return
    }
    $script:TestsFailed = $true
    $what = 'Algum teste do back-end falhou'
    $value = 'com falha'
    if ($failed -eq '1') { $what = '1 teste do back-end falhou'; $value = '1 falhou' }
    elseif ($failed) { $what = "$failed testes do back-end falharam"; $value = "$failed falharam" }
    Write-UiWarn "$what. O app deve funcionar, mas mande o log para quem mantém o projeto: numa cópia limpa isso não deveria acontecer."
    Add-Component 'Testes' $value 'warn' 'veja os avisos'
}

function Step-Doctor {
    Write-UiStep 'Verificação final'
    $result = Invoke-LumeCli @('doctor')
    Write-LumeReport $result.Text
    if ($result.Code -ne 0) {
        Stop-UiWithError 'A verificação final encontrou problemas (marcados acima).' 'Corrija o que foi apontado e rode a configuração de novo. Se não souber o que fazer, mande o log para quem mantém o projeto.'
    }
}

# Atalho na Área de Trabalho, com o ícone do Lume. Chama o PowerShell direto (e não o .bat):
# assim, o Ctrl+C não pergunta "Deseja finalizar o arquivo em lotes?", e -Atalho espera um
# Enter antes de fechar a janela quando algo dá errado.
function Step-Shortcut {
    Write-UiStep 'Atalho na Área de Trabalho'
    try {
        $desktop = [Environment]::GetFolderPath('Desktop')
        $shell = New-Object -ComObject WScript.Shell
        $link = $shell.CreateShortcut((Join-Path $desktop 'Lume.lnk'))
        $link.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $link.Arguments = '-NoLogo -NoProfile -ExecutionPolicy Bypass -File "{0}" -Atalho' -f (Join-Path $Root 'scripts\iniciar-windows.ps1')
        $link.WorkingDirectory = $Root
        # Lume.ico tem os 14 tamanhos que o Windows usa (de 16 a 256 px, de 100% a 400% de escala).
        $icon = Join-Path $Root 'icones\windows\Lume.ico'
        if (-not (Test-Path -LiteralPath $icon)) { $icon = Join-Path $Frontend 'public\favicon.ico' }
        if (Test-Path -LiteralPath $icon) { $link.IconLocation = "$icon,0" }
        $link.Description = 'Lume: suas finanças, no seu computador'
        $link.Save()
        Write-UiOk 'Atalho criado: Lume, na Área de Trabalho'
        Write-UiInfo 'Se mover a pasta do projeto, rode a configuração de novo para atualizar o atalho.'
        Add-Component 'Atalho' 'Área de Trabalho' 'new' 'criado'
    }
    catch {
        Write-UiWarn "Não consegui criar o atalho na Área de Trabalho ($($_.Exception.Message)). Abra pelo iniciar-windows.bat."
    }
}

function Show-Summary {
    Write-UiTitle 'Resumo'
    foreach ($item in $script:Components) {
        $role = 'Ok'
        $glyph = $script:UiGlyphs.Ok
        $label = $item.Label
        switch ($item.Kind) {
            'kept' { if (-not $label) { $label = 'já estava' } }
            'new' { if (-not $label) { $label = 'instalado agora' } }
            'upd' { if (-not $label) { $label = 'atualizado' } }
            'warn' { $role = 'Warn'; $glyph = $script:UiGlyphs.Warn; if (-not $label) { $label = 'veja os avisos' } }
            'skip' { $role = 'Dim'; $glyph = '-'; if (-not $label) { $label = 'fora desta vez' } }
        }
        Write-UiRow $item.Name $item.Value "$glyph $label" $role
    }
    Show-UiWarnings
    $open = "$OpenHint."
    if ($script:Shortcut -eq 'yes') { $open = "$OpenHint (ou no atalho Lume, na Área de Trabalho)." }
    if ($script:TestsFailed) {
        Show-UiResult 'warn' 'Ambiente pronto, com avisos' @("Para abrir o app: $open", 'Algum teste automático falhou (veja os avisos): mande o log para quem mantém o projeto.', "Tempo: $(Get-UiElapsed).")
    }
    else {
        Show-UiResult 'ok' 'Ambiente pronto' @("Para abrir o app: $open", "Tempo: $(Get-UiElapsed).")
    }
    Write-UiKeyValue 'Log' $script:UiLogFile
    Write-Host ''
}

# ---------------------------------------------------------------------------
# Execução
# ---------------------------------------------------------------------------
Initialize-Ui -Name 'configurar-windows' -LogDir $LogDir
$exitCode = Invoke-UiMain {
    Show-UiBanner 'Lume · configuração do ambiente' "versão $($script:LumeVersion) · Windows (build $([Environment]::OSVersion.Version.Build), $env:PROCESSOR_ARCHITECTURE)"
    Write-UiKeyValue 'Projeto' $Root
    Write-UiKeyValue 'Log' $script:UiLogFile

    if (-not (Read-Mode)) { Write-Host ''; return }
    Test-Preflight
    Get-Inventory

    if ($script:Diag) {
        Show-Diagnosis
        return
    }

    if (-not $script:Shortcut) {
        $script:Shortcut = 'no'
        if ($script:UiInteractive) { $script:Shortcut = 'ask' }
    }

    Write-UiTitle 'O que vai acontecer'
    Write-ToolsPlan
    Write-ProjectPlan
    if ($script:Shortcut -eq 'yes') { Write-LumeRow 'install' 'Atalho' 'Lume, na Área de Trabalho' }
    if ($script:Shortcut -eq 'ask') {
        Write-LumeRow 'ask' 'Atalho' 'pergunto agora'
        Write-Host ''
        if (Read-UiConfirm 'Criar um atalho do Lume na Área de Trabalho?' 's') { $script:Shortcut = 'yes' }
        else { $script:Shortcut = 'no' }
    }
    if (-not $script:Tools -and -not (Test-UiCommand 'uv')) {
        Stop-UiWithError 'O modo "Só o projeto" precisa do uv, e ele não está instalado.' 'Rode no modo completo, que instala o uv, ou instale o uv antes: https://docs.astral.sh/uv/'
    }
    if ($script:UiInteractive) {
        Write-Host ''
        if (-not (Read-UiConfirm 'Começar?' 's')) {
            Write-Host ''
            Write-Host '  Nada foi alterado.'
            Write-Host ''
            return
        }
    }
    Test-AppClosed

    $steps = New-Object System.Collections.Generic.List[string]
    $steps.Add('Step-System')
    if ($script:Tools) { $steps.Add('Step-Git') }
    $steps.Add('Step-Uv')
    if ($script:Tools) { $steps.Add('Step-Node') }
    if ($script:Tools -and $InstalarVSCode) { $steps.Add('Step-VSCode') }
    foreach ($name in @('Step-Frontend', 'Step-Python', 'Step-Deps', 'Step-Data')) { $steps.Add($name) }
    # O atalho vem assim que o app pode abrir: um teste ou a verificação não o deixam de fora.
    if ($script:Shortcut -eq 'yes') { $steps.Add('Step-Shortcut') }
    if ($script:Tests -and (Test-LumeHasTests)) { $steps.Add('Step-Tests') }
    $steps.Add('Step-Doctor')

    Set-UiSteps $steps.Count
    foreach ($step in $steps) { & $step }
    Show-Summary
}
exit $exitCode
