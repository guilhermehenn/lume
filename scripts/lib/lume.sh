#!/bin/bash
# O que a configuração do Lume tem em comum no macOS e no Linux: opções, modos, plano, o projeto
# em si (interface, Python, dependências, banco, testes e verificação) e o resumo.
# Usado por scripts/configurar-macos.sh e scripts/configurar-linux.sh, depois de scripts/lib/ui.sh.
# Compatível com o bash 3.2 do macOS.
# shellcheck shell=bash

LUME_PYTHON="3.13"
LUME_MIN_UV="0.5.0"
LUME_MIN_NODE=22
LUME_MIN_FREE_GB=2
LUME_MARK_BEGIN="# >>> lume (gerado pelo setup do projeto) >>>"
LUME_MARK_END="# <<< lume <<<"

lume_init() {
  LUME_ROOT="$1"
  LUME_BACKEND="$LUME_ROOT/backend"
  LUME_FRONTEND="$LUME_ROOT/frontend"
  LUME_LOGS="$LUME_ROOT/scripts/logs"
  LUME_VERSION="$(sed -n 's/^__version__ = "\(.*\)"$/\1/p' "$LUME_BACKEND/app/__init__.py" 2>/dev/null || true)"
  LUME_COMPONENTS=""
  LUME_PENDING=0
  LUME_TOOLS=1 LUME_TESTS=1 LUME_DIAG=0 LUME_MODE_SET=0 LUME_VSCODE=0 LUME_SHORTCUT="" LUME_HELP=0
  # Nenhum nome de configuração do Lume (LUME_PORT, LUME_DATA_DIR…) aqui: se ele veio do ambiente,
  # o bash continua exportando a variável, e o valor do script iria para o app
  # (test_scripts.py confere).
  LUME_DATA_PATH=""
  LUME_TESTS_FAILED=0
  LUME_ORIGINAL_PATH="$PATH"
  export PYTHONUTF8=1 PYTHONUNBUFFERED=1
  export npm_config_update_notifier=false npm_config_fund=false
  export PATH="$HOME/.local/bin:$PATH"
}

# ---------------------------------------------------------------- opções e modos

lume_parse_args() {
  LUME_TOOLS=1 LUME_TESTS=1 LUME_DIAG=0 LUME_MODE_SET=0 LUME_VSCODE=0 LUME_SHORTCUT="" LUME_HELP=0
  LUME_BAD_ARG=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --sim | -y | --yes) UI_ASSUME_YES=1 ;;
      --modo)
        shift
        lume_set_mode "${1:-}" || return 2
        ;;
      --modo=*) lume_set_mode "${1#*=}" || return 2 ;;
      --completa) lume_set_mode completa ;;
      --rapida | --rápida) lume_set_mode rapida ;;
      --diagnostico | --diagnóstico) lume_set_mode diagnostico ;;
      --pular-testes) LUME_TESTS=0 LUME_MODE_SET=1 ;;
      --sem-ferramentas) LUME_TOOLS=0 LUME_MODE_SET=1 ;;
      --com-vscode) LUME_VSCODE=1 ;;
      --atalho) LUME_SHORTCUT=1 ;;
      --sem-atalho) LUME_SHORTCUT=0 ;;
      --detalhes | --verbose | -v) UI_VERBOSE=1 ;;
      --sem-cor | --no-color) UI_NO_COLOR=1 ;;
      -h | --help | --ajuda) LUME_HELP=1 ;;
      *)
        LUME_BAD_ARG="$1"
        return 2
        ;;
    esac
    shift
  done
  return 0
}

lume_set_mode() {
  LUME_MODE_SET=1
  case "$1" in
    completa) LUME_TOOLS=1 LUME_TESTS=1 ;;
    rapida | rápida) LUME_TOOLS=1 LUME_TESTS=0 ;;
    projeto) LUME_TOOLS=0 LUME_TESTS=1 ;;
    diagnostico | diagnóstico) LUME_DIAG=1 ;;
    *)
      LUME_BAD_ARG="--modo ${1:-(vazio)}"
      return 2
      ;;
  esac
}

# A ajuda é o cabeçalho de comentários do script que chamou.
lume_usage() {
  awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$1"
}

lume_bad_arg() {
  printf 'Opção desconhecida: %s\n\n' "$LUME_BAD_ARG" >&2
  lume_usage "$1" >&2
}

lume_choose_mode() {
  if [ "$LUME_MODE_SET" -eq 0 ]; then
    ui_menu "Como você quer configurar?" 1 \
      "1|Completa|instala o que faltar, testa e verifica" \
      "2|Rápida|o mesmo, sem os testes automáticos" \
      "3|Só o projeto|não instala programas (precisa do uv)" \
      "4|Diagnóstico|só confere o que há; não muda nada" \
      "0|Sair|"
    case "$UI_CHOICE" in
      2) LUME_TESTS=0 ;;
      3) LUME_TOOLS=0 ;;
      4) LUME_DIAG=1 ;;
      0)
        printf '\n'
        exit 0
        ;;
    esac
  fi
  printf '\n'
  ui_kv "Modo" "$(lume_mode_label)"
}

lume_mode_label() {
  if [ "$LUME_DIAG" -eq 1 ]; then
    printf 'Diagnóstico (só confere; não muda nada)'
  elif [ "$LUME_TOOLS" -eq 1 ] && [ "$LUME_TESTS" -eq 1 ]; then
    printf 'Completa'
  elif [ "$LUME_TOOLS" -eq 1 ]; then
    printf 'Rápida (sem os testes automáticos)'
  elif [ "$LUME_TESTS" -eq 1 ]; then
    printf 'Só o projeto (não instala programas)'
  else
    printf 'Só o projeto, sem os testes automáticos'
  fi
}

# ---------------------------------------------------------------- plano e diagnóstico

