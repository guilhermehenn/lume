# Scripts de terminal: o padrão

Como os scripts do Lume conversam com quem os roda: a aparência, as perguntas, o progresso, os
erros e os arquivos. Todo script novo segue este padrão, usando as bibliotecas de `scripts/lib/`:

| Biblioteca | Para | Sistemas |
|---|---|---|
| `scripts/lib/ui.sh` | a aparência e as interações (genérica, serve para qualquer script) | macOS e Linux (bash 3.2+) |
| `scripts/lib/ui.ps1` | a mesma coisa, com a mesma API | Windows (PowerShell 5.1 e 7) |
| `scripts/lib/lume.sh` | as etapas do Lume comuns ao macOS e ao Linux (opções, modos, plano, projeto, resumo, abrir o app) | macOS e Linux |
| `backend/app/core/terminal.py` | o mesmo padrão para o que o próprio app escreve na janela (abertura, registros, encerramento) | todos (Python) |

O que cada sistema precisa está em [Requisitos](requisitos.md).

## Sumário

- [Princípios](#princípios)
- [Anatomia de uma execução](#anatomia-de-uma-execução)
- [Variante curta: uso diário](#variante-curta-uso-diário)
- [Elementos](#elementos)
- [Cores e símbolos](#cores-e-símbolos)
- [Terminal, CI e acessibilidade](#terminal-ci-e-acessibilidade)
- [Opções e códigos de saída](#opções-e-códigos-de-saída)
- [Arquivos](#arquivos)
- [API](#api)
- [Criar um script novo](#criar-um-script-novo)
- [Antes de publicar](#antes-de-publicar)

## Princípios

1. **Diga o que vai acontecer antes de fazer.** Depois do menu, o plano lista cada componente e o
   que acontece com ele (já está pronto, instala, atualiza, roda, fica de fora).
2. **Pergunte tudo no começo; depois, deixe rodar.** Modo, Homebrew, atalho e "Começar?" vêm
   antes da primeira etapa, para a pessoa poder sair de perto.
3. **Uma linha por coisa; o detalhe vai para o log.** Comandos longos mostram um indicador com o
   tempo, e a saída deles fica no log. Só em caso de erro aparecem as últimas linhas.
4. **Todo erro diz o que fazer.** A caixa de erro tem a causa, uma ação concreta e o caminho do log.
5. **Funciona em qualquer terminal.** Sem cor, sem Unicode, sem ninguém para responder (CI) ou
   com a saída num arquivo, o script continua legível e correto.
6. **Pode rodar de novo, e pode ser interrompido.** O que já está pronto é mantido; Ctrl+C para o
   comando em andamento e não deixa nada pela metade que uma nova execução não acerte. Vale também
   para a janela fechada de repente: todo arquivo que o script grava fora do log (perfil do
   shell, atalho, configuração) vai por `ui_write_file`/`Write-UiFile`, que troca o arquivo
   inteiro de uma vez, e o que o script monta (uma interface compilada, uma pasta de programa) é
   montado ao lado e só troca de lugar pronto, com a versão anterior guardada até o fim.
7. **Português claro.** Frases curtas, voz ativa, sem jargão quando houver palavra comum; nomes de
   programas e versões como aparecem para a pessoa (`uv 0.9.5`, `Node.js 24.11.1`).

## Anatomia de uma execução

```text
  ╭──────────────────────────────────────────────────────────────────────────╮
  │ ●  Lume · configuração do ambiente                                       │   banner
  │    versão 1.4.0 · Ubuntu 24.04.5 LTS (x86_64)                            │
  ╰──────────────────────────────────────────────────────────────────────────╯
  Projeto   /home/ana/Projetos/lume                                              pares
  Log       /home/ana/Projetos/lume/scripts/logs/configurar-linux_….log

  Como você quer configurar?                                                     menu

    1  Completa       instala o que faltar, testa e verifica · recomendado
    2  Rápida         o mesmo, sem os testes automáticos
    3  Só o projeto   não instala programas (precisa do uv)
    4  Diagnóstico    só confere o que há; não muda nada
    0  Sair

  Escolha [1] › 1

  Modo      Completa

  O que vai acontecer                                                            plano
    ✓ Sistema            Ubuntu 24.04.5 LTS · x86_64 · glibc 2.39
    ✓ Programas          git, curl e tar já instalados
    + uv                 instalador oficial (astral.sh), em ~/.local/bin
    → Node.js            18.19.1 → LTS do nodejs.org, conferido por SHA-256
    • Interface          npm ci, testes e compilação
    - Testes             ficam de fora nesta execução
    ? Atalho             pergunto agora

    ? Criar um atalho do Lume no menu de aplicativos? [S/n]                     perguntas
    ? Começar? [S/n]

  ▍ 3/11  uv (gerenciador do Python)                              ━━━─────────   etapa
    ⠹ uv pelo instalador oficial (astral.sh) 4s                                  indicador
    ✓ uv pelo instalador oficial (astral.sh) · 6 s                               concluído
    ✓ uv 0.9.5                                                                   resultado
    ! O projeto está numa pasta sincronizada com a nuvem. Funciona, mas …        aviso

  Resumo                                                                         tabela
    uv               0.9.5                     ✓ instalado agora
    Node.js          24.11.1                   ✓ atualizado
    Interface        frontend/dist             ✓ compilada agora

  Avisos (1)                                                                     avisos de novo
    ! O projeto está numa pasta sincronizada com a nuvem. …

  ╭─ ✓ Ambiente pronto ──────────────────────────────────────────────────────╮   resultado
  │ Para abrir o app: ./iniciar-linux.sh                                     │
  │ Tempo: 3 min 12 s.                                                       │
  ╰──────────────────────────────────────────────────────────────────────────╯
  Log       /home/ana/Projetos/lume/scripts/logs/configurar-linux_….log
```

Quando algo falha:

```text
    ✗ Versões travadas no uv.lock (backend/.venv): falhou (código 2)
      Últimas linhas:
      │ error: Failed to fetch: `https://pypi.org/simple/fastapi/`

  ╭─ ✗ Não deu certo ────────────────────────────────────────────────────────╮
  │ Não foi possível instalar as dependências do back-end.                   │
  ╰──────────────────────────────────────────────────────────────────────────╯
  O que fazer:
    → Verifique a internet ou o proxy (o uv baixa de pypi.org). …
  Log       /home/ana/Projetos/lume/scripts/logs/configurar-linux_….log
```

## Variante curta: uso diário

Um script que a pessoa roda todo dia (como o de abrir o app) não tem menu, plano, perguntas nem
etapas numeradas: só o banner, as conferências em linhas, um indicador quando algo demora e a caixa
de estado. O resto do padrão vale igual (cores, símbolos, erros com "O que fazer", sem terminal,
códigos de saída). O log é um arquivo só, reescrito a cada execução
(`ui_init NOME pasta/NOME.log`; no PowerShell, `Initialize-Ui -LogFile`).

```text
  ╭──────────────────────────────────────────────────────────────────────────╮
  │ ●  Lume                                                                  │   banner
  │    versão 1.4.0 · suas finanças, com clareza                             │
  ╰──────────────────────────────────────────────────────────────────────────╯
    ✓ Ambiente pronto: uv 0.9.5, back-end e interface compilada                 script
    ✓ Bibliotecas do back-end
    ✓ Backup do dia: lume_2026-12-08_08-30-12_auto.db                            app
    ✓ 2 cofres verificados

  ╭─ ● Lume aberto ──────────────────────────────────────────────────────────╮   estado
  │ Endereço   http://lume.localhost:8765/                                   │
  │ Dados      ~/.local/share/Lume                                           │
  │ Encerrar   feche esta janela ou aperte Ctrl+C                            │
  ╰──────────────────────────────────────────────────────────────────────────╯
    › Deixe esta janela aberta enquanto usa o Lume: fechar a janela fecha o
      app.

  Registros
    08:30:14  › Navegador aberto em http://lume.localhost:8765/                  registros
    08:31:40  › Cofre 3f2a9c1e0b7d4c55a1e2f3b4c5d6e7f8 aberto

    ✓ Lume encerrado.                                                            fim
```

A passagem do script para o app é invisível: o script confere o que não precisa do Python e
entrega a janela; o app (`app/core/terminal.py`) continua com os mesmos símbolos e cores. O
script exporta `NO_COLOR` e `UI_ASCII` quando decidiu por eles, para os dois lados combinarem. Os
registros na janela têm a hora, o símbolo do nível (`›` informação, `!` aviso, `✗` erro) e uma
linha por acontecimento; as mensagens internas do servidor (em inglês) ficam só no arquivo.

## Elementos

| Elemento | Quando usar | Regras |
|---|---|---|
| Banner | uma vez, no início | título "Produto · o que o script faz"; subtítulo com versão e sistema |
| Pares (`Projeto`, `Log`, `Modo`) | contexto que a pessoa pode precisar depois | rótulo de até 10 caracteres, em cinza |
| Menu | escolhas com efeitos diferentes | números, uma opção recomendada (a padrão), `0` para sair; Enter aceita a padrão |
| Plano ("O que vai acontecer") | antes de mudar qualquer coisa | um item por linha, com o símbolo da ação (abaixo) e um detalhe curto |
| Pergunta (`[S/n]`) | decisões sim/não | a letra maiúscula é a resposta do Enter; aceita s, sim, n, não, y, yes, no |
| Etapa | cada bloco de trabalho | `▍ N/total  Título` e a barra de posição; título no infinitivo ou como substantivo ("Dependências do back-end") |
| Indicador | comandos que levam mais de um instante | descrição como substantivo ("Bibliotecas da interface (npm ci)") e os segundos; a saída vai para o log |
| Concluído (`✓ … · 12 s`) | fim de um comando com indicador | o tempo só aparece a partir de 2 s |
| `✓` ok, `›` info, `!` aviso, `✗` erro | resultados e explicações | uma frase; linhas longas quebram alinhadas ao texto. Avisos aparecem de novo no fim |
| Tabela do resumo | no fim de quem instala ou configura | componente, valor (versão, caminho; caminhos longos cortados no começo com `…`) e situação |
| Caixa de resultado | sempre, no fim | verde (pronto), amarela (concluído com pendências) ou vermelha (não deu certo); diz o próximo passo |
| Caixa de erro | ao parar | causa, `O que fazer:` com uma ação, e o log |

Símbolos do plano:

| Símbolo | Ação | Cor |
|---|---|---|
| `✓` | já está pronto | verde |
| `+` | vai instalar | ciano |
| `→` | vai atualizar | ciano |
| `•` | vai rodar | ciano |
| `?` | vai perguntar | ciano |
| `!` | atenção (falta e não dá para resolver aqui) | amarelo |
| `-` | fica de fora nesta execução | cinza |

## Cores e símbolos

As cores têm papéis; o script usa o papel, nunca a cor direto.

| Papel | bash (ANSI) | PowerShell (`ConsoleColor`) | Uso |
|---|---|---|---|
| Marca | amarelo | `Yellow` | o `●` do banner |
| Destaque | ciano | `Cyan` | etapa, indicador, menu, perguntas, ações do plano |
| Ok | verde | `Green` | `✓`, caixa de sucesso |
| Aviso | amarelo | `Yellow` | `!`, caixa de pendências |
| Erro | vermelho | `Red` | `✗`, caixa de erro |
| Secundário | esmaecido (`\033[2m`) | `DarkGray` | rótulos, detalhes, tempo, log |
| Ênfase | negrito | `White` | títulos |

Três conjuntos de símbolos, escolhidos sozinhos:

| | Completo | Seguro (console clássico do Windows) | ASCII |
|---|---|---|---|
| Quando | terminal UTF-8 (macOS, Linux), Windows Terminal, VS Code | `conhost` (fontes Consolas e Lucida, só caracteres WGL4) | sem UTF-8 (`LANG=C`) ou `UI_ASCII=1` |
| Ok, erro, info | `✓ ✗ ›` | `√ × ›` | `ok x >` |
| Caixa | `╭ ╮ ╰ ╯ ─ │` | `┌ ┐ └ ┘ ─ │` | `+ + + + - \|` |
| Etapa e barra | `▍ ━ ─` | `▌ █ ░` | `\| # -` |
| Indicador | `⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏` | `\| / - \` | `\| / - \` |

## Terminal, CI e acessibilidade

| Situação | Comportamento |
|---|---|
| Terminal interativo | cores, indicador, menu e perguntas |
| Sem terminal (CI, `> arquivo`, pipe) | sem cores; a saída dos comandos aparece (com `│`), sem indicador; o menu fica na opção padrão e o plano segue sem o "Começar?"; as perguntas opcionais (instalar o Homebrew, criar o atalho, continuar como root) ficam com "não" e dizem para usar `--sim` |
| `--sim` / `-Sim` | responde "sim" a tudo e não mostra o menu (modo completo, a menos que outro seja pedido) |
| `NO_COLOR=1` ou `--sem-cor` / `-SemCor` | sem cores, com todos os símbolos (o significado nunca depende só da cor) |
| `FORCE_COLOR=1` | cores mesmo sem terminal |
| `--detalhes` / `-Detalhes` | mostra a saída completa dos comandos (também vai para o log) |
| Largura | o conteúdo ocupa a largura do terminal, entre 48 e 78 colunas |
| Ctrl+C | para o comando em andamento, devolve o cursor e sai com o código 130 |

O log (`scripts/logs/<script>_<data>.log`) recebe tudo: cada mensagem com o horário, cada comando
com a saída completa e o código de saída, as respostas às perguntas e o plano.

## Opções e códigos de saída

As mesmas opções em todos os scripts de configuração; no Windows, no formato do PowerShell.

| macOS e Linux | Windows | Efeito |
|---|---|---|
| `--modo M` | `-Modo M` | `completa`, `rapida`, `projeto` ou `diagnostico` |
| `--rapida`, `--diagnostico` | `-Rapida`, `-Diagnostico` | atalhos para os modos |
| `--sem-ferramentas` | `-SemFerramentas` | não instala programas |
| `--pular-testes` | `-PularTestes` | não roda os testes |
| `--sim`, `-y` | `-Sim` | sem menu e sem perguntas |
| `--atalho`, `--sem-atalho` | `-Atalho`, `-SemAtalho` | decide o atalho sem perguntar |
| `--com-vscode` | `-InstalarVSCode` | também instala o VS Code |
| `--detalhes` | `-Detalhes` | saída completa na tela |
| `--sem-cor` | `-SemCor` | sem cores |
| `--ajuda`, `-h` | `-Ajuda` | mostra a ajuda e sai |

| Código | Significado |
|---|---|
| 0 | deu certo (ou a pessoa escolheu sair, ou não confirmou: nada foi alterado) |
| 1 | não deu certo (a caixa de erro diz o porquê) |
| 2 | opção desconhecida (mostra a ajuda) |
| 130 | interrompido com Ctrl+C |

O modo **Diagnóstico** só lê: mostra o que está instalado, o que falta (pendências) e roda a
verificação do app, sem instalar nem criar nada.

## Arquivos

| Arquivo | Codificação e fim de linha | Primeira linha | Permissão |
|---|---|---|---|
| `*.ps1` | UTF-8 **com um BOM só**, CRLF (sem o BOM, o PowerShell 5.1 lê os acentos errado; com dois, lê o segundo como texto e ignora o `param()`) | `#Requires -Version 5.1` | - |
| `*.bat` | só ASCII, CRLF (o `cmd.exe` lê na página de código do console) | `@echo off` | - |
| `*.sh` e `*.command` do macOS, `scripts/lib/*.sh` | UTF-8 sem BOM, LF | `#!/bin/bash` (o bash 3.2 do sistema) | executável |
| `*.sh` do Linux | UTF-8 sem BOM, LF | `#!/usr/bin/env bash` (no NixOS não existe `/bin/bash`) | executável |

- Fora do começo de um `.ps1`, nenhum arquivo do projeto leva o caractere U+FEFF (BOM): ele é
  invisível no editor. Quem precisa dele (o CSV para o Excel) escreve o escape `\uFEFF`. O
  `test_scripts.py` confere as duas regras.
- Os atalhos da raiz (`configurar-*`, `iniciar-*`) só entram na pasta e chamam o script de
  `scripts/`. A lógica fica em `scripts/`; o que é compartilhado, em `scripts/lib/`.
- O `.bat` só pausa no fim se a variável `CI` não existir (`if not defined CI pause`).
- O `.command` do macOS espera Enter antes de fechar a janela, só com terminal.
- Compatibilidade: bash 3.2 (sem arrays associativos, `mapfile`, `${var,,}` ou `printf -v`) e
  Windows PowerShell 5.1 (sem `??`, `?:`, `&&` e `||` entre comandos).

## API

| bash (`ui.sh`) | PowerShell (`ui.ps1`) | O que faz |
|---|---|---|
| `ui_init NOME [PASTA \| ARQUIVO.log]` | `Initialize-Ui -Name [-LogDir \| -LogFile]` | prepara cores, símbolos, largura e o log (um por execução, ou um só reescrito) |
| `ui_trap_errors` | `Invoke-UiMain { … }` | um erro inesperado vira a caixa de erro com a etapa |
| `ui_banner TÍTULO SUBTÍTULO` | `Show-UiBanner` | banner |
| `ui_kv RÓTULO VALOR` | `Write-UiKeyValue` | par alinhado |
| `ui_title TEXTO` | `Write-UiTitle` | título de seção |
| `ui_menu PERGUNTA PADRÃO "1\|Título\|descrição" …` (em `UI_CHOICE`) | `Read-UiMenu` (devolve) | menu |
| `ui_confirm PERGUNTA [s\|n]` | `Read-UiConfirm` | sim ou não |
| `ui_ask PERGUNTA PADRÃO` (em `UI_ANSWER`) | `Read-UiText` (devolve) | uma resposta em texto (uma pasta, por exemplo); Enter fica com o padrão |
| `ui_plan_row AÇÃO NOME DETALHE` | `Write-UiPlanRow` | linha do plano |
| `ui_steps N` / `ui_step TÍTULO` | `Set-UiSteps` / `Write-UiStep` | etapas numeradas |
| `ui_run DESCRIÇÃO comando args…` | `Invoke-UiRun DESCRIÇÃO programa @(args)` | roda com indicador e log; devolve o código |
| `ui_run_live DESCRIÇÃO comando args…` | - | roda com a saída na tela (instaladores que pedem senha ou Enter) |
| `UI_RUN_REPORT=0 ui_run …` | `Invoke-UiRun … -Quiet` | sem a linha de concluído ou de falha: quem chama mostra o resultado |
| `UI_RUN_SILENT=1 ui_run …` | `Invoke-UiRun … -Silent` | sem terminal, a saída vai só para o log (o script mostra as linhas do seu jeito) |
| `ui_ok` `ui_info` `ui_warn` `ui_error` | `Write-UiOk` `Write-UiInfo` `Write-UiWarn` `Write-UiError` | mensagens |
| `ui_row NOME VALOR SITUAÇÃO [COR]` | `Write-UiRow` | linha do resumo |
| `ui_warnings` | `Show-UiWarnings` | repete os avisos |
| `ui_result ok\|warn\|error TÍTULO LINHAS…` | `Show-UiResult` | caixa final |
| `ui_fail CAUSA O_QUE_FAZER` | `Stop-UiWithError` | caixa de erro e sai com 1 |
| `ui_elapsed` | `Get-UiElapsed` | tempo desde o início |
| `ui_version TEXTO` / `ui_version_ge A B` | `Get-UiVersion` (devolve `[version]`) | ler e comparar versões |
| `ui_has COMANDO` | `Test-UiCommand` | o comando existe? |
| `ui_write_file ARQUIVO` (conteúdo pela entrada padrão) | `Write-UiFile -Path -Value [-Bom]` | grava de uma vez (temporário ao lado e troca de nome; mantém as permissões e, no bash, segue links simbólicos); devolve 1 (ou lança erro) sem tocar no arquivo antigo |
| `ui_log TEXTO` | `Write-UiLog` | só no log |
| `UI_EXIT_HOOK=função` | - | chamada na saída com o código (ex.: pausar antes de a janela do atalho fechar) |

No Python (`app/core/terminal.py`): `terminal()` devolve o `Terminal` da saída padrão, com `ok`,
`info`, `warn`, `error`, `title`, `box`, `kv_rows`, `fail` (caixa de erro com "O que fazer") e
`spinner` (gerenciador de contexto). `ConsoleLogHandler` põe os registros do `logging` no padrão, e
`extra={"console": False}` manda um registro só para o arquivo.

No bash, `ui_run` devolve o código do comando: trate com `||` ou `if` (com `ui_trap_errors`, um
código diferente de zero sem tratamento para o script com a caixa de erro).

No PowerShell, o estado da biblioteca fica em variáveis do script que começam com `Ui`
(`$script:UiPalette`, `$script:UiGlyphs`, `$script:UiWidth`…). Não use nomes assim no seu script:
o PowerShell não diferencia maiúsculas de minúsculas, e uma variável com o mesmo nome apaga a da
biblioteca. O mesmo vale para `UI_*`, `C_*` e `G_*` no bash.

Uma etapa só para o script quando o que vem depois não tem como funcionar (sem internet, sem o
uv, dependências que não instalam). Testes que falham, uma interface que não compila (com a
anterior guardada) ou um atalho que não pôde ser criado viram avisos, e a caixa final fica amarela.
O que a pessoa pediu e não depende do resto (como o atalho) roda assim que puder, antes das
verificações demoradas.

## Criar um script novo

macOS e Linux:

```bash
#!/bin/bash
# Faz tal coisa. (Este cabeçalho de comentários é a ajuda do --ajuda.)
#
# Uso:  bash scripts/fazer-tal-coisa.sh [--sim] [--detalhes]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
. "$SCRIPT_DIR/lib/ui.sh"

ui_init "fazer-tal-coisa" "$ROOT/scripts/logs"
ui_trap_errors
ui_banner "Lume · tal coisa" "versão 1.4.0"
ui_kv "Log" "$UI_LOG_FILE"

ui_title "O que vai acontecer"
ui_plan_row run "Tal coisa" "o que muda, em poucas palavras"
ui_confirm "Começar?" s || exit 0

ui_steps 1
ui_step "Tal coisa"
ui_run "Tal comando" tal-comando --opcao ||
  ui_fail "Não foi possível fazer tal coisa." "O que a pessoa deve fazer para resolver."

ui_result ok "Pronto" "O próximo passo." "Tempo: $(ui_elapsed)."
```

Windows (PowerShell 5.1):

```powershell
#Requires -Version 5.1
[CmdletBinding(PositionalBinding = $false)]
param([switch]$Sim, [switch]$Detalhes)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$script:UiAssumeYes = [bool]$Sim
$script:UiVerbose = [bool]$Detalhes
. (Join-Path $PSScriptRoot 'lib\ui.ps1')

Initialize-Ui -Name 'fazer-tal-coisa' -LogDir (Join-Path $Root 'scripts\logs')
$exitCode = Invoke-UiMain {
    Show-UiBanner 'Lume · tal coisa' 'versão 1.4.0'
    Write-UiTitle 'O que vai acontecer'
    Write-UiPlanRow 'run' 'Tal coisa' 'o que muda, em poucas palavras'
    if ($script:UiInteractive -and -not (Read-UiConfirm 'Começar?' 's')) { return }

    Set-UiSteps 1
    Write-UiStep 'Tal coisa'
    if ((Invoke-UiRun 'Tal comando' 'tal-comando.exe' @('--opcao')) -ne 0) {
        Stop-UiWithError 'Não foi possível fazer tal coisa.' 'O que a pessoa deve fazer para resolver.'
    }
    Show-UiResult 'ok' 'Pronto' @('O próximo passo.', "Tempo: $(Get-UiElapsed).")
}
exit $exitCode
```

E o atalho na raiz, se a pessoa for abrir o script com dois cliques: um `.bat` (ASCII, CRLF) que
chama o `.ps1` com `-ExecutionPolicy Bypass`, e um `.command` ou `.sh` que entra na pasta e chama
o script de `scripts/`.

## Antes de publicar

- `backend/tests/test_scripts.py` passa (codificação, permissões, sintaxe no bash e no PowerShell
  5.1, ajuda, opção desconhecida e o comportamento das bibliotecas sem terminal).
- Rode o script num terminal de verdade, uma vez com cor e uma vez com `NO_COLOR=1`, e uma vez
  com a saída num arquivo (`> saida.txt`): as três precisam ser legíveis.
- Interrompa com Ctrl+C no meio de um comando e rode de novo: precisa seguir normalmente. Feche a
  janela no meio de uma etapa que grava arquivos e rode de novo: nada pode ficar pela metade.
- Nenhum `cat > arquivo`, `> "$arquivo"`, `Set-Content` ou `Out-File` em arquivos que importam
  (perfil, atalho, configuração): use `ui_write_file`/`Write-UiFile`.
- Se o script instala ou configura algo, ele também ganha um job no CI (veja o job `setup` em
  `.github/workflows/ci.yml`).
