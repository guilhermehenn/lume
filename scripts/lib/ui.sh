#!/bin/bash
# Padrão visual dos scripts do Lume no terminal: macOS e Linux (bash 3.2 ou mais novo).
# A mesma interface existe para o Windows em scripts/lib/ui.ps1; o padrão está em docs/scripts.md.
#
# Uso, num script:
#   . "$ROOT/scripts/lib/ui.sh"
#   ui_init "configurar-linux" "$ROOT/scripts/logs"
#   ui_banner "Lume · configuração do ambiente" "versão 1.4.0 · Linux"
#   ui_step "Git"; ui_ok "git 2.43.0"
#   ui_run "Instalando as dependências" uv sync --locked || ui_fail "..." "o que fazer"
#   ui_result ok "Ambiente pronto" "Para abrir: ./iniciar-linux.sh"
#
# Variáveis que mudam o comportamento (o script pode ligar pelas opções):
#   UI_ASSUME_YES=1  responde "sim" às perguntas e não mostra menus
#   UI_VERBOSE=1     mostra a saída dos comandos na tela (sempre vai para o log)
#   UI_NO_COLOR=1    sem cores (também com NO_COLOR, ou sem terminal)
#   UI_ASCII=1       só ASCII (também quando o terminal não é UTF-8)
#   UI_EXIT_HOOK     nome de uma função chamada na saída, com o código (ex.: pausar antes de fechar)
# shellcheck shell=bash

# ---------------------------------------------------------------- início

# ui_init NOME [PASTA | ARQUIVO.log]  ->  com uma pasta, um log novo por execução
# (NOME_data_hora.log); com um arquivo .log, sempre o mesmo, reescrito (scripts de uso diário).
ui_init() {
  UI_NAME="$1"
  UI_LOG_FILE=""
  case "${2:-}" in
    '') ;;
    *.log)
      mkdir -p "$(dirname "$2")"
      UI_LOG_FILE="$2"
      ;;
    *)
      mkdir -p "$2"
      UI_LOG_FILE="$2/${UI_NAME}_$(date +%Y-%m-%d_%H-%M-%S).log"
      ;;
  esac
  [ -z "$UI_LOG_FILE" ] || : >"$UI_LOG_FILE"
  UI_START=$SECONDS
  UI_STEP=0
  UI_STEPS=0
  UI_CURRENT="início"
  UI_WARNINGS=""
  UI_WARN_COUNT=0
  UI_RUN_PID=""
  UI_TRAP=0
  : "${UI_ASSUME_YES:=0}" "${UI_VERBOSE:=0}" "${UI_NO_COLOR:=0}" "${UI_ASCII:=0}"

  UI_TTY=0
  [ -t 1 ] && UI_TTY=1
  UI_INTERACTIVE=0
  if [ -t 0 ] && [ "$UI_TTY" -eq 1 ] && [ "$UI_ASSUME_YES" -eq 0 ]; then
    UI_INTERACTIVE=1
  fi
  # Sem terminal (CI, redirecionado para arquivo), a saída dos comandos vai para a tela também.
  [ "$UI_TTY" -eq 0 ] && UI_VERBOSE=1

  local color=1
  [ "$UI_TTY" -eq 1 ] || color=0
  [ -z "${NO_COLOR:-}" ] || color=0
  [ "$UI_NO_COLOR" -eq 0 ] || color=0
  [ "${TERM:-dumb}" != "dumb" ] || color=0
  [ -z "${FORCE_COLOR:-}" ] || color=1
  if [ "$color" -eq 1 ]; then
    C_RESET=$'\033[0m' C_BOLD=$'\033[1m' C_DIM=$'\033[2m'
    C_RED=$'\033[31m' C_GREEN=$'\033[32m' C_YELLOW=$'\033[33m'
    C_BLUE=$'\033[34m' C_MAGENTA=$'\033[35m' C_CYAN=$'\033[36m'
  else
    C_RESET="" C_BOLD="" C_DIM="" C_RED="" C_GREEN="" C_YELLOW="" C_BLUE="" C_MAGENTA="" C_CYAN=""
  fi
  # Papéis das cores (os mesmos no Windows): marca, destaque, ok, aviso, erro, secundário.
  C_BRAND="$C_YELLOW" C_ACCENT="$C_CYAN" C_OK="$C_GREEN" C_WARN="$C_YELLOW" C_ERR="$C_RED"

  UI_UNICODE=0
  if [ "$UI_ASCII" -eq 0 ]; then
    case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in
      *UTF-8* | *utf-8* | *UTF8* | *utf8*) UI_UNICODE=1 ;;
    esac
  fi
  if [ "$UI_UNICODE" -eq 1 ]; then
    G_OK="✓" G_WARN="!" G_ERR="✗" G_INFO="›" G_ARROW="→" G_DOT="•" G_BRAND="●" G_ASK="?"
    G_H="─" G_V="│" G_TL="╭" G_TR="╮" G_BL="╰" G_BR="╯" G_STEP="▍" G_FULL="━" G_EMPTY="─"
    UI_FRAMES="⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏"
    UI_GLYPH_W=1
  else
    G_OK="ok" G_WARN="!" G_ERR="x" G_INFO=">" G_ARROW="->" G_DOT="*" G_BRAND="*" G_ASK="?"
    G_H="-" G_V="|" G_TL="+" G_TR="+" G_BL="+" G_BR="+" G_STEP="|" G_FULL="#" G_EMPTY="-"
    UI_FRAMES="| / - \\"
    UI_GLYPH_W=2
  fi

  local cols=""
  if [ "$UI_TTY" -eq 1 ]; then
    cols="$(tput cols 2>/dev/null || true)"
  fi
  case "$cols" in '' | *[!0-9]*) cols="${COLUMNS:-80}" ;; esac
  case "$cols" in '' | *[!0-9]*) cols=80 ;; esac
  UI_WIDTH=$((cols - 2))
  [ "$UI_WIDTH" -le 78 ] || UI_WIDTH=78
  [ "$UI_WIDTH" -ge 48 ] || UI_WIDTH=48

  trap 'ui__on_exit' EXIT
  trap 'ui__interrupted' INT TERM
}