# lume_row ação "Nome" "detalhe" ["detalhe no diagnóstico"]
# No plano, é uma linha do "O que vai acontecer". No diagnóstico, o que seria instalado ou
# atualizado vira uma pendência, e o que só roda na configuração não aparece.
lume_row() {
  local action="$1" name="$2" detail="$3"
  if [ "$LUME_DIAG" -eq 1 ]; then
    detail="${4:-$3}"
    case "$action" in
      run | ask) return 0 ;;
      install | update | warn)
        action=warn
        LUME_PENDING=$((LUME_PENDING + 1))
        ;;
    esac
  fi
  ui_plan_row "$action" "$name" "$detail"
}

# O código da interface está aqui (clone do repositório). O ZIP da página de versões traz a
# interface pronta (frontend/dist) e não traz o código dela (frontend/src): compilar ali falharia.
lume_front_source() {
  [ -f "$LUME_FRONTEND/package.json" ] && [ -d "$LUME_FRONTEND/src" ]
}

# Os testes automáticos estão aqui. O ZIP da página de versões não traz backend/tests: sem a
# pasta, o pytest sai com o código 5 e a configuração avisaria de uma falha que não existe.
lume_has_tests() {
  [ -d "$LUME_BACKEND/tests" ]
}

# Linhas do projeto no plano. LUME_NPM_PLANNED=1 quando o npm existe ou vai ser instalado.
lume_plan_project() {
  local tests_detail="npm ci e compilação"
  [ "$LUME_TESTS" -eq 0 ] || tests_detail="npm ci, testes e compilação"
  if ! lume_front_source; then
    lume_row ok "Interface" "a que veio pronta no pacote"
  elif [ "${LUME_NPM_PLANNED:-0}" -eq 1 ]; then
    lume_row run "Interface" "$tests_detail"
  elif [ -f "$LUME_FRONTEND/dist/index.html" ]; then
    lume_row warn "Interface" "sem npm: usa a que veio pronta no pacote"
  else
    lume_row warn "Interface" "sem npm e sem interface pronta: a configuração vai parar"
  fi
  lume_row run "Python $LUME_PYTHON" "pelo uv, separado do Python do sistema"
  lume_row run "Dependências" "versões travadas no uv.lock (backend/.venv)"
  lume_row run "Banco e backup" "cria ou atualiza; seus dados são mantidos"
  if [ "$LUME_TESTS" -eq 0 ]; then
    lume_row skip "Testes" "ficam de fora nesta execução"
  elif ! lume_has_tests; then
    lume_row skip "Testes" "não vêm neste pacote"
  else
    lume_row run "Testes" "back-end e interface"
  fi
  lume_row run "Verificação final" "Python, SQLite, pasta de dados, banco e backups"
}

# A parte do projeto no diagnóstico (só leitura).
lume_diag_project() {
  ui_title "Projeto"
  if [ -f "$LUME_FRONTEND/dist/index.html" ]; then
    lume_row ok "Interface" "compilada (frontend/dist)"
  else
    lume_row install "Interface" "não compilada" "não compilada; a configuração compila"
  fi
  if [ -d "$LUME_BACKEND/.venv" ]; then
    lume_row ok "Back-end" "ambiente pronto (backend/.venv)"
  else
    lume_row install "Back-end" "não configurado" "não configurado; a configuração prepara"
  fi
  if [ -d "$LUME_BACKEND/.venv" ] && ui_has uv; then
    ui_title "Verificação"
    local out code=0
    out="$(cd "$LUME_BACKEND" && uv run --no-sync python -m app.cli doctor 2>&1)" || code=$?
    ui_log "$out"
    lume_render "$out"
    if [ "$code" -ne 0 ]; then
      LUME_PENDING=$((LUME_PENDING + 1))
    fi
  fi
}

# Fecha o diagnóstico com a caixa do resultado.
lume_diag_result() {
  local configure="$1"
  ui_warnings
  if [ "$LUME_PENDING" -eq 0 ] && [ "$UI_WARN_COUNT" -eq 0 ]; then
    ui_result ok "Tudo certo" "Nada a fazer. Para abrir o app: $2"
  elif [ "$LUME_PENDING" -eq 0 ]; then
    ui_result ok "Tudo certo" "Nenhuma pendência; $(lume_plural "$UI_WARN_COUNT" aviso avisos) acima. Para abrir o app: $2"
  else
    ui_result warn "Diagnóstico concluído" "$(lume_plural "$LUME_PENDING" pendência pendências) e $(lume_plural "$UI_WARN_COUNT" aviso avisos). A configuração resolve o que estiver ao alcance dela: $configure"
  fi
  ui_kv "Log" "$UI_LOG_FILE"
  printf '\n'
}

# Pergunta, antes de começar, se tudo bem seguir com o plano (só com alguém no terminal).
# Um plano que não tem como dar certo para aqui, antes de mudar qualquer coisa.
lume_confirm_plan() {
  if [ "$LUME_TOOLS" -eq 0 ] && ! ui_has uv; then
    ui_fail "O modo \"Só o projeto\" precisa do uv, e ele não está instalado." "Rode no modo completo, que instala o uv, ou instale o uv antes: https://docs.astral.sh/uv/"
  fi
  [ "$UI_INTERACTIVE" -eq 1 ] || return 0
  printf '\n'
  if ! ui_confirm "Começar?" s; then
    printf '\n  Nada foi alterado.\n\n'
    exit 0
  fi
}

# ---------------------------------------------------------------- utilidades

# lume_plural 2 aviso avisos  ->  "2 avisos"
lume_plural() {
  if [ "$1" -eq 1 ]; then printf '1 %s' "$2"; else printf '%s %s' "$1" "$3"; fi
}

lume_fetch() {
  curl -fsSL --retry 3 --connect-timeout 20 --proto '=https' --tlsv1.2 -o "$2" "$1"
}

# lume_run_installer "Descrição" URL shell  ->  baixa o instalador e roda (nunca pela metade)
lume_run_installer() {
  local desc="$1" url="$2" shell="$3" tmp code=0
  tmp="$(mktemp "${TMPDIR:-/tmp}/lume-instalador.XXXXXX")"
  if ! ui_run "Download do instalador ($url)" lume_fetch "$url" "$tmp"; then
    rm -f "$tmp"
    return 1
  fi
  ui_run "$desc" "$shell" "$tmp" || code=$?
  rm -f "$tmp"
  return "$code"
}

