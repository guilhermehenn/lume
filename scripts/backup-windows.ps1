#Requires -Version 5.1
<#
.SYNOPSIS
    Backup do Lume no Windows: uma cópia verificada de cada cofre e, se você quiser, um pacote
    .zip para guardar fora do computador. Pode rodar com o Lume aberto.

.PARAMETER Modo
    agora (padrão), pacote ou verificar. Sem -Modo e com alguém no terminal, aparece um menu.

.PARAMETER Pacote
    O backup e um .zip verificado para pendrive, HD externo ou pasta da nuvem.

.PARAMETER Destino
    Onde salvar o pacote (implica -Pacote).

.PARAMETER Verificar
    Só confere os backups que existem; não muda nada.

.PARAMETER Sim
    Sem menu e sem perguntas (para automação e agendamento).

.PARAMETER Detalhes
    Mostra na tela a saída completa dos comandos.

.PARAMETER SemCor
    Sem cores (o mesmo que a variável de ambiente NO_COLOR).

.EXAMPLE
    backup-windows.bat
    backup-windows.bat -Sim
    backup-windows.bat -Destino E:\

.NOTES
    Este arquivo é salvo em UTF-8 com BOM e CRLF: sem o BOM, o Windows PowerShell 5.1 lê os
    acentos errado. Os testes do projeto (test_scripts.py) conferem isso.