# Para no primeiro erro, com a caixa de erro do padrão (ui_on_error) dizendo a etapa e o log.
ui_trap_errors() {
  set -Eeuo pipefail
  UI_TRAP=1
  trap 'ui_on_error $? $LINENO' ERR
}

ui__restore() {
  ui__stop_run
  [ "$UI_TTY" -eq 1 ] && printf '\033[?25h'
  return 0
}

# Na saída do script: devolve o cursor e chama UI_EXIT_HOOK (se o script definiu) com o código.
ui__on_exit() {
  local code=$?
  ui__restore
  [ -z "${UI_EXIT_HOOK:-}" ] || "$UI_EXIT_HOOK" "$code"
  return 0
}

ui__interrupted() {
  ui__stop_run
  printf '\n'
  ui_log "Interrompido pelo usuário (Ctrl+C)."
  printf '  %s%s Interrompido.%s Nada ficou pela metade que uma nova execução não acerte.\n' "$C_WARN" "$G_WARN" "$C_RESET"
  exit 130
}

# ---------------------------------------------------------------- texto

ui_log() {
  [ -n "$UI_LOG_FILE" ] || return 0
  printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*" >>"$UI_LOG_FILE"
}

# ui__repeat "─" 10
ui__repeat() {
  local out="" i=0
  while [ "$i" -lt "$2" ]; do
    out="$out$1"
    i=$((i + 1))
  done
  printf '%s' "$out"
}

# ui__len "texto"  ->  quantidade de caracteres, com ou sem locale UTF-8 (descarta os bytes de
# continuação do UTF-8, que não ocupam coluna)
ui__len() {
  local LC_ALL=C s="$1"
  s="${s//[$'\x80'-$'\xbf']/}"
  printf '%s' "${#s}"
}