lume_check_disk() {
  local free_kb
  free_kb="$(df -Pk "$LUME_ROOT" 2>/dev/null | awk 'NR==2 {print $4}')"
  case "$free_kb" in
    '' | *[!0-9]*) ;;
    *)
      if [ "$free_kb" -lt $((LUME_MIN_FREE_GB * 1024 * 1024)) ]; then
        ui_warn "Pouco espaço livre no disco ($((free_kb / 1024)) MB). Recomendado: ${LUME_MIN_FREE_GB} GB ou mais."
      else
        ui_ok "Espaço livre: $((free_kb / 1024 / 1024)) GB"
      fi
      ;;
  esac
}

lume_check_cloud_folder() {
  case "$LUME_ROOT" in
    *"Mobile Documents"* | *CloudStorage* | *Dropbox* | *"Google Drive"* | *OneDrive* | *Nextcloud* | *pCloud* | *MEGA*)
      ui_warn "O projeto está numa pasta sincronizada com a nuvem. Funciona, mas a sincronização de .venv e node_modules deixa tudo lento. Prefira algo como ~/Projetos/lume."
      ;;
  esac
}

# lume_check_internet  ->  0 se pypi.org responde (sem curl, não dá para saber: 0 também)
lume_check_internet() {
  ui_has curl || return 0
  if curl -fsS --max-time 20 -o /dev/null https://pypi.org/simple/ 2>/dev/null; then
    ui_ok "Internet ok (pypi.org)"
    return 0
  fi
  return 1
}

lume_node_version() {
  ui_version "$(node --version 2>/dev/null || true)"
}

lume_node_major() {
  local v
  v="$(lume_node_version)"
  echo "${v%%.*}"
}

lume_uv_version() {
  ui_version "$(uv --version 2>/dev/null || true)"
}

# A versão LTS mais nova na lista oficial do nodejs.org ("v24.11.1"); vazio sem internet.
lume_node_lts() {
  local json line re='"version":"(v[0-9]+\.[0-9]+\.[0-9]+)"'
  json="$(curl -fsSL --max-time 20 --proto '=https' https://nodejs.org/dist/index.json 2>/dev/null)" || return 0
  line="$(printf '%s' "$json" | tr '{' '\n' | grep -m1 '"lts":"' || true)"
  if [[ "$line" =~ $re ]]; then
    echo "${BASH_REMATCH[1]}"
  fi
  return 0
}

# lume_profile_block arquivo "linhas"  ->  mantém um bloco nosso no arquivo de perfil do shell.
# A troca é de uma vez (ui_write_file): fechar a janela no meio não deixa o perfil pela metade.
lume_profile_block() {
  local profile="$1" lines="$2" tmp
  [ -n "$lines" ] || return 0
  touch "$profile"
  tmp="$(mktemp "${TMPDIR:-/tmp}/lume-perfil.XXXXXX")"
  awk -v b="$LUME_MARK_BEGIN" -v e="$LUME_MARK_END" '$0==b{skip=1;next} $0==e{skip=0;next} !skip' "$profile" >"$tmp"
  {
    printf '%s\n' "$LUME_MARK_BEGIN"
    printf '%s' "$lines"
    printf '%s\n' "$LUME_MARK_END"
  } >>"$tmp"
  if ! cmp -s "$tmp" "$profile"; then
    cp -p "$profile" "$profile.bak-lume"
    if ui_write_file "$profile" <"$tmp"; then
      ui_info "Atualizei o $profile para os terminais novos acharem as ferramentas (cópia em $profile.bak-lume)."
    else
      ui_warn "Não consegui atualizar o $profile. Terminais novos podem não achar o uv ou o Node.js: rode a configuração de novo."
    fi
  fi
  rm -f "$tmp"
}

# lume_install_linux_icons  ->  instala o ícone do Lume no tema hicolor do usuário
# (~/.local/share/icons/hicolor): os PNG de 16 a 512 px, o SVG escalável e o simbólico, de
# icones/linux. Assim o menu, o painel e o dock escolhem o tamanho certo (Icon=lume no .desktop).
# Cada arquivo é trocado de uma vez (ui_write_file). Devolve 1 se algum não pôde ser gravado.
lume_install_linux_icons() {
  local src="$LUME_ROOT/icones/linux/hicolor" dest="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor"
  local rel failed=0 count=0
  [ -d "$src" ] || return 1
  while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    if mkdir -p "$dest/$(dirname "$rel")" 2>/dev/null && ui_write_file "$dest/$rel" <"$src/$rel"; then
      count=$((count + 1))
    else
      failed=1
    fi
  done <<EOF
$(cd "$src" && find . -type f \( -name 'lume.png' -o -name 'lume.svg' -o -name 'lume-symbolic.svg' \) | sed 's#^\./##' | sort)
EOF
  [ "$count" -gt 0 ] || failed=1
  # Um cache do tema mais velho que a pasta é ignorado (o sistema lê as pastas); se há um, refaz.
  touch "$dest" 2>/dev/null || true
  if [ -f "$dest/icon-theme.cache" ] && ui_has gtk-update-icon-cache; then
    gtk-update-icon-cache -q -f -t "$dest" >/dev/null 2>&1 || true
  fi
  return "$failed"
}

# Saída do app.cli com as marcas do padrão: "[ ok  ]" -> ✓, "[aviso]" -> !, "[falha]" -> ✗,
# "[info ]" -> ›.
lume_render() {
  local line text
  while IFS= read -r line; do
    text="$(printf '%s' "$line" | sed 's/^ *//; s/:   */: /')"
    [ -n "$text" ] || continue
    case "$text" in
      "[ ok  ] "*) ui_ok "${text#"[ ok  ] "}" ;;
      "[aviso] "*) ui_warn "${text#"[aviso] "}" ;;
      "[falha] "*) ui_error "${text#"[falha] "}" ;;
      "[info ] "*) ui_info "${text#"[info ] "}" ;;
      *) ui_info "$text" ;;
    esac
  done <<EOF
