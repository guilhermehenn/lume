#Requires -Version 5.1
# Padrão visual dos scripts do Lume no terminal: Windows (PowerShell 5.1 ou 7).
# A mesma interface existe para macOS e Linux em scripts/lib/ui.sh; o padrão está em docs/scripts.md.
#
# Uso, num script:
#   . (Join-Path $PSScriptRoot 'lib\ui.ps1')
#   Initialize-Ui -Name 'configurar-windows' -LogDir (Join-Path $Root 'scripts\logs')
#   Show-UiBanner 'Lume · configuração do ambiente' 'versão 1.4.0 · Windows 11'
#   Write-UiStep 'Git'; Write-UiOk 'git 2.47.1'
#   $code = Invoke-UiRun 'Dependências' 'uv' @('sync', '--locked')
#   Show-UiResult ok 'Ambiente pronto' @('Para abrir: iniciar-windows.bat')
#
# Variáveis que mudam o comportamento (defina antes do Initialize-Ui):
#   $script:UiAssumeYes = $true   responde "sim" às perguntas e não mostra menus
#   $script:UiVerbose = $true     mostra a saída dos comandos na tela (sempre vai para o log)
#   $script:UiNoColor = $true     sem cores (também com a variável de ambiente NO_COLOR)
#   $script:UiAscii = $true       só ASCII (também com a variável de ambiente UI_ASCII=1)
#
# O estado da biblioteca fica em variáveis do script que começam com "Ui" ($script:UiPalette,
# $script:UiGlyphs...). Não use esses nomes no seu script: no PowerShell, maiúsculas e minúsculas
# não contam, e uma variável do script com o mesmo nome apagaria a da biblioteca.
#
# Este arquivo é salvo em UTF-8 com BOM e CRLF: sem o BOM, o Windows PowerShell 5.1 lê os
# acentos errado. Os testes do projeto (test_scripts.py) conferem isso.

if (-not (Get-Variable -Name UiAssumeYes -Scope Script -ErrorAction SilentlyContinue)) { $script:UiAssumeYes = $false }
if (-not (Get-Variable -Name UiVerbose -Scope Script -ErrorAction SilentlyContinue)) { $script:UiVerbose = $false }
if (-not (Get-Variable -Name UiNoColor -Scope Script -ErrorAction SilentlyContinue)) { $script:UiNoColor = $false }
if (-not (Get-Variable -Name UiAscii -Scope Script -ErrorAction SilentlyContinue)) { $script:UiAscii = $false }

# ---------------------------------------------------------------- início