# ui__pad "texto" largura  ->  o texto com espaços até a largura (em caracteres, não em bytes:
# o printf do bash conta bytes, e "Rápida" ficaria desalinhado)
ui__pad() {
  local n=$(($2 - $(ui__len "$1")))
  [ "$n" -ge 1 ] || n=1
  printf '%s%s' "$1" "$(ui__repeat " " "$n")"
}

# ui__wrap "texto" largura  ->  linhas quebradas nas palavras
ui__wrap() {
  printf '%s\n' "$1" | fold -s -w "$2" | sed 's/ *$//'
}

# ui__line cor símbolo texto  ->  "    ✓ texto", com as linhas seguintes alinhadas ao texto
ui__line() {
  local color="$1" glyph="$2" text="$3" first=1 line pad
  pad="$(ui__repeat " " $(($(ui__len "$glyph") + 5)))"
  while IFS= read -r line; do
    if [ "$first" -eq 1 ]; then
      printf '    %s%s%s %s\n' "$color" "$glyph" "$C_RESET" "$line"
      first=0
    else
      printf '%s%s\n' "$pad" "$line"
    fi
  done <<EOF
$(ui__wrap "$text" $((UI_WIDTH - $(ui__len "$glyph") - 6)))
EOF
}

ui_ok() {
  ui_log "ok: $1"
  ui__line "$C_OK" "$G_OK" "$1"
}
ui_info() {
  ui_log "$1"
  ui__line "$C_DIM" "$G_INFO" "$1"
}
ui_warn() {
  ui_log "aviso: $1"
  ui__line "$C_WARN" "$G_WARN" "$1"
  UI_WARNINGS="${UI_WARNINGS}$1"$'\n'
  UI_WARN_COUNT=$((UI_WARN_COUNT + 1))
}
ui_error() {
  ui_log "erro: $1"
  ui__line "$C_ERR" "$G_ERR" "$1"
}

# ui_kv "Projeto" "/caminho"  ->  par alinhado, sem símbolo
ui_kv() {
  ui_log "$1: $2"
  printf '  %s%s%s%s\n' "$C_DIM" "$(ui__pad "$1" 10)" "$C_RESET" "$2"
}

# ui_title "Pergunta ou seção"
ui_title() {
  ui_log "== $1"
  printf '\n  %s%s%s\n' "$C_BOLD" "$1" "$C_RESET"
}

# ---------------------------------------------------------------- caixas

# ui_box cor "título" "linha" ...  ->  caixa com bordas arredondadas (só ASCII sem UTF-8)
ui_box() {
  local color="$1" title="$2" inner=$((UI_WIDTH - 6)) line text
  shift 2
  if [ -n "$title" ]; then
    local rest=$((UI_WIDTH - $(ui__len "$title") - 7))
    [ "$rest" -ge 1 ] || rest=1
    printf '  %s%s%s %s%s%s %s%s%s\n' "$color" "$G_TL$G_H" "$C_RESET" "$C_BOLD" "$title" "$C_RESET" "$color" "$(ui__repeat "$G_H" "$rest")$G_TR" "$C_RESET"
  else
    printf '  %s%s%s\n' "$color" "$G_TL$(ui__repeat "$G_H" $((UI_WIDTH - 4)))$G_TR" "$C_RESET"
  fi
  for text in "$@"; do
    while IFS= read -r line; do
      printf '  %s%s%s %s%s %s%s%s\n' "$color" "$G_V" "$C_RESET" "$line" "$(ui__repeat " " $((inner - $(ui__len "$line"))))" "$color" "$G_V" "$C_RESET"
    done <<EOF
$(ui__wrap "$text" "$inner")
EOF
  done
  printf '  %s%s%s\n' "$color" "$G_BL$(ui__repeat "$G_H" $((UI_WIDTH - 4)))$G_BR" "$C_RESET"
}