$1
EOF
}

# ---------------------------------------------------------------- resumo

# lume_component "Nome" "valor" tipo ["situação"]
# tipos: kept (já estava), new (instalado agora), upd (atualizado), ok, warn, skip
lume_component() {
  LUME_COMPONENTS="${LUME_COMPONENTS}$1|$2|$3|${4:-}"$'\n'
}

lume_summary() {
  ui_title "Resumo"
  local name value kind label color glyph
  while IFS='|' read -r name value kind label; do
    [ -n "$name" ] || continue
    case "$kind" in
      kept) color="$C_OK" glyph="$G_OK" label="${label:-já estava}" ;;
      new) color="$C_OK" glyph="$G_OK" label="${label:-instalado agora}" ;;
      upd) color="$C_OK" glyph="$G_OK" label="${label:-atualizado}" ;;
      ok) color="$C_OK" glyph="$G_OK" ;;
      warn) color="$C_WARN" glyph="$G_WARN" label="${label:-veja os avisos}" ;;
      *) color="$C_DIM" glyph="-" label="${label:-fora desta vez}" ;;
    esac
    ui_row "$name" "$value" "$glyph $label" "$color"
  done <<EOF
$LUME_COMPONENTS
EOF
}

# ---------------------------------------------------------------- etapas do projeto

# Com o app aberto, a configuração mexeria na pasta de dados e nas bibliotecas que ele usa.
lume_check_app_closed() {
  [ -d "$LUME_BACKEND/.venv" ] || return 0
  ui_has uv || return 0
  local out code=0
  # Uma falha aqui (ambiente antigo ou quebrado) não impede a configuração: só o código 3 importa.
  out="$(cd "$LUME_BACKEND" && uv run --no-sync python -m app.cli aberto 2>/dev/null)" || code=$?
  if [ "$code" -eq 3 ]; then
    ui_fail "$(printf '%s' "$out" | sed 's/^ *//')" "Feche a janela do Lume (ou pare o app com Ctrl+C) e rode a configuração de novo."
  fi
  return 0
}

lume_step_uv_check() {
  local version
  version="$(lume_uv_version)"
  if [ -z "$version" ]; then
    ui_fail "O uv não ficou disponível neste terminal." "Feche o terminal, abra um novo e rode a configuração de novo."
  fi
  if ! ui_version_ge "$version" "$LUME_MIN_UV"; then
    ui_info "uv $version é antigo (precisa do $LUME_MIN_UV ou mais novo)."
    if [ "$LUME_TOOLS" -eq 0 ] || ! ui_run "Atualização do uv (uv self update)" uv self update; then
      ui_fail "É preciso o uv $LUME_MIN_UV ou mais novo (este é o $version)." "Atualize o uv pelo mesmo caminho por onde ele foi instalado (por exemplo: pipx upgrade uv) e rode de novo."
    fi
    version="$(lume_uv_version)"
    LUME_UV_KIND=upd
  fi
  ui_ok "uv $version"
  lume_component "uv" "$version" "${LUME_UV_KIND:-kept}"
}

lume_step_frontend() {
  ui_step "Interface (front-end)"
  if ! lume_front_source; then
    lume_dist_recover
    [ -f "$LUME_FRONTEND/dist/index.html" ] ||
      ui_fail "Este pacote veio sem a interface (frontend/dist)." "Baixe o ZIP de novo na página de versões do Lume e extraia numa pasta vazia."
    ui_ok "Este pacote traz a interface pronta."
    lume_component "Interface" "a que veio pronta" ok "pronta"
    return 0
  fi
  local has_dist=0 fresh="$LUME_FRONTEND/dist.novo" ok=1
  # Sobras de uma configuração fechada no meio: a compilação pela metade vai embora e, se a
  # janela fechou bem na troca, a interface anterior volta para o lugar.
  rm -rf "$fresh"
  lume_dist_recover
  [ ! -f "$LUME_FRONTEND/dist/index.html" ] || has_dist=1
  if ! ui_has npm; then
    if [ "$has_dist" -eq 1 ]; then
      ui_warn "Sem o npm, a interface não foi compilada: o app usa a que veio pronta no pacote."
      lume_component "Interface" "a que veio pronta" warn
      return 0
    fi
    ui_fail "Não há o npm nem uma interface já compilada." "Instale o Node.js LTS (o modo completo desta configuração instala) e rode de novo."
  fi

  # A compilação vai para dist.novo; a interface em uso (dist) só é trocada no fim, já completa.
  cd "$LUME_FRONTEND"
  ui_run "Bibliotecas da interface (npm ci)" npm ci --no-audit --no-fund || ok=0
  if [ "$ok" -eq 1 ] && [ "$LUME_TESTS" -eq 1 ]; then
    ui_run "Testes da interface" npm run test:unit || ok=0
  fi
  if [ "$ok" -eq 1 ]; then
    ui_run "Compilação da interface" npm run build:dist-novo || ok=0
  fi
  cd "$LUME_ROOT"
  [ "$ok" -eq 0 ] || [ -f "$fresh/index.html" ] || ok=0

  if [ "$ok" -eq 1 ]; then
    lume_dist_swap
    lume_component "Interface" "frontend/dist" new "compilada agora"
    return 0
  fi
  rm -rf "$fresh"
  if [ "$has_dist" -eq 0 ]; then
    ui_fail "Não foi possível compilar a interface." "Veja as últimas linhas acima e o log. Falhas de rede costumam passar rodando de novo."
  fi
  ui_warn "A compilação da interface falhou; mantive a que já estava pronta, e o app funciona normalmente."
  lume_component "Interface" "a que já estava pronta" warn
}