# -LogDir: um log novo por execução (Nome_data_hora.log). -LogFile: sempre o mesmo arquivo,
# reescrito a cada execução (scripts de uso diário, como o de abrir o app).
function Initialize-Ui {
    param([string]$Name, [string]$LogDir = '', [string]$LogFile = '')
    $script:UiName = $Name
    $script:UiLogFile = ''
    $script:UiLogWriter = $null
    $append = $true
    if ($LogFile) {
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $LogFile) | Out-Null
        $script:UiLogFile = $LogFile
        $append = $false
    }
    elseif ($LogDir) {
        New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
        $script:UiLogFile = Join-Path $LogDir ('{0}_{1}.log' -f $Name, (Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'))
    }
    if ($script:UiLogFile) {
        $script:UiLogWriter = New-Object System.IO.StreamWriter($script:UiLogFile, $append, (New-Object System.Text.UTF8Encoding($false)))
        $script:UiLogWriter.AutoFlush = $true
    }
    $script:UiStart = Get-Date
    $script:UiStep = 0
    $script:UiSteps = 0
    $script:UiCurrent = 'início'
    $script:UiWarnings = New-Object System.Collections.Generic.List[string]
    $script:UiSpinner = $null
    $script:UiLastOutput = @()
    # Cores e movimentos de cursor que os programas mandam (npm, vite): fora do log e da tela.
    $script:UiAnsi = New-Object System.Text.RegularExpressions.Regex ("$([char]27)\[[0-9;?]*[A-Za-z]")

    $script:UiTty = $true
    $script:UiInputTty = $true
    try { $script:UiTty = -not [Console]::IsOutputRedirected } catch { $script:UiTty = $false }
    try { $script:UiInputTty = -not [Console]::IsInputRedirected } catch { $script:UiInputTty = $false }
    $script:UiInteractive = $script:UiTty -and $script:UiInputTty -and -not $script:UiAssumeYes
    # Sem terminal (CI, redirecionado para arquivo), a saída dos comandos vai para a tela também.
    if (-not $script:UiTty) { $script:UiVerbose = $true }

    $script:UiColor = $true
    if ($env:NO_COLOR -or $script:UiNoColor) { $script:UiColor = $false }
    if ($env:FORCE_COLOR) { $script:UiColor = $true }

    # Papéis das cores (os mesmos no macOS e no Linux).
    $script:UiPalette = @{
        Brand = 'Yellow'; Accent = 'Cyan'; Ok = 'Green'; Warn = 'Yellow'; Err = 'Red'
        Dim = 'DarkGray'; Bold = 'White'; Text = ''
    }

    # Três conjuntos de símbolos: completo (Windows Terminal e VS Code), seguro para o console
    # clássico (fontes Consolas/Lucida, só caracteres WGL4) e só ASCII.
    $rich = ($env:WT_SESSION -or $env:TERM_PROGRAM -eq 'vscode')
    if ($script:UiAscii -or $env:UI_ASCII -eq '1') {
        $script:UiGlyphs = @{
            Ok = 'ok'; Warn = '!'; Err = 'x'; Info = '>'; Arrow = '->'; Dot = '*'; Brand = '*'; Ask = '?'
            H = '-'; V = '|'; TL = '+'; TR = '+'; BL = '+'; BR = '+'; Step = '|'; Full = '#'; Empty = '-'; Plus = '+'
            Frames = @('|', '/', '-', '\'); Ellipsis = '...'
        }
        $script:UiGlyphWidth = 2
    }
    elseif ($rich) {
        $script:UiGlyphs = @{
            Ok = [string][char]0x2713; Warn = '!'; Err = [string][char]0x2717; Info = [string][char]0x203A
            Arrow = [string][char]0x2192; Dot = [string][char]0x2022; Brand = [string][char]0x25CF; Ask = '?'
            H = [string][char]0x2500; V = [string][char]0x2502; TL = [string][char]0x256D; TR = [string][char]0x256E
            BL = [string][char]0x2570; BR = [string][char]0x256F; Step = [string][char]0x258D
            Full = [string][char]0x2501; Empty = [string][char]0x2500; Plus = '+'; Ellipsis = [string][char]0x2026
            Frames = @(0x280B, 0x2819, 0x2839, 0x2838, 0x283C, 0x2834, 0x2826, 0x2827, 0x2807, 0x280F | ForEach-Object { [string][char]$_ })
        }
        $script:UiGlyphWidth = 1
    }
    else {
        $script:UiGlyphs = @{
            Ok = [string][char]0x221A; Warn = '!'; Err = [string][char]0x00D7; Info = [string][char]0x203A
            Arrow = [string][char]0x2192; Dot = [string][char]0x2022; Brand = [string][char]0x25CF; Ask = '?'
            H = [string][char]0x2500; V = [string][char]0x2502; TL = [string][char]0x250C; TR = [string][char]0x2510
            BL = [string][char]0x2514; BR = [string][char]0x2518; Step = [string][char]0x258C
            Full = [string][char]0x2588; Empty = [string][char]0x2591; Plus = '+'; Ellipsis = '...'
            Frames = @('|', '/', '-', '\')
        }
        $script:UiGlyphWidth = 1
    }

    $cols = 80
    if ($script:UiTty) {
        try { $cols = [Console]::WindowWidth } catch { $cols = 80 }
    }
    $script:UiWidth = [Math]::Max(48, [Math]::Min(78, $cols - 2))
}

function Close-Ui {
    Stop-UiSpinner
    if ($null -ne $script:UiLogWriter) {
        try { $script:UiLogWriter.Dispose() } catch { }
        $script:UiLogWriter = $null
    }
}

# ---------------------------------------------------------------- texto

function Write-UiLog([string]$Text) {
    if ($null -eq $script:UiLogWriter) { return }
    $script:UiLogWriter.WriteLine(('[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Text))
}

function Write-UiRaw([string]$Text) {
    if ($null -ne $script:UiLogWriter) { $script:UiLogWriter.WriteLine($Text) }
}

# Um trecho de texto com cor (ou sem, conforme o terminal), sem quebrar a linha.
function Write-UiPart([string]$Text, [string]$Role = 'Text') {
    $color = $script:UiPalette[$Role]
    if ($script:UiColor -and $color) {
        Write-Host $Text -NoNewline -ForegroundColor $color
    }
    else {
        Write-Host $Text -NoNewline
    }
}

function Get-UiPadded([string]$Text, [int]$Width) {
    if ($Text.Length -ge $Width) { return $Text + ' ' }
    return $Text.PadRight($Width)
}

function Get-UiFit([string]$Text, [int]$Width) {
    if ($Text.Length -le $Width) { return $Text }
    $keep = $Width - $script:UiGlyphs.Ellipsis.Length
    return $script:UiGlyphs.Ellipsis + $Text.Substring($Text.Length - $keep)
}

# Quebra o texto nas palavras, na largura dada.
function Split-UiText([string]$Text, [int]$Width) {
    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($paragraph in ($Text -split "`r?`n")) {
        $line = ''
        foreach ($word in ($paragraph -split ' ')) {
            if ($line.Length -eq 0) { $line = $word }
            elseif (($line.Length + 1 + $word.Length) -le $Width) { $line = "$line $word" }
            else { $lines.Add($line); $line = $word }
        }
        $lines.Add($line)
    }
    return , $lines
}

# "    ✓ texto", com as linhas seguintes alinhadas ao texto
function Write-UiLine([string]$Role, [string]$Glyph, [string]$Text) {
    $indent = ' ' * ($Glyph.Length + 5)
    $first = $true
    foreach ($line in (Split-UiText $Text ($script:UiWidth - $Glyph.Length - 6))) {
        if ($first) {
            Write-UiPart '    '
            Write-UiPart $Glyph $Role
            Write-Host " $line"
            $first = $false
        }
        else {
            Write-Host "$indent$line"
        }
    }
}

function Write-UiOk([string]$Text) { Write-UiLog "ok: $Text"; Write-UiLine 'Ok' $script:UiGlyphs.Ok $Text }
function Write-UiInfo([string]$Text) { Write-UiLog $Text; Write-UiLine 'Dim' $script:UiGlyphs.Info $Text }
function Write-UiError([string]$Text) { Write-UiLog "erro: $Text"; Write-UiLine 'Err' $script:UiGlyphs.Err $Text }
function Write-UiWarn([string]$Text) {
    Write-UiLog "aviso: $Text"
    Write-UiLine 'Warn' $script:UiGlyphs.Warn $Text
    $script:UiWarnings.Add($Text)
}

# Par alinhado, sem símbolo: "  Projeto   C:\Projetos\lume"
function Write-UiKeyValue([string]$Key, [string]$Value) {
    Write-UiLog "${Key}: $Value"
    Write-UiPart '  '
    Write-UiPart (Get-UiPadded $Key 10) 'Dim'
    Write-Host $Value
}

function Write-UiTitle([string]$Text) {
    Write-UiLog "== $Text"
    Write-Host ''
    Write-UiPart '  '
    Write-UiPart $Text 'Bold'
    Write-Host ''
}

# ---------------------------------------------------------------- caixas

function Show-UiBox([string]$Role, [string]$Title, [string[]]$Lines) {
    $inner = $script:UiWidth - 6
    Write-UiPart '  '
    if ($Title) {
        $rest = [Math]::Max(1, $script:UiWidth - $Title.Length - 7)
        Write-UiPart ($script:UiGlyphs.TL + $script:UiGlyphs.H) $Role
        Write-UiPart ' '
        Write-UiPart $Title 'Bold'
        Write-UiPart ' '
        Write-UiPart (($script:UiGlyphs.H * $rest) + $script:UiGlyphs.TR) $Role
    }
    else {
        Write-UiPart ($script:UiGlyphs.TL + ($script:UiGlyphs.H * ($script:UiWidth - 4)) + $script:UiGlyphs.TR) $Role
    }
    Write-Host ''
    foreach ($text in $Lines) {
        foreach ($line in (Split-UiText $text $inner)) {
            Write-UiPart '  '
            Write-UiPart $script:UiGlyphs.V $Role
            Write-UiPart (' ' + $line.PadRight($inner) + ' ')
            Write-UiPart $script:UiGlyphs.V $Role
            Write-Host ''
        }
    }
    Write-UiPart '  '
    Write-UiPart ($script:UiGlyphs.BL + ($script:UiGlyphs.H * ($script:UiWidth - 4)) + $script:UiGlyphs.BR) $Role
    Write-Host ''
}

# Cabeçalho do script, com o símbolo da marca.
function Show-UiBanner([string]$Title, [string]$Subtitle) {
    Write-UiLog "$Title - $Subtitle"
    $inner = $script:UiWidth - 6
    Write-Host ''
    Write-UiPart ('  ' + $script:UiGlyphs.TL + ($script:UiGlyphs.H * ($script:UiWidth - 4)) + $script:UiGlyphs.TR) 'Dim'
    Write-Host ''
    Write-UiPart '  '
    Write-UiPart $script:UiGlyphs.V 'Dim'
    Write-UiPart ' '
    Write-UiPart $script:UiGlyphs.Brand 'Brand'
    Write-UiPart '  '
    Write-UiPart $Title 'Bold'
    Write-UiPart (' ' * [Math]::Max(1, $inner - $Title.Length - 3) + ' ')
    Write-UiPart $script:UiGlyphs.V 'Dim'
    Write-Host ''
    Write-UiPart '  '
    Write-UiPart $script:UiGlyphs.V 'Dim'
    Write-UiPart ((' ' + '   ' + $Subtitle).PadRight($inner + 1) + ' ') 'Dim'
    Write-UiPart $script:UiGlyphs.V 'Dim'
    Write-Host ''
    Write-UiPart ('  ' + $script:UiGlyphs.BL + ($script:UiGlyphs.H * ($script:UiWidth - 4)) + $script:UiGlyphs.BR) 'Dim'
    Write-Host ''
}

# ---------------------------------------------------------------- etapas

function Set-UiSteps([int]$Count) {
    $script:UiSteps = $Count
    $script:UiStep = 0
}

# "▍ 3/11  Título ······························ ━━━━━━──────"
function Write-UiStep([string]$Title) {
    $script:UiStep++
    $script:UiCurrent = $Title
    $total = [Math]::Max($script:UiSteps, $script:UiStep)
    Write-UiLog "== [$($script:UiStep)/$total] $Title"
    $cells = 12
    $filled = [int][Math]::Floor($script:UiStep * $cells / $total)
    $left = "$($script:UiGlyphs.Step) $($script:UiStep)/$total  $Title"
    $gap = [Math]::Max(2, $script:UiWidth - 2 - $left.Length - $cells)
    Write-Host ''
    Write-UiPart '  '
    Write-UiPart $script:UiGlyphs.Step 'Accent'
    Write-UiPart " $($script:UiStep)/$total  " 'Dim'
    Write-UiPart $Title 'Bold'
    Write-UiPart (' ' * $gap)
    Write-UiPart ($script:UiGlyphs.Full * $filled) 'Accent'
    Write-UiPart ($script:UiGlyphs.Empty * ($cells - $filled)) 'Dim'
    Write-Host ''
}

# ---------------------------------------------------------------- comandos

# Indicador girando com o tempo, numa linha só, enquanto o comando roda (outra thread desenha).
function Start-UiSpinner([string]$Text) {
    if (-not $script:UiTty) { return }
    $sync = [hashtable]::Synchronized(@{
            Stop = $false; Text = $Text; Frames = $script:UiGlyphs.Frames; Width = $script:UiWidth
            Color = $script:UiColor
        })
    $ps = [PowerShell]::Create()
    [void]$ps.AddScript({
            param($sync)
            $watch = [System.Diagnostics.Stopwatch]::StartNew()
            $i = 0
            try { [Console]::CursorVisible = $false } catch { }
            while (-not $sync.Stop) {
                $frame = $sync.Frames[$i % $sync.Frames.Count]
                $seconds = [int][Math]::Floor($watch.Elapsed.TotalSeconds)
                $label = " $($sync.Text) ${seconds}s"
                $room = $sync.Width - 6
                if ($label.Length -gt $room) { $label = $label.Substring(0, $room) }
                [Console]::Write("`r    ")
                if ($sync.Color) { [Console]::ForegroundColor = [ConsoleColor]::Cyan }
                [Console]::Write($frame)
                if ($sync.Color) { [Console]::ResetColor() }
                [Console]::Write($label.PadRight($room))
                Start-Sleep -Milliseconds 100
                $i++
            }
            [Console]::Write("`r" + (' ' * ($sync.Width + 1)) + "`r")
            try { [Console]::CursorVisible = $true } catch { }
        }).AddArgument($sync)
    $script:UiSpinner = @{ PowerShell = $ps; Handle = $ps.BeginInvoke(); Sync = $sync }
}

function Stop-UiSpinner {
    if ($null -eq $script:UiSpinner) { return }
    $spinner = $script:UiSpinner
    $script:UiSpinner = $null
    $spinner.Sync.Stop = $true
    try { [void]$spinner.PowerShell.EndInvoke($spinner.Handle) } catch { }
    $spinner.PowerShell.Dispose()
}

function Format-UiDuration([double]$Seconds) {
    $s = [int][Math]::Floor($Seconds)
    if ($s -ge 60) { return ('{0} min {1} s' -f [int][Math]::Floor($s / 60), ($s % 60)) }
    return "$s s"
}

function Get-UiElapsed { return Format-UiDuration ((Get-Date) - $script:UiStart).TotalSeconds }

# "✓ Descrição · 12 s" (o tempo só aparece a partir de 2 s)
function Write-UiDone([string]$Text, [double]$Seconds) {
    $took = ''
    if ($Seconds -ge 2) { $took = " $($script:UiGlyphs.Dot) $(Format-UiDuration $Seconds)" }
    Write-UiLog "ok: $Text$took"
    Write-UiPart '    '
    Write-UiPart $script:UiGlyphs.Ok 'Ok'
    Write-UiPart " $Text"
    Write-UiPart $took 'Dim'
    Write-Host ''
}

# Invoke-UiRun 'Descrição' programa @('argumentos')  ->  código de saída
# Roda o programa com a saída no log. No terminal, mostra um indicador girando com o tempo; com
# -Detalhes (ou sem terminal), mostra a saída também. Se falhar, mostra as últimas linhas.
# A saída fica em $script:UiLastOutput. Quem chama decide se o código é erro. Com -Quiet, não
# escreve a linha de concluído nem a de falha: quem chama mostra o resultado do seu jeito. Com
# -Silent, sem terminal (ou com -Detalhes) a saída vai só para o log, sem aparecer na tela.
function Invoke-UiRun {
    param(
        [Parameter(Mandatory = $true)][string]$Description,
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string[]]$ArgumentList = @(),
        [switch]$Quiet,
        [switch]$Silent
    )
    Write-UiLog "`$ $FilePath $($ArgumentList -join ' ')"
    $output = New-Object System.Collections.Generic.List[string]
    $started = Get-Date
    $code = 0
    $show = $script:UiVerbose -and -not $Silent
    if ($show) {
        Write-UiPart '    '
        Write-UiPart $script:UiGlyphs.Info 'Accent'
        Write-Host " $Description"
    }
    elseif (-not $script:UiVerbose) {
        Start-UiSpinner $Description
    }
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $FilePath @ArgumentList 2>&1 | ForEach-Object {
            $text = $script:UiAnsi.Replace("$_", '')
            $output.Add($text)
            Write-UiRaw $text
            if ($show) {
                Write-UiPart ('      ' + $script:UiGlyphs.V + ' ') 'Dim'
                Write-Host $text
            }
        }
        $code = $LASTEXITCODE
        if ($null -eq $code) { $code = 0 }
    }
    catch {
        $code = 1
        $output.Add($_.Exception.Message)
        Write-UiRaw $_.Exception.Message
    }
    finally {
        $ErrorActionPreference = $previous
        Stop-UiSpinner
    }
    $script:UiLastOutput = $output.ToArray()
    Write-UiLog "(código de saída $code)"
    if ($Quiet) { return [int]$code }
    if ($code -ne 0) {
        Write-UiError "${Description}: falhou (código $code)"
        if (-not $script:UiVerbose -and $output.Count -gt 0) {
            Write-UiPart '      Últimas linhas:' 'Dim'
            Write-Host ''
            $tail = $output | Where-Object { $_.Trim() } | Select-Object -Last 15
            foreach ($line in $tail) {
                $shown = $line
                if ($shown.Length -gt $script:UiWidth - 10) { $shown = $shown.Substring(0, $script:UiWidth - 10) }
                Write-UiPart ('      ' + $script:UiGlyphs.V + ' ') 'Dim'
                Write-Host $shown
            }
        }
    }
    else {
        Write-UiDone $Description ((Get-Date) - $started).TotalSeconds
    }
    return [int]$code
}

# Roda e devolve a saída (sem indicador nem linha de resultado): @{ Code; Text }
function Invoke-UiCapture {
    param([string]$FilePath, [string[]]$ArgumentList = @())
    Write-UiLog "`$ $FilePath $($ArgumentList -join ' ')"
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $text = ''
    $code = 0
    try {
        $text = (& $FilePath @ArgumentList 2>&1 | ForEach-Object { $script:UiAnsi.Replace("$_", '') } | Out-String)
        $code = $LASTEXITCODE
        if ($null -eq $code) { $code = 0 }
    }
    catch {
        $code = 1
        $text = $_.Exception.Message
    }
    finally {
        $ErrorActionPreference = $previous
    }
    if ($null -eq $text) { $text = '' }
    Write-UiRaw $text.TrimEnd()
    Write-UiLog "(código de saída $code)"
    return @{ Code = [int]$code; Text = $text.TrimEnd() }
}

# ---------------------------------------------------------------- perguntas

# Read-UiConfirm 'Pergunta' 's'  ->  $true para sim. Sem terminal: sim só com UiAssumeYes.
function Read-UiConfirm([string]$Question, [string]$Default = 'n') {
    if ($script:UiAssumeYes) {
        Write-UiLog "$Question -> sim (automático)"
        return $true
    }
    if (-not $script:UiInteractive) {
        Write-UiPart '    '
        Write-UiPart $script:UiGlyphs.Ask 'Accent'
        Write-UiPart " $Question "
        Write-UiPart 'não (ninguém para responder; use -Sim)' 'Dim'
        Write-Host ''
        Write-UiLog "$Question -> não (sem terminal)"
        return $false
    }
    $hint = 's/N'
    if ($Default -eq 's') { $hint = 'S/n' }
    while ($true) {
        Write-UiPart '    '
        Write-UiPart $script:UiGlyphs.Ask 'Accent'
        Write-UiPart " $Question "
        Write-UiPart "[$hint] " 'Dim'
        $answer = Read-Host
        if (-not $answer) { $answer = $Default }
        switch -Regex ($answer.Trim().ToLowerInvariant()) {
            '^(s|sim|y|yes)$' { Write-UiLog "$Question -> sim"; return $true }
            '^(n|n[aã]o|no)$' { Write-UiLog "$Question -> não"; return $false }
        }
        Write-UiPart '      Responda s (sim) ou n (não).' 'Dim'
        Write-Host ''
    }
}

# Read-UiText 'Pergunta' 'padrão'  ->  a resposta (Enter fica com o padrão).
# Sem terminal (ou com UiAssumeYes), fica o padrão.
function Read-UiText([string]$Question, [string]$Default = '') {
    if (-not $script:UiInteractive) {
        Write-UiLog "$Question -> $Default (padrão)"
        return $Default
    }
    Write-UiPart '    '
    Write-UiPart $script:UiGlyphs.Ask 'Accent'
    Write-Host " $Question"
    Write-UiPart '      '
    if ($Default) { Write-UiPart "[$Default] " 'Dim' }
    Write-UiPart "$($script:UiGlyphs.Info) "
    $answer = Read-Host
    if (-not $answer) { $answer = $Default }
    Write-UiLog "$Question -> $answer"
    return $answer
}

# Read-UiMenu 'Pergunta' '1' @('1|Título|descrição', ...)  ->  a escolha.
# Sem terminal (ou com UiAssumeYes), fica o padrão.
function Read-UiMenu([string]$Question, [string]$Default, [string[]]$Options) {
    if (-not $script:UiInteractive) { return $Default }
    Write-UiTitle $Question
    Write-Host ''
    $keys = @()
    foreach ($option in $Options) {
        $parts = $option.Split('|')
        $keys += $parts[0]
        Write-UiPart '    '
        Write-UiPart $parts[0] 'Accent'
        Write-UiPart '  '
        if ($parts[0] -eq $Default) {
            Write-UiPart (Get-UiPadded $parts[1] 15) 'Bold'
            Write-UiPart $parts[2]
            Write-UiPart " $($script:UiGlyphs.Dot) recomendado" 'Accent'
        }
        else {
            Write-UiPart (Get-UiPadded $parts[1] 15)
            Write-UiPart $parts[2] 'Dim'
        }
        Write-Host ''
    }
    while ($true) {
        Write-Host ''
        Write-UiPart "  Escolha [$Default] " 'Bold'
        Write-UiPart "$($script:UiGlyphs.Info) "
        $answer = Read-Host
        if (-not $answer) { $answer = $Default }
        $answer = $answer.Trim()
        if ($keys -contains $answer) {
            Write-UiLog "$Question -> $answer"
            return $answer
        }
        Write-UiPart '  Opção inválida. Digite um dos números da lista.' 'Dim'
        Write-Host ''
    }
}

# ---------------------------------------------------------------- resumo

# Linha do "O que vai acontecer". Ações: ok, install, update, run, ask, warn, skip.
function Write-UiPlanRow([string]$Action, [string]$Name, [string]$Detail) {
    $glyph = '-'
    $role = 'Dim'
    switch ($Action) {
        'ok' { $glyph = $script:UiGlyphs.Ok; $role = 'Ok' }
        'install' { $glyph = $script:UiGlyphs.Plus; $role = 'Accent' }
        'update' { $glyph = $script:UiGlyphs.Arrow; $role = 'Accent' }
        'run' { $glyph = $script:UiGlyphs.Dot; $role = 'Accent' }
        'ask' { $glyph = $script:UiGlyphs.Ask; $role = 'Accent' }
        'warn' { $glyph = $script:UiGlyphs.Warn; $role = 'Warn' }
    }
    Write-UiLog "plano: [$Action] $Name - $Detail"
    Write-UiPart '    '
    Write-UiPart (Get-UiPadded $glyph ($script:UiGlyphWidth + 1)) $role
    Write-UiPart (Get-UiPadded $Name 19)
    Write-UiPart $Detail 'Dim'
    Write-Host ''
}

# Linha da tabela do resumo.
function Write-UiRow([string]$Name, [string]$Value, [string]$Status, [string]$Role = 'Ok') {
    Write-UiLog "resumo: $Name | $Value | $Status"
    Write-UiPart ('    ' + (Get-UiPadded $Name 17) + (Get-UiPadded (Get-UiFit $Value 24) 26))
    Write-UiPart $Status $Role
    Write-Host ''
}

function Show-UiWarnings {
    if ($script:UiWarnings.Count -eq 0) { return }
    Write-Host ''
    Write-UiPart "  Avisos ($($script:UiWarnings.Count))" 'Warn'
    Write-Host ''
    foreach ($warning in $script:UiWarnings) { Write-UiLine 'Warn' $script:UiGlyphs.Warn $warning }
}

# A caixa final: ok, warn ou error.
function Show-UiResult([string]$Kind, [string]$Title, [string[]]$Lines) {
    $role = 'Err'
    $glyph = $script:UiGlyphs.Err
    if ($Kind -eq 'ok') { $role = 'Ok'; $glyph = $script:UiGlyphs.Ok }
    elseif ($Kind -eq 'warn') { $role = 'Warn'; $glyph = $script:UiGlyphs.Warn }
    Write-UiLog "== ${Title}: $($Lines -join ' ')"
    Write-Host ''
    Show-UiBox $role "$glyph $Title" $Lines
}

# Para com a caixa de erro, o que fazer e o log. Quem trata é o bloco principal do script
# (Invoke-UiMain), que reconhece esta falha e sai com o código 1.
function Stop-UiWithError([string]$Message, [string]$Hint = '') {
    Stop-UiSpinner
    Show-UiResult 'error' 'Não deu certo' @($Message)
    if ($Hint) {
        Write-UiPart '  O que fazer:' 'Bold'
        Write-Host ''
        Write-UiLine 'Accent' $script:UiGlyphs.Arrow $Hint
    }
    if ($script:UiLogFile) { Write-UiKeyValue 'Log' $script:UiLogFile }
    Write-Host ''
    throw 'LUME_UI_FAIL'
}

# Roda o bloco principal: erro inesperado vira a caixa de erro com a etapa; Ctrl+C restaura o
# cursor. Devolve o código de saída do script. Dentro do bloco, para sair antes do fim, use
# "return" (e, se for o caso, $script:UiExitCode = N), não "exit".
function Invoke-UiMain([scriptblock]$Main) {
    $script:UiExitCode = 0
    $exitCode = 0
    try {
        $null = & $Main
        $exitCode = $script:UiExitCode
    }
    catch {
        $exitCode = 1
        if ("$($_.Exception.Message)" -ne 'LUME_UI_FAIL') {
            Stop-UiSpinner
            Write-UiLog "$($_.Exception.Message) $($_.InvocationInfo.PositionMessage)"
            Show-UiResult 'error' 'Não deu certo' @("A etapa `"$($script:UiCurrent)`" falhou: $($_.Exception.Message)")
            Write-UiPart '  O que fazer:' 'Bold'
            Write-Host ''
            Write-UiLine 'Accent' $script:UiGlyphs.Arrow 'Veja as mensagens acima e o log; depois, rode de novo: o que já ficou pronto é mantido.'
            if ($script:UiLogFile) { Write-UiKeyValue 'Log' $script:UiLogFile }
            Write-Host ''
        }
    }
    finally {
        Stop-UiSpinner
        try { [Console]::CursorVisible = $true } catch { }
        Close-Ui
    }
    return $exitCode
}

# ---------------------------------------------------------------- versões

# Get-UiVersion 'texto com 1.2.3'  ->  [version] (ou $null)
function Get-UiVersion([string]$Text) {
    if ($Text -match '(\d+)\.(\d+)(\.(\d+))?') {
        if ($Matches[4]) { return [version]('{0}.{1}.{2}' -f $Matches[1], $Matches[2], $Matches[4]) }
        return [version]('{0}.{1}' -f $Matches[1], $Matches[2])
    }
    return $null
}

function Test-UiCommand([string]$Name) {
    return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

# ---------------------------------------------------------------- arquivos

function Write-UiFile {
    <#
        Grava o arquivo de uma vez: o texto vai para um temporário ao lado (ARQUIVO.ui-tmp) e só
        então troca de nome. Se a janela for fechada no meio, fica o arquivo antigo inteiro, nunca
        um pela metade. UTF-8 sem BOM (com -Bom, com BOM). Erro de gravação: exceção, e o arquivo
        antigo fica como estava.
    #>
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [AllowEmptyString()][string]$Value = '',
        [switch]$Bom
    )
    $full = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
    $tmp = "$full.ui-tmp"
    $encoding = New-Object System.Text.UTF8Encoding($Bom.IsPresent)
    try {
        [System.IO.File]::WriteAllText($tmp, $Value, $encoding)
        if ([System.IO.File]::Exists($full)) {
            # [NullString]::Value: um $null de verdade (o PowerShell trocaria $null por '').
            try { [System.IO.File]::Replace($tmp, $full, [NullString]::Value) }
            catch { [System.IO.File]::Copy($tmp, $full, $true) } # disco que não troca (FAT, rede)
        }
        else {
            [System.IO.File]::Move($tmp, $full)
        }
    }
    finally {
        if ([System.IO.File]::Exists($tmp)) {
            Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        }
    }
}