# ui_banner "Título" "subtítulo"  ->  cabeçalho do script, com o símbolo da marca
ui_banner() {
  ui_log "$1 — $2"
  printf '\n'
  local inner=$((UI_WIDTH - 6)) title="$G_BRAND  $1"
  printf '  %s%s%s\n' "$C_DIM" "$G_TL$(ui__repeat "$G_H" $((UI_WIDTH - 4)))$G_TR" "$C_RESET"
  printf '  %s%s%s %s%s%s  %s%s%s%s %s%s%s\n' "$C_DIM" "$G_V" "$C_RESET" "$C_BRAND" "$G_BRAND" "$C_RESET" "$C_BOLD" "$1" "$C_RESET" \
    "$(ui__repeat " " $((inner - $(ui__len "$title"))))" "$C_DIM" "$G_V" "$C_RESET"
  local sub="   $2"
  printf '  %s%s%s %s%s%s%s %s%s%s\n' "$C_DIM" "$G_V" "$C_RESET" "$C_DIM" "$sub" "$C_RESET" "$(ui__repeat " " $((inner - $(ui__len "$sub"))))" "$C_DIM" "$G_V" "$C_RESET"
  printf '  %s%s%s\n' "$C_DIM" "$G_BL$(ui__repeat "$G_H" $((UI_WIDTH - 4)))$G_BR" "$C_RESET"
}

# ---------------------------------------------------------------- etapas

# ui_steps N  ->  quantas etapas a execução vai ter (para o "3/11" e a barra)
ui_steps() {
  UI_STEPS="$1"
  UI_STEP=0
}

# ui_step "Título"  ->  "▍ 3/11  Título ······························ ━━━━━━──────"
# A barra mostra a posição da etapa na execução; o fim é a caixa do resultado.
ui_step() {
  UI_STEP=$((UI_STEP + 1))
  UI_CURRENT="$1"
  ui_log "== [$UI_STEP/$UI_STEPS] $1"
  local total="$UI_STEPS" cells=12 filled left gap
  [ "$total" -ge "$UI_STEP" ] || total="$UI_STEP"
  filled=$((UI_STEP * cells / total))
  left="$G_STEP $UI_STEP/$total  $1"
  gap=$((UI_WIDTH - 2 - $(ui__len "$left") - cells))
  [ "$gap" -ge 2 ] || gap=2
  printf '\n  %s%s%s %s%s/%s%s  %s%s%s%s%s%s%s%s%s\n' \
    "$C_ACCENT" "$G_STEP" "$C_RESET" "$C_DIM" "$UI_STEP" "$total" "$C_RESET" "$C_BOLD" "$1" "$C_RESET" \
    "$(ui__repeat " " "$gap")" "$C_ACCENT" "$(ui__repeat "$G_FULL" "$filled")" "$C_DIM" "$(ui__repeat "$G_EMPTY" $((cells - filled)))" "$C_RESET"
}

# ---------------------------------------------------------------- comandos

# Comando rodando em segundo plano (com o indicador): sai junto se o script for interrompido.
ui__stop_run() {
  if [ -n "${UI_RUN_PID:-}" ]; then
    pkill -TERM -P "$UI_RUN_PID" 2>/dev/null || true
    kill "$UI_RUN_PID" 2>/dev/null || true
    UI_RUN_PID=""
    [ "$UI_TTY" -eq 0 ] || printf '\r\033[K'
  fi
}