# A interface compilada nova (dist.novo) entra no lugar da atual (dist) em duas trocas de nome,
# com a anterior guardada em dist.anterior até o fim. Fechar a janela em qualquer ponto deixa
# uma interface inteira: a nova, a atual, ou a anterior em dist.anterior (que lume_dist_recover,
# o iniciar e o próprio app usam).
lume_dist_swap() {
  local dist="$LUME_FRONTEND/dist" old="$LUME_FRONTEND/dist.anterior"
  rm -rf "$old"
  [ ! -e "$dist" ] || mv "$dist" "$old"
  mv "$LUME_FRONTEND/dist.novo" "$dist"
  rm -rf "$old"
}

# Sem frontend/dist, mas com a cópia anterior guardada (a janela fechou bem na troca): volta com ela.
lume_dist_recover() {
  local dist="$LUME_FRONTEND/dist" old="$LUME_FRONTEND/dist.anterior"
  if [ -f "$old/index.html" ] && [ ! -f "$dist/index.html" ]; then
    rm -rf "$dist"
    mv "$old" "$dist"
  elif [ -f "$dist/index.html" ] && [ -e "$old" ]; then
    rm -rf "$old"
  fi
}

lume_step_python() {
  ui_step "Python $LUME_PYTHON"
  local kind=new py version
  if uv python find "$LUME_PYTHON" >/dev/null 2>&1; then kind=kept; fi
  ui_run "Python $LUME_PYTHON pelo uv (separado do Python do sistema)" uv python install "$LUME_PYTHON" ||
    ui_fail "Não foi possível instalar o Python $LUME_PYTHON." "O uv baixa o Python do GitHub (github.com). Verifique a internet ou o proxy e rode de novo."
  py="$(uv python find "$LUME_PYTHON" 2>/dev/null || true)"
  version="$(ui_version "$("$py" --version 2>&1 || true)")"
  lume_component "Python" "${version:-$LUME_PYTHON}" "$kind"
}

lume_step_deps() {
  ui_step "Dependências do back-end"
  cd "$LUME_BACKEND"
  ui_run "Versões travadas no uv.lock (backend/.venv)" uv sync --locked ||
    ui_fail "Não foi possível instalar as dependências do back-end." "Verifique a internet ou o proxy (o uv baixa de pypi.org). Se o erro falar do uv.lock, baixe o pacote de novo: ele pode ter vindo incompleto."
  cd "$LUME_ROOT"
}

lume_step_data() {
  ui_step "Banco de dados e backup"
  local out code=0
  out="$(cd "$LUME_BACKEND" && uv run --frozen python -m app.cli setup 2>&1)" || code=$?
  ui_log "$out"
  lume_render "$out"
  if [ "$code" -eq 3 ]; then
    ui_fail "O Lume está aberto." "Feche a janela do Lume e rode a configuração de novo."
  elif [ "$code" -ne 0 ]; then
    ui_fail "Não foi possível preparar o banco de dados (código $code)." "Veja a mensagem acima. Seus dados não foram apagados: a configuração nunca apaga a pasta de dados."
  fi
  LUME_DATA_PATH="$(printf '%s\n' "$out" | sed -n 's/^ *Pasta de dados: *//p' | head -n 1)"
  local shown="${LUME_DATA_PATH:-pasta de dados}"
  case "$shown" in "$HOME"/*) shown="~${shown#"$HOME"}" ;; esac
  lume_component "Banco e backup" "$shown" ok "pronto"
}

# Um teste que falha não impede o app de funcionar: vira aviso, e a configuração vai até o fim.
lume_step_tests() {
  ui_step "Testes automáticos"
  local passed failed code=0
  cd "$LUME_BACKEND"
  ui_run "Testes do back-end (pytest)" uv run --frozen pytest || code=$?
  cd "$LUME_ROOT"
  passed="$(tail -n 30 "$UI_LOG_FILE" | sed -n 's/.* \([0-9][0-9]*\) passed.*/\1/p' | tail -n 1)"
  failed="$(tail -n 30 "$UI_LOG_FILE" | sed -n 's/.* \([0-9][0-9]*\) failed.*/\1/p' | tail -n 1)"
  if [ "$code" -eq 0 ]; then
    lume_component "Testes" "${passed:-todos} do back-end" ok "passaram"
    return 0
  fi
  LUME_TESTS_FAILED=1
  local what="Algum teste do back-end falhou" value="com falha"
  case "$failed" in
    1) what="1 teste do back-end falhou" value="1 falhou" ;;
    '') ;;
    *) what="$failed testes do back-end falharam" value="$failed falharam" ;;
  esac
  ui_warn "$what. O app deve funcionar, mas mande o log para quem mantém o projeto: numa cópia limpa isso não deveria acontecer."
  lume_component "Testes" "$value" warn "veja os avisos"
}

lume_step_doctor() {
  ui_step "Verificação final"
  local out code=0
  out="$(cd "$LUME_BACKEND" && uv run --frozen python -m app.cli doctor 2>&1)" || code=$?
  ui_log "$out"
  lume_render "$out"
  if [ "$code" -ne 0 ]; then
    ui_fail "A verificação final encontrou problemas (marcados acima)." "Corrija o que foi apontado e rode a configuração de novo. Se não souber o que fazer, mande o log para quem mantém o projeto."
  fi
}

# Fecha a configuração: resumo, avisos e a caixa com o próximo passo.
lume_finish() {
  local open_hint="$1"
  lume_summary
  ui_warnings
  if [ "$LUME_TESTS_FAILED" -eq 1 ]; then
    ui_result warn "Ambiente pronto, com avisos" "Para abrir o app: $open_hint" "Algum teste automático falhou (veja os avisos): mande o log para quem mantém o projeto." "Tempo: $(ui_elapsed)."
  else
    ui_result ok "Ambiente pronto" "Para abrir o app: $open_hint" "Tempo: $(ui_elapsed)."
  fi
  ui_kv "Log" "$UI_LOG_FILE"
  printf '\n'
}

# ---------------------------------------------------------------- abrir o app