#>
[CmdletBinding(PositionalBinding = $false)]
param(
    [ValidateSet('', 'agora', 'pacote', 'verificar')]
    [string]$Modo = '',
    [switch]$Pacote,
    [string]$Destino = '',
    [switch]$Verificar,
    [switch]$Sim,
    [switch]$Detalhes,
    [switch]$SemCor,
    [switch]$Ajuda,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Resto = @()
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONUNBUFFERED = '1'

$usage = @'
Backup do Lume no Windows: uma cópia verificada de cada cofre e, se você quiser, um pacote .zip
para guardar fora do computador. Pode rodar com o Lume aberto.

Uso:  backup-windows.bat [opções]
  -Modo M          agora (padrão), pacote ou verificar; sem -Modo, aparece um menu
  -Pacote          o backup e um .zip verificado para pendrive, HD externo ou nuvem
  -Destino PASTA   onde salvar o pacote (implica -Pacote)
  -Verificar       só confere os backups que existem; não muda nada
  -Sim             sem menu e sem perguntas (para automação e agendamento)
  -Detalhes        mostra na tela a saída completa dos comandos
  -SemCor          sem cores (o mesmo que NO_COLOR=1)
  -Ajuda           mostra esta ajuda

Exemplos:  backup-windows.bat -Sim
           backup-windows.bat -Destino E:\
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

$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Backend = Join-Path $Root 'backend'
$LogDir = Join-Path $Root 'scripts\logs'
$Configure = 'clique duas vezes em configurar-windows.bat'

$script:Mode = $Modo
if ($Pacote) { $script:Mode = 'pacote' }
if ($Verificar) { $script:Mode = 'verificar' }
if ($Destino -and -not $script:Mode) { $script:Mode = 'pacote' }
$script:Dest = $Destino
$script:Components = New-Object System.Collections.Generic.List[object]

$script:UiAssumeYes = [bool]$Sim
$script:UiVerbose = [bool]$Detalhes
$script:UiNoColor = [bool]$SemCor
. (Join-Path $PSScriptRoot 'lib\ui.ps1')

# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------
function Update-SessionPath {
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

function Get-LumeVersion {
    $initFile = Join-Path $Backend 'app\__init__.py'
    if ((Test-Path -LiteralPath $initFile) -and ((Get-Content -LiteralPath $initFile -Raw) -match '__version__ = "([^"]+)"')) {
        return $Matches[1]
    }
    return '?'
}

# O caminho como a pessoa reconhece: %LOCALAPPDATA% no lugar da pasta local do usuário.
function Get-ShortPath([string]$Path) {
    if ($env:LOCALAPPDATA -and $Path.StartsWith($env:LOCALAPPDATA)) {
        return '%LOCALAPPDATA%' + $Path.Substring($env:LOCALAPPDATA.Length)
    }
    return $Path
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

# Roda um comando do app.cli com o indicador e mostra as linhas dele no padrão. A saída fica em
# $script:CliOutput; devolve o código do comando.
function Invoke-LumeCli([string]$Description, [string[]]$CliArgs) {
    Push-Location -LiteralPath $Backend
    try {
        $code = Invoke-UiRun $Description 'uv' (@('run', '--frozen', '--no-sync', 'python', '-m', 'app.cli') + $CliArgs) -Quiet -Silent:(-not $Detalhes)
    }
    finally {
        Pop-Location
    }
    $script:CliOutput = [string]::Join("`n", $script:UiLastOutput)
    # Com -Detalhes, as linhas já apareceram como o comando as escreveu.
    if (-not $Detalhes) { Write-LumeReport $script:CliOutput }
    return $code
}

function Add-Component([string]$Name, [string]$Value, [string]$Kind, [string]$Label) {
    $script:Components.Add([pscustomobject]@{ Name = $Name; Value = $Value; Kind = $Kind; Label = $Label })
}

function Show-Components {
    Write-UiTitle 'Resumo'
    foreach ($item in $script:Components) {
        if ($item.Kind -eq 'warn') { Write-UiRow $item.Name $item.Value "$($script:UiGlyphs.Warn) $($item.Label)" 'Warn' }
        else { Write-UiRow $item.Name $item.Value "$($script:UiGlyphs.Ok) $($item.Label)" 'Ok' }
    }
}

# ---------------------------------------------------------------------------
# Execução
# ---------------------------------------------------------------------------
Initialize-Ui -Name 'backup-windows' -LogDir $LogDir
$exitCode = Invoke-UiMain {
    $build = [Environment]::OSVersion.Version.Build
    $edition = 'Windows 10'
    if ($build -ge 22000) { $edition = 'Windows 11' }
    Show-UiBanner 'Lume · backup' "versão $(Get-LumeVersion) · $edition"
    Write-UiKeyValue 'Log' $script:UiLogFile

    Update-SessionPath
    if (-not (Test-UiCommand 'uv')) {
        Stop-UiWithError 'O uv não foi encontrado.' "Rode a configuração: $Configure."
    }
    if (-not (Test-Path -LiteralPath (Join-Path $Backend '.venv'))) {
        Stop-UiWithError 'O Lume ainda não foi configurado neste computador.' "Rode a configuração: $Configure."
    }

    # Onde estão os dados, os backups e a cópia extra (o app.cli info só lê).
    Push-Location -LiteralPath $Backend
    try { $info = Invoke-UiCapture 'uv' @('run', '--frozen', '--no-sync', 'python', '-m', 'app.cli', 'info') }
    finally { Pop-Location }
    $dataDir = ''
    $backupsDir = ''
    $extra = ''
    $retention = ''
    if ($info.Text -match 'Pasta de dados:\s*(.+)') { $dataDir = $Matches[1].Trim() }
    if ($info.Text -match 'Backups:\s*(.+)') { $backupsDir = $Matches[1].Trim() }
    if ($info.Text -match 'Cópia extra:\s*(.+)') { $extra = $Matches[1].Trim() }
    if ($info.Text -match 'Retenção:\s*(.+)') { $retention = $Matches[1].Trim() }
    if ($extra -eq 'desativada') { $extra = '' }
    if ($info.Code -ne 0 -or -not $dataDir) {
        $last = @($info.Text -split "`r?`n" | Where-Object { $_.Trim() }) | Select-Object -Last 1
        Stop-UiWithError "Não consegui ler a configuração do Lume: $last" "Confira o arquivo .env da pasta backend ou rode a configuração de novo: $Configure."
    }
    if (-not $backupsDir) { $backupsDir = Join-Path $dataDir 'backups' }
    Write-UiKeyValue 'Dados' (Get-ShortPath $dataDir)
    $vaultsDir = Join-Path $dataDir 'cofres'
    $vaults = 0
    if (Test-Path -LiteralPath $vaultsDir) { $vaults = @(Get-ChildItem -LiteralPath $vaultsDir -Filter '*.db' -File).Count }
    $vaultText = "$vaults cofres"
    if ($vaults -eq 1) { $vaultText = '1 cofre' }

    if (-not $script:Mode) {
        $choice = Read-UiMenu 'O que você quer fazer?' '1' @(
            '1|Backup agora|uma cópia verificada de cada cofre',
            '2|Pacote|o backup e um .zip para pendrive, HD ou nuvem',
            '3|Verificar|confere os backups; não muda nada',
            '0|Sair|'
        )
        switch ($choice) {
            '1' { $script:Mode = 'agora' }
            '2' { $script:Mode = 'pacote' }
            '3' { $script:Mode = 'verificar' }
            default { Write-Host ''; return }
        }
    }
    Write-Host ''
    switch ($script:Mode) {
        'agora' { Write-UiKeyValue 'Modo' 'Backup agora' }
        'pacote' { Write-UiKeyValue 'Modo' 'Pacote para fora do computador' }
        default { Write-UiKeyValue 'Modo' 'Verificar (só confere; não muda nada)' }
    }

    if ($script:Mode -eq 'verificar') {
        Write-UiTitle 'Backups'
        $code = Invoke-LumeCli 'Conferindo os backups' @('verificar-backups')
        Show-UiWarnings
        if ($code -ne 0) {
            Show-UiResult 'error' 'Há backup com problema' @('O backup mais recente de algum cofre não passou na verificação (marcado acima). Faça um backup agora: backup-windows.bat -Modo agora', 'Se o problema continuar, mande o log para quem mantém o projeto.')
            $script:UiExitCode = 1
        }
        elseif ($script:UiWarnings.Count -gt 0) {
            Show-UiResult 'warn' 'Backups com avisos' @('Veja os avisos acima. Um backup agora resolve os que dizem respeito à idade das cópias.')
        }
        else {
            Show-UiResult 'ok' 'Backups em dia' @("Cada cofre tem cópias recentes e íntegras em $(Get-ShortPath $backupsDir).")
        }
        Write-UiKeyValue 'Log' $script:UiLogFile
        Write-Host ''
        return
    }

    if ($script:Mode -eq 'pacote' -and -not $script:Dest) {
        $suggestion = $extra
        if (-not $suggestion -or -not (Test-Path -LiteralPath $suggestion)) { $suggestion = [Environment]::GetFolderPath('MyDocuments') }
        if ($script:UiInteractive) { Write-Host '' }
        $script:Dest = Read-UiText 'Onde salvar o pacote? (um pendrive, um HD externo ou uma pasta da nuvem)' $suggestion
    }

    Write-UiTitle 'O que vai acontecer'
    if ($vaults -eq 0) { Write-UiPlanRow 'warn' 'Cofres' 'ainda não há cofres: crie o primeiro no Lume' }
    else { Write-UiPlanRow 'run' 'Cofres' "${vaultText}: uma cópia verificada de cada (pode ser com o Lume aberto)" }
    $where = Get-ShortPath $backupsDir
    if ($retention) { $where = "$where (guarda $retention)" }
    Write-UiPlanRow 'run' 'Onde' $where
    if ($extra) { Write-UiPlanRow 'run' 'Cópia extra' "também em $extra" }
    if ($script:Mode -eq 'pacote') {
        Write-UiPlanRow 'install' 'Pacote .zip' "em $($script:Dest), conferido depois de gravado"
        Write-UiPlanRow 'warn' 'Atenção' 'o pacote não é criptografado: guarde-o num lugar só seu'
    }
    Write-UiPlanRow 'run' 'Verificação' 'integridade de cada cópia e a data da mais recente'
    if ($script:UiInteractive) {
        Write-Host ''
        if (-not (Read-UiConfirm 'Começar?' 's')) {
            Write-Host ''
            Write-Host '  Nada foi alterado.'
            Write-Host ''
            return
        }
    }

    $steps = 2
    if ($script:Mode -eq 'pacote') { $steps = 3 }
    Set-UiSteps $steps

    Write-UiStep 'Backup de cada cofre'
    $backupCode = Invoke-LumeCli 'Cópias verificadas' @('backup', '--todos')
    if ($backupCode -eq 0) { Add-Component 'Cofres' $vaultText 'ok' 'copiados' }
    else { Add-Component 'Cofres' $vaultText 'warn' 'algum ficou sem cópia' }

    $packageCode = 0
    $packagePath = ''
    if ($script:Mode -eq 'pacote') {
        Write-UiStep 'Pacote para fora do computador'
        $packageCode = Invoke-LumeCli 'Pacote .zip (cópia, compressão e conferência)' @('pacote', '--destino', $script:Dest)
        $packageSize = ''
        foreach ($line in ($script:CliOutput -split "`r?`n")) {
            if ($line -match '\[ ok  \] Pacote salvo: (.+) \(([^)]*)\)\s*$') {
                $packagePath = $Matches[1]
                $packageSize = $Matches[2]
            }
        }
        if (-not $packagePath) {
            Stop-UiWithError 'O pacote não foi criado.' 'Veja o motivo acima. Confira se a pasta existe, se há espaço e se o pendrive ou o HD está conectado, e rode de novo.'
        }
        Add-Component 'Pacote' "$(Split-Path -Leaf $packagePath) ($packageSize)" 'new' 'salvo'
    }

    Write-UiStep 'Verificação'
    $checkCode = Invoke-LumeCli 'Conferindo os backups' @('verificar-backups')
    if ($checkCode -eq 0) { Add-Component 'Verificação' 'cópias conferidas' 'ok' 'íntegras' }
    else { Add-Component 'Verificação' 'cópias conferidas' 'warn' 'veja os avisos' }

    Show-Components
    Show-UiWarnings
    $whereText = "As cópias ficam em $(Get-ShortPath $backupsDir)."
    $elapsed = "Tempo: $(Get-UiElapsed)."
    if ($backupCode -ne 0 -or $packageCode -ne 0 -or $checkCode -ne 0) {
        $lines = @('Algum cofre ficou de fora ou não passou na verificação (marcado acima).')
        if ($packagePath) { $lines += "Pacote: $packagePath" } else { $lines += $whereText }
        $lines += @('Rode de novo; se a falha continuar, mande o log para quem mantém o projeto.', $elapsed)
        Show-UiResult 'warn' 'Backup feito, com falhas' $lines
    }
    elseif ($packagePath) {
        Show-UiResult 'ok' 'Backup feito' @("Pacote: $packagePath", 'Guarde-o num lugar só seu: ele não é criptografado. Para restaurar, veja o LEIA-ME.txt dentro dele.', $whereText, $elapsed)
    }
    else {
        Show-UiResult 'ok' 'Backup feito' @($whereText, 'Para ter uma cópia fora do computador, rode de novo e escolha Pacote.', $elapsed)
    }
    Write-UiKeyValue 'Log' $script:UiLogFile
    Write-Host ''
}
exit $exitCode