# ui_run "Descrição" comando args...
# Roda o comando com a saída no log. No terminal, mostra um indicador girando com o tempo; com
# UI_VERBOSE (ou sem terminal), mostra a saída também. Se falhar, mostra as últimas linhas.
# Devolve o código de saída do comando (quem chama decide se é erro).
# Com UI_RUN_REPORT=0, não escreve a linha de concluído nem a de falha: quem chama mostra o
# resultado do seu jeito (por exemplo, as linhas que o próprio comando escreveu). Com
# UI_RUN_SILENT=1, sem terminal a saída vai só para o log (no terminal, o indicador continua).
ui_run() {
  local desc="$1" code=0 mark errexit=0 started=$SECONDS
  shift
  ui_log "\$ $*"
  mark="$(ui__log_lines)"
  # Quem decide se a falha é erro é quem chamou: aqui, nem o trap de erro nem o set -e.
  case "$-" in *e*) errexit=1 ;; esac
  set +e
  trap - ERR
  if [ "${UI_RUN_SILENT:-0}" -eq 1 ] && { [ "$UI_VERBOSE" -eq 1 ] || [ "$UI_TTY" -eq 0 ]; }; then
    # Sem terminal e com UI_RUN_SILENT: só o log (quem chama mostra o resultado).
    ui__exec "$@" >>"${UI_LOG_FILE:-/dev/null}" 2>&1 </dev/null
    code=$?
  elif [ "$UI_VERBOSE" -eq 1 ] || [ "$UI_TTY" -eq 0 ]; then
    printf '    %s%s%s %s\n' "$C_ACCENT" "$G_INFO" "$C_RESET" "$desc"
    ui__exec "$@" 2>&1 | ui__tee_log | sed "s/^/      $C_DIM$G_V$C_RESET /"
    code=${PIPESTATUS[0]}
  else
    (
      trap - ERR INT TERM EXIT
      "$@"
    ) >>"${UI_LOG_FILE:-/dev/null}" 2>&1 </dev/null &
    UI_RUN_PID=$!
    local frames i=0 start=$SECONDS frame
    # shellcheck disable=SC2206
    frames=($UI_FRAMES)
    printf '\033[?25l'
    while kill -0 "$UI_RUN_PID" 2>/dev/null; do
      frame="${frames[$((i % ${#frames[@]}))]}"
      printf '\r\033[K    %s%s%s %s %s%ss%s' "$C_ACCENT" "$frame" "$C_RESET" "$desc" "$C_DIM" $((SECONDS - start)) "$C_RESET"
      i=$((i + 1))
      sleep 0.1
    done
    wait "$UI_RUN_PID"
    code=$?
    UI_RUN_PID=""
    printf '\r\033[K\033[?25h'
  fi
  local tail_text=""
  if [ "${UI_RUN_REPORT:-1}" -eq 0 ]; then
    ui_log "(código de saída $code)"
    [ "$errexit" -eq 0 ] || set -e
    [ "$UI_TRAP" -eq 0 ] || trap 'ui_on_error $? $LINENO' ERR
    return "$code"
  fi
  if [ "$code" -ne 0 ] && [ "$UI_VERBOSE" -eq 0 ] && [ "$UI_TTY" -eq 1 ]; then
    tail_text="$(ui__log_tail "$mark" 15)"
  fi
  ui_log "(código de saída $code)"
  [ "$errexit" -eq 0 ] || set -e
  [ "$UI_TRAP" -eq 0 ] || trap 'ui_on_error $? $LINENO' ERR
  if [ "$code" -ne 0 ]; then
    ui_error "$desc: falhou (código $code)"
    [ -z "$tail_text" ] || printf '%s\n' "$tail_text"
  else
    ui_done "$desc" $((SECONDS - started))
  fi
  return "$code"
}

# ui_done "Descrição" segundos  ->  "✓ Descrição · 12 s" (o tempo só aparece a partir de 2 s)
ui_done() {
  local took=""
  [ "${2:-0}" -lt 2 ] || took=" $G_DOT $(ui__duration "$2")"
  ui_log "ok: $1$took"
  printf '    %s%s%s %s%s%s%s\n' "$C_OK" "$G_OK" "$C_RESET" "$1" "$C_DIM" "$took" "$C_RESET"
}

# ui_run_live "Descrição" comando args...  ->  para instaladores que conversam com a pessoa
# (senha, "pressione Enter"): a saída vai direto para a tela, e o log registra só o resultado.
ui_run_live() {
  local desc="$1" code=0
  shift
  ui_log "\$ $* (interativo)"
  printf '    %s%s%s %s\n' "$C_ACCENT" "$G_ARROW" "$C_RESET" "$desc"
  ui__exec "$@" || code=$?
  printf '\n'
  ui_log "(código de saída $code)"
  [ "$code" -eq 0 ] || ui_error "$desc: falhou (código $code)"
  return "$code"
}

# Sem o trap de erro do script e sem parar no primeiro erro: quem decide é ui_run.
ui__exec() {
  (
    trap - ERR INT TERM EXIT
    set +e
    "$@"
  )
}