# lume_start SCRIPT CONFIGURAR [argumentos...]
# O que os scripts iniciar-* fazem no macOS e no Linux: confere o ambiente (rápido, sem abrir o
# Python), põe as bibliotecas em dia e entrega a janela para o app, que continua no mesmo padrão
# (app/core/terminal.py). Opções do padrão: --ajuda, --sem-cor, --detalhes, --sem-navegador e
# --porta N; as do app (--dev, --no-browser, --port N) passam direto. Devolve o código do app.
lume_start() {
  local script="$1" configure="$2" arg count help=0 dev=0
  shift 2
  count=$#
  while [ "$count" -gt 0 ]; do
    arg="$1"
    shift
    count=$((count - 1))
    case "$arg" in
      -h | --help | --ajuda) help=1 ;;
      --sem-cor | --no-color) UI_NO_COLOR=1 ;;
      --detalhes | --verbose | -v) UI_VERBOSE=1 ;;
      --sem-navegador | --no-browser) set -- ${1+"$@"} --no-browser ;;
      --dev)
        dev=1
        set -- ${1+"$@"} --dev
        ;;
      --porta | --port)
        if [ "$count" -eq 0 ] || ! [ "${1:-x}" -ge 1 ] 2>/dev/null; then
          printf 'A opção %s precisa de um número de porta, por exemplo: %s 8770\n\n' "$arg" "$arg" >&2
          lume_usage "$script" >&2
          return 2
        fi
        set -- ${1+"$@"} --port "$1"
        shift
        count=$((count - 1))
        ;;
      --porta=* | --port=*) set -- ${1+"$@"} "--port=${arg#*=}" ;;
      *)
        printf 'Opção desconhecida: %s\n\n' "$arg" >&2
        lume_usage "$script" >&2
        return 2
        ;;
    esac
  done
  if [ "$help" -eq 1 ]; then
    lume_usage "$script"
    return 0
  fi

  # Um log só, reescrito a cada abertura (os registros do app ficam na pasta de dados).
  ui_init "$(basename "$script" .sh)" "$LUME_LOGS/$(basename "$script" .sh).log"
  # O app segue as mesmas escolhas de cor e de símbolos.
  [ "$UI_NO_COLOR" -eq 0 ] || export NO_COLOR=1
  [ "$UI_UNICODE" -eq 1 ] || export UI_ASCII=1
  ui_banner "Lume" "versão ${LUME_VERSION:-?} · suas finanças, com clareza"

  # Conferências rápidas: nada aqui abre o Python.
  if ! ui_has uv; then
    ui_fail "O uv não foi encontrado." "Rode a configuração, na pasta do projeto: $configure"
  fi
  if [ ! -d "$LUME_BACKEND/.venv" ] || [ ! -f "$LUME_BACKEND/uv.lock" ]; then
    ui_fail "O Lume ainda não foi configurado neste computador." "Rode a configuração, na pasta do projeto: $configure"
  fi
  local dist="$LUME_FRONTEND/dist/index.html" interface="interface compilada"
  lume_dist_recover
  if [ ! -f "$dist" ]; then
    if [ "$dev" -eq 0 ]; then
      ui_fail "A interface ainda não foi compilada (frontend/dist)." "Rode a configuração, que compila a interface: $configure"
    fi
    interface="interface pelo npm run dev"
  fi
  ui_ok "Ambiente pronto: uv $(lume_uv_version), back-end e $interface"
  # Num clone do Git, código da interface mais novo que a compilação: alguém atualizou e não
  # compilou. (No ZIP da versão, a interface já vem pronta.)
  if [ -f "$dist" ] && [ -d "$LUME_ROOT/.git" ] && [ -d "$LUME_FRONTEND/src" ] && [ "$dev" -eq 0 ] &&
    [ -n "$(find "$LUME_FRONTEND/src" -type f -newer "$dist" 2>/dev/null | head -n 1)" ]; then
    ui_warn "O código da interface mudou depois da última compilação. Para ver as mudanças, rode a configuração de novo ($configure)."
  fi

  # Bibliotecas: depois de uma atualização, as que faltarem são instaladas aqui (precisa de
  # internet só nesse caso).
  cd "$LUME_BACKEND" || return 1
  if ! ui_run "Bibliotecas do back-end" uv sync --frozen; then
    ui_fail "Não foi possível conferir as bibliotecas do back-end." "Se você acabou de atualizar o Lume, conecte-se à internet e abra de novo, ou rode a configuração: $configure"
  fi

  [ "$UI_TTY" -eq 0 ] || printf '\033]0;%s\007' "Lume (aberto) - feche esta janela para encerrar"
  # Ctrl+C é para o app (ele encerra e avisa); aqui, só espera ele terminar.
  trap ':' INT TERM
  local code=0
  uv run --frozen --no-sync python -m app ${1+"$@"} || code=$?
  trap 'ui__interrupted' INT TERM
  return "$code"
}

# ---------------------------------------------------------------- backup

# Pasta de documentos da pessoa: o destino sugerido para o pacote.
lume_documents_dir() {
  local dir=""
  if [ "$(uname -s)" != "Darwin" ] && ui_has xdg-user-dir; then
    dir="$(xdg-user-dir DOCUMENTS 2>/dev/null || true)"
    [ "$dir" != "$HOME" ] || dir=""
  fi
  if [ -z "$dir" ]; then
    for dir in "$HOME/Documents" "$HOME/Documentos" "$HOME"; do
      [ -d "$dir" ] && break
    done
  fi
  printf '%s' "$dir"
}