ui__tee_log() {
  if [ -n "$UI_LOG_FILE" ]; then tee -a "$UI_LOG_FILE"; else cat; fi
}

ui__log_lines() {
  if [ -n "$UI_LOG_FILE" ]; then wc -l <"$UI_LOG_FILE" | tr -d ' '; else echo 0; fi
}

# Últimas linhas que o comando escreveu no log (a partir da marca), recuadas.
ui__log_tail() {
  [ -n "$UI_LOG_FILE" ] || return 0
  local lines
  lines="$(tail -n +"$(($1 + 1))" "$UI_LOG_FILE" | sed $'s/\x1b\\[[0-9;?]*[A-Za-z]//g' | tail -n "$2")"
  [ -n "$lines" ] || return 0
  printf '      %sÚltimas linhas:%s\n' "$C_DIM" "$C_RESET"
  printf '%s\n' "$lines" | cut -c1-$((UI_WIDTH - 10)) | sed "s/^/      $C_DIM$G_V$C_RESET /"
}

# ---------------------------------------------------------------- perguntas

# ui_confirm "Pergunta" [s|n]  ->  0 para sim. Sem terminal: sim só com UI_ASSUME_YES.
ui_confirm() {
  local question="$1" default="${2:-n}" answer hint
  if [ "$UI_ASSUME_YES" -eq 1 ]; then
    ui_log "$question -> sim (automático)"
    return 0
  fi
  if [ "$UI_INTERACTIVE" -eq 0 ]; then
    printf '    %s%s%s %s %snão (ninguém para responder; use --sim)%s\n' "$C_ACCENT" "$G_ASK" "$C_RESET" "$question" "$C_DIM" "$C_RESET"
    ui_log "$question -> não (sem terminal)"
    return 1
  fi
  if [ "$default" = "s" ]; then hint="S/n"; else hint="s/N"; fi
  while true; do
    printf '    %s%s%s %s %s[%s]%s ' "$C_ACCENT" "$G_ASK" "$C_RESET" "$question" "$C_DIM" "$hint" "$C_RESET"
    read -r answer || answer=""
    [ -n "$answer" ] || answer="$default"
    case "$answer" in
      s | S | sim | Sim | SIM | y | Y | yes | Yes)
        ui_log "$question -> sim"
        return 0
        ;;
      n | N | não | Não | nao | NAO | NÃO | no | No)
        ui_log "$question -> não"
        return 1
        ;;
    esac
    printf '      %sResponda s (sim) ou n (não).%s\n' "$C_DIM" "$C_RESET"
  done
}

# ui_ask "Pergunta" "padrão"  ->  a resposta em UI_ANSWER (Enter fica com o padrão).
# Sem terminal (ou com UI_ASSUME_YES), fica o padrão.
ui_ask() {
  local question="$1" default="${2:-}" answer
  UI_ANSWER="$default"
  if [ "$UI_INTERACTIVE" -eq 0 ]; then
    ui_log "$question -> $default (padrão)"
    return 0
  fi
  printf '    %s%s%s %s\n' "$C_ACCENT" "$G_ASK" "$C_RESET" "$question"
  if [ -n "$default" ]; then
    printf '      %s[%s]%s %s ' "$C_DIM" "$default" "$C_RESET" "$G_INFO"
  else
    printf '      %s ' "$G_INFO"
  fi
  read -r answer || answer=""
  [ -z "$answer" ] || UI_ANSWER="$answer"
  ui_log "$question -> $UI_ANSWER"
}

# ui_menu "Pergunta" padrão "1|Título|descrição" "2|..." ...  ->  a escolha em UI_CHOICE.
# Sem terminal (ou com UI_ASSUME_YES), fica o padrão.
ui_menu() {
  local question="$1" default="$2" option key title desc keys="" answer
  shift 2
  UI_CHOICE="$default"
  [ "$UI_INTERACTIVE" -eq 1 ] || return 0
  ui_title "$question"
  printf '\n'
  for option in "$@"; do
    key="${option%%|*}"
    option="${option#*|}"
    title="${option%%|*}"
    desc="${option#*|}"
    keys="$keys $key "
    if [ "$key" = "$default" ]; then
      printf '    %s%s%s  %s%s%s%s %s· recomendado%s\n' "$C_ACCENT" "$key" "$C_RESET" "$C_BOLD" "$(ui__pad "$title" 15)" "$C_RESET" "$desc" "$C_ACCENT" "$C_RESET"
    else
      printf '    %s%s%s  %s%s%s%s\n' "$C_ACCENT" "$key" "$C_RESET" "$(ui__pad "$title" 15)" "$C_DIM" "$desc" "$C_RESET"
    fi
  done
  while true; do
    printf '\n  %sEscolha [%s]%s %s ' "$C_BOLD" "$default" "$C_RESET" "$G_INFO"
    read -r answer || answer=""
    [ -n "$answer" ] || answer="$default"
    case "$keys" in
      *" $answer "*)
        UI_CHOICE="$answer"
        ui_log "$question -> $answer"
        return 0
        ;;
    esac
    printf '  %sOpção inválida. Digite um dos números da lista.%s\n' "$C_DIM" "$C_RESET"
  done
}

# ---------------------------------------------------------------- resumo

# ui_plan_row ação "Componente" "detalhe"  ->  linha do "O que vai acontecer"
# ações: ok (já está pronto), install, update, run (vai rodar), skip (fica de fora), ask (pergunta)
ui_plan_row() {
  local action="$1" name="$2" detail="$3" glyph color
  case "$action" in
    ok) glyph="$G_OK" color="$C_OK" ;;
    install) glyph="+" color="$C_ACCENT" ;;
    update) glyph="$G_ARROW" color="$C_ACCENT" ;;
    run) glyph="$G_DOT" color="$C_ACCENT" ;;
    ask) glyph="$G_ASK" color="$C_ACCENT" ;;
    warn) glyph="$G_WARN" color="$C_WARN" ;;
    *) glyph="-" color="$C_DIM" ;;
  esac
  ui_log "plano: [$action] $name — $detail"
  printf '    %s%s%s%s%s%s%s\n' "$color" "$(ui__pad "$glyph" $((UI_GLYPH_W + 1)))" "$C_RESET" "$(ui__pad "$name" 19)" "$C_DIM" "$detail" "$C_RESET"
}

# ui__fit "texto" largura  ->  o texto, ou "…" + o final dele, para caber na largura
ui__fit() {
  local text="$1" max="$2" len
  len="$(ui__len "$text")"
  if [ "$len" -le "$max" ]; then
    printf '%s' "$text"
  elif [ "$UI_UNICODE" -eq 1 ]; then
    printf '…%s' "${text:$((len - max + 1))}"
  else
    printf '...%s' "${text:$((len - max + 3))}"
  fi
}

# ui_row "Componente" "valor" "situação" cor  ->  linha da tabela do resumo
ui_row() {
  ui_log "resumo: $1 | $2 | $3"
  printf '    %s%s%s%s%s\n' "$(ui__pad "$1" 17)" "$(ui__pad "$(ui__fit "$2" 24)" 26)" "${4:-$C_OK}" "$3" "$C_RESET"
}

# ui__duration segundos  ->  "38 s", "4 min 12 s"
ui__duration() {
  if [ "$1" -ge 60 ]; then
    printf '%s min %s s' $(($1 / 60)) $(($1 % 60))
  else
    printf '%s s' "$1"
  fi
}

# Duração desde o início da execução.
ui_elapsed() {
  ui__duration $((SECONDS - UI_START))
}

# ui_warnings  ->  os avisos da execução, de novo, no fim
ui_warnings() {
  [ "$UI_WARN_COUNT" -gt 0 ] || return 0
  printf '\n  %sAvisos (%s)%s\n' "$C_WARN" "$UI_WARN_COUNT" "$C_RESET"
  local line
  while IFS= read -r line; do
    [ -n "$line" ] && ui__line "$C_WARN" "$G_WARN" "$line"
  done <<EOF
$UI_WARNINGS
EOF
  return 0
}