# O caminho como a pessoa reconhece: ~ no lugar da pasta pessoal.
lume_short_path() {
  case "$1" in
    "$HOME") printf '~' ;;
    "$HOME"/*) printf '~%s' "${1#"$HOME"}" ;;
    *) printf '%s' "$1" ;;
  esac
}

# Roda um comando do app.cli com o indicador e mostra as linhas dele no padrão (lume_render).
# A saída completa fica em LUME_CLI_OUTPUT; devolve o código do comando.
lume__cli_to() {
  local out="$1" code=0
  shift
  (cd "$LUME_BACKEND" && uv run --frozen --no-sync python -m app.cli "$@") >"$out" 2>&1 || code=$?
  cat "$out"
  return "$code"
}

lume_cli() {
  local desc="$1" tmp code=0
  shift
  tmp="$(mktemp "${TMPDIR:-/tmp}/lume-cli.XXXXXX")"
  if [ "${LUME_DETAILS:-0}" -eq 1 ]; then
    UI_RUN_REPORT=0 ui_run "$desc" lume__cli_to "$tmp" "$@" || code=$?
  else
    UI_RUN_REPORT=0 UI_RUN_SILENT=1 ui_run "$desc" lume__cli_to "$tmp" "$@" || code=$?
  fi
  LUME_CLI_OUTPUT="$(cat "$tmp")"
  rm -f "$tmp"
  # Com --detalhes, as linhas já apareceram como o comando as escreveu.
  [ "${LUME_DETAILS:-0}" -eq 1 ] || lume_render "$LUME_CLI_OUTPUT"
  return "$code"
}

# lume_backup SCRIPT CONFIGURAR ESTE_SCRIPT "Sistema" [argumentos...]
# O que os scripts backup-* fazem no macOS e no Linux. Três modos: backup agora (uma cópia
# verificada de cada cofre na pasta de backups do Lume), pacote (o mesmo, mais um .zip verificado
# para guardar fora do computador) e verificar (confere os backups que existem; só lê).
lume_backup() {
  local script="$1" configure="$2" self="$3" system="$4" mode="" dest="" help=0
  shift 4
  while [ $# -gt 0 ]; do
    case "$1" in
      --modo)
        shift
        mode="${1:-}"
        ;;
      --modo=*) mode="${1#*=}" ;;
      --agora) mode=agora ;;
      --pacote) mode=pacote ;;
      --verificar) mode=verificar ;;
      --destino)
        shift
        dest="${1:-}"
        if [ -z "$dest" ]; then
          printf 'A opção --destino precisa de uma pasta, por exemplo: --destino /media/PENDRIVE\n\n' >&2
          lume_usage "$script" >&2
          return 2
        fi
        ;;
      --destino=*) dest="${1#*=}" ;;
      --sim | -y | --yes) UI_ASSUME_YES=1 ;;
      --detalhes | --verbose | -v) UI_VERBOSE=1 LUME_DETAILS=1 ;;
      --sem-cor | --no-color) UI_NO_COLOR=1 ;;
      -h | --help | --ajuda) help=1 ;;
      *)
        printf 'Opção desconhecida: %s\n\n' "$1" >&2
        lume_usage "$script" >&2
        return 2
        ;;
    esac
    shift
  done
  case "$mode" in
    '' | agora | pacote | verificar) ;;
    *)
      printf 'Modo desconhecido: %s (use agora, pacote ou verificar)\n\n' "$mode" >&2
      lume_usage "$script" >&2
      return 2
      ;;
  esac
  if [ "$help" -eq 1 ]; then
    lume_usage "$script"
    return 0
  fi
  # --destino sozinho já diz o que a pessoa quer.
  [ -z "$dest" ] || [ -n "$mode" ] || mode=pacote

  ui_init "$(basename "$script" .sh)" "$LUME_LOGS"
  ui_trap_errors
  ui_banner "Lume · backup" "versão ${LUME_VERSION:-?} · $system"
  ui_kv "Log" "$UI_LOG_FILE"

  if ! ui_has uv; then
    ui_fail "O uv não foi encontrado." "Rode a configuração, na pasta do projeto: $configure"
  fi
  if [ ! -d "$LUME_BACKEND/.venv" ]; then
    ui_fail "O Lume ainda não foi configurado neste computador." "Rode a configuração, na pasta do projeto: $configure"
  fi

  # Onde estão os dados, os backups e a cópia extra (o app.cli info só lê).
  local info code=0 data_dir backups_dir extra retention
  info="$(cd "$LUME_BACKEND" && uv run --frozen --no-sync python -m app.cli info 2>&1)" || code=$?
  ui_log "$info"
  data_dir="$(printf '%s\n' "$info" | sed -n 's/^ *Pasta de dados: *//p' | head -n 1)"
  if [ "$code" -ne 0 ] || [ -z "$data_dir" ]; then
    ui_fail "Não consegui ler a configuração do Lume: $(printf '%s' "$info" | tail -n 1)" "Confira o arquivo .env da pasta backend ou rode a configuração de novo: $configure"
  fi
  backups_dir="$(printf '%s\n' "$info" | sed -n 's/^ *Backups: *//p' | head -n 1)"
  extra="$(printf '%s\n' "$info" | sed -n 's/^ *Cópia extra: *//p' | head -n 1)"
  [ "$extra" != "desativada" ] || extra=""
  retention="$(printf '%s\n' "$info" | sed -n 's/^ *Retenção: *//p' | head -n 1)"
  ui_kv "Dados" "$(lume_short_path "$data_dir")"

  local vaults=0 file
  for file in "$data_dir"/cofres/*.db; do
    if [ -f "$file" ]; then vaults=$((vaults + 1)); fi
  done

  if [ -z "$mode" ]; then
    ui_menu "O que você quer fazer?" 1 \
      "1|Backup agora|uma cópia verificada de cada cofre" \
      "2|Pacote|o backup e um .zip para pendrive, HD ou nuvem" \
      "3|Verificar|confere os backups; não muda nada" \
      "0|Sair|"
    case "$UI_CHOICE" in
      1) mode=agora ;;
      2) mode=pacote ;;
      3) mode=verificar ;;
      *)
        printf '\n'
        return 0
        ;;
    esac
  fi
  printf '\n'
  case "$mode" in
    agora) ui_kv "Modo" "Backup agora" ;;
    pacote) ui_kv "Modo" "Pacote para fora do computador" ;;
    *) ui_kv "Modo" "Verificar (só confere; não muda nada)" ;;
  esac

  if [ "$mode" = "verificar" ]; then
    ui_title "Backups"
    code=0
    lume_cli "Conferindo os backups" verificar-backups || code=$?
    ui_warnings
    if [ "$code" -ne 0 ]; then
      ui_result error "Há backup com problema" "O backup mais recente de algum cofre não passou na verificação (marcado acima). Faça um backup agora: $self --modo agora" "Se o problema continuar, mande o log para quem mantém o projeto."
    elif [ "$UI_WARN_COUNT" -gt 0 ]; then
      ui_result warn "Backups com avisos" "Veja os avisos acima. Um backup agora resolve os que dizem respeito à idade das cópias."
    else
      ui_result ok "Backups em dia" "Cada cofre tem cópias recentes e íntegras em $(lume_short_path "${backups_dir:-$data_dir/backups}")."
    fi
    ui_kv "Log" "$UI_LOG_FILE"
    printf '\n'
    return "$code"
  fi

  if [ "$mode" = "pacote" ]; then
    if [ -z "$dest" ]; then
      local suggestion
      suggestion="$extra"
      [ -n "$suggestion" ] && [ -d "$suggestion" ] || suggestion="$(lume_documents_dir)"
      [ "$UI_INTERACTIVE" -eq 0 ] || printf '\n'
      ui_ask "Onde salvar o pacote? (um pendrive, um HD externo ou uma pasta da nuvem)" "$(lume_short_path "$suggestion")"
      dest="$UI_ANSWER"
    fi
    case "$dest" in
      "~") dest="$HOME" ;;
      "~/"*) dest="$HOME/${dest#"~/"}" ;;
    esac
  fi

  ui_title "O que vai acontecer"
  if [ "$vaults" -eq 0 ]; then
    lume_row warn "Cofres" "ainda não há cofres: crie o primeiro no Lume"
  else
    lume_row run "Cofres" "$(lume_plural "$vaults" cofre cofres): uma cópia verificada de cada (pode ser com o Lume aberto)"
  fi
  lume_row run "Onde" "$(lume_short_path "${backups_dir:-$data_dir/backups}")${retention:+ (guarda $retention)}"
  if [ -n "$extra" ]; then
    lume_row run "Cópia extra" "também em $(lume_short_path "$extra")"
  fi
  if [ "$mode" = "pacote" ]; then
    lume_row install "Pacote .zip" "em $(lume_short_path "$dest"), conferido depois de gravado"
    lume_row warn "Atenção" "o pacote não é criptografado: guarde-o num lugar só seu"
  fi
  lume_row run "Verificação" "integridade de cada cópia e a data da mais recente"
  lume_confirm_plan

  local steps=2 backup_code=0 package_code=0 package_path="" package_size="" check_code=0
  [ "$mode" != "pacote" ] || steps=3
  ui_steps "$steps"

  ui_step "Backup de cada cofre"
  lume_cli "Cópias verificadas" backup --todos || backup_code=$?
  if [ "$backup_code" -eq 0 ]; then
    lume_component "Cofres" "$(lume_plural "$vaults" cofre cofres)" ok "copiados"
  else
    lume_component "Cofres" "$(lume_plural "$vaults" cofre cofres)" warn "algum ficou sem cópia"
  fi

  if [ "$mode" = "pacote" ]; then
    ui_step "Pacote para fora do computador"
    lume_cli "Pacote .zip (cópia, compressão e conferência)" pacote --destino "$dest" || package_code=$?
    package_path="$(printf '%s\n' "$LUME_CLI_OUTPUT" | sed -n 's/^ *\[ ok  \] Pacote salvo: \(.*\) (\([^)]*\))$/\1/p' | tail -n 1)"
    package_size="$(printf '%s\n' "$LUME_CLI_OUTPUT" | sed -n 's/^ *\[ ok  \] Pacote salvo: .* (\([^)]*\))$/\1/p' | tail -n 1)"
    if [ -z "$package_path" ]; then
      ui_fail "O pacote não foi criado." "Veja o motivo acima. Confira se a pasta existe, se há espaço e se o pendrive ou o HD está conectado, e rode de novo."
    fi
    lume_component "Pacote" "$(basename "$package_path") ($package_size)" new "salvo"
  fi

  ui_step "Verificação"
  lume_cli "Conferindo os backups" verificar-backups || check_code=$?
  if [ "$check_code" -eq 0 ]; then
    lume_component "Verificação" "cópias conferidas" ok "íntegras"
  else
    lume_component "Verificação" "cópias conferidas" warn "veja os avisos"
  fi

  lume_summary
  ui_warnings
  local where
  where="As cópias ficam em $(lume_short_path "${backups_dir:-$data_dir/backups}")."
  if [ "$backup_code" -ne 0 ] || [ "$package_code" -ne 0 ] || [ "$check_code" -ne 0 ]; then
    if [ -n "$package_path" ]; then
      ui_result warn "Backup feito, com falhas" "Algum cofre ficou de fora ou não passou na verificação (marcado acima)." "Pacote: $package_path" "Rode de novo; se a falha continuar, mande o log para quem mantém o projeto." "Tempo: $(ui_elapsed)."
    else
      ui_result warn "Backup feito, com falhas" "Algum cofre ficou de fora ou não passou na verificação (marcado acima)." "$where" "Rode de novo; se a falha continuar, mande o log para quem mantém o projeto." "Tempo: $(ui_elapsed)."
    fi
  elif [ -n "$package_path" ]; then
    ui_result ok "Backup feito" "Pacote: $package_path" "Guarde-o num lugar só seu: ele não é criptografado. Para restaurar, veja o LEIA-ME.txt dentro dele." "$where" "Tempo: $(ui_elapsed)."
  else
    ui_result ok "Backup feito" "$where" "Para ter uma cópia fora do computador, rode de novo e escolha Pacote." "Tempo: $(ui_elapsed)."
  fi
  ui_kv "Log" "$UI_LOG_FILE"
  printf '\n'
  return 0
}