# ui_result ok|warn|error "Título" "linha" ...  ->  a caixa final
ui_result() {
  local kind="$1" title="$2" color glyph
  shift 2
  case "$kind" in
    ok) color="$C_OK" glyph="$G_OK" ;;
    warn) color="$C_WARN" glyph="$G_WARN" ;;
    *) color="$C_ERR" glyph="$G_ERR" ;;
  esac
  ui_log "== $title: $*"
  printf '\n'
  ui_box "$color" "$glyph $title" "$@"
}

# ui_fail "o que deu errado" "o que fazer"  ->  caixa de erro, log e sai com código 1
ui_fail() {
  ui__stop_run
  ui_result error "Não deu certo" "$1"
  if [ -n "${2:-}" ]; then
    printf '  %sO que fazer:%s\n' "$C_BOLD" "$C_RESET"
    ui__line "$C_ACCENT" "$G_ARROW" "$2"
  fi
  [ -z "$UI_LOG_FILE" ] || ui_kv "Log" "$UI_LOG_FILE"
  printf '\n'
  exit 1
}

# Trap de erro para comandos fora do ui_run: diz a etapa, a linha e onde está o log.
ui_on_error() {
  local code="$1" line="$2"
  # Com set -E, o trap também roda dentro de $(...): lá, só repassa o código.
  if [ "${BASH_SUBSHELL:-0}" -gt 0 ]; then
    exit "$code"
  fi
  ui_fail "A etapa \"$UI_CURRENT\" falhou (código $code, linha $line)." "Veja as mensagens acima e o log; depois, rode de novo: o que já ficou pronto é mantido."
}

# ---------------------------------------------------------------- versões

# ui_version "texto com 1.2.3"  ->  "1.2.3" (ou "1.2", quando só há dois números)
ui_version() {
  local re='([0-9]+)\.([0-9]+)(\.([0-9]+))?'
  if [[ "$1" =~ $re ]]; then
    echo "${BASH_REMATCH[1]}.${BASH_REMATCH[2]}${BASH_REMATCH[3]}"
  fi
}

# ui_version_ge A B  ->  verdadeiro se A >= B (X.Y.Z)
ui_version_ge() {
  local a1 a2 a3 b1 b2 b3
  IFS=. read -r a1 a2 a3 <<<"$1"
  IFS=. read -r b1 b2 b3 <<<"$2"
  a1=${a1:-0} a2=${a2:-0} a3=${a3:-0} b1=${b1:-0} b2=${b2:-0} b3=${b3:-0}
  if [ "$a1" -ne "$b1" ]; then
    [ "$a1" -gt "$b1" ]
    return
  fi
  if [ "$a2" -ne "$b2" ]; then
    [ "$a2" -gt "$b2" ]
    return
  fi
  [ "$a3" -ge "$b3" ]
}

ui_has() { command -v "$1" >/dev/null 2>&1; }

# ---------------------------------------------------------------- arquivos

# ui_write_file ARQUIVO  (conteúdo pela entrada padrão)  ->  grava de uma vez.
# O texto vai para um temporário ao lado (ARQUIVO.ui-tmp, com as mesmas permissões) e só então
# troca de nome: se a janela for fechada no meio, fica o arquivo antigo inteiro, nunca um pela
# metade. Num link simbólico (perfil gerenciado por dotfiles), grava no arquivo de verdade e o
# link continua. Devolve 1 se não deu para gravar (o arquivo antigo fica como estava).
ui_write_file() {
  local file="$1" target n=0 tmp
  while [ -L "$file" ] && [ "$n" -lt 20 ]; do
    target="$(readlink "$file")" || break
    case "$target" in
      /*) file="$target" ;;
      *) file="$(dirname "$file")/$target" ;;
    esac
    n=$((n + 1))
  done
  tmp="$file.ui-tmp"
  rm -f "$tmp" 2>/dev/null
  if [ -f "$file" ]; then
    cp -p "$file" "$tmp" 2>/dev/null || true
  fi
  if cat >"$tmp" 2>/dev/null && mv -f "$tmp" "$file" 2>/dev/null; then
    return 0
  fi
  rm -f "$tmp" 2>/dev/null
  return 1
}
