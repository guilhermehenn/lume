#!/bin/bash
# Configura o ambiente do Lume no macOS (12 Monterey ou mais novo; Apple Silicon ou Intel).
#
# Instala o que faltar e prepara o projeto para rodar:
#   - Homebrew        gerenciador de pacotes padrão do macOS (pergunta antes)
#   - Git             Ferramentas de Linha de Comando da Apple ou Homebrew
#   - uv              gerenciador do Python, pelo Homebrew ou pelo instalador oficial
#   - Python 3.13     pelo uv, separado do Python do sistema
#   - Node.js LTS     pelo Homebrew (só para compilar a interface)
#   - o projeto       interface, dependências, banco local + backup, testes e verificação
#   - atalho          Lume.command na Mesa (pergunta antes)
#
# Pode rodar quantas vezes quiser: o que já está pronto é mantido.
# Compatível com o bash 3.2 que vem no macOS.
#
# Uso:  bash configurar-macos.command [opções]   (ou bash scripts/configurar-macos.sh)
#   --modo M           completa (padrão), rapida, projeto ou diagnostico
#   --rapida           o mesmo que --modo rapida: sem os testes automáticos
#   --diagnostico      só confere o que há; não muda nada
#   --sem-ferramentas  não instala programas; só prepara o projeto (precisa do uv)
#   --pular-testes     não roda os testes automáticos
#   --sim, -y          responde "sim" a tudo e não mostra o menu (ex.: instala o Homebrew)
#   --atalho           cria o atalho sem perguntar (--sem-atalho: não cria)
#   --com-vscode       também instala o Visual Studio Code
#   --detalhes         mostra na tela a saída completa dos comandos
#   --sem-cor          sem cores (o mesmo que NO_COLOR=1)
#   --ajuda, -h        mostra esta ajuda

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=scripts/lib/ui.sh
. "$SCRIPT_DIR/lib/ui.sh"
# shellcheck source=scripts/lib/lume.sh
. "$SCRIPT_DIR/lib/lume.sh"

lume_init "$ROOT"
if ! lume_parse_args "$@"; then
  lume_bad_arg "$0"
  exit 2
fi
if [ "$LUME_HELP" -eq 1 ]; then
  lume_usage "$0"
  exit 0
fi

export HOMEBREW_NO_ENV_HINTS=1
export HOMEBREW_NO_INSTALL_CLEANUP=1

MACOS_VERSION=""
ARCH="$(uname -m)"
BREW=""
BREW_ACTION=""
GIT_ACTION=""
UV_ACTION=""
NODE_ACTION=""
PROFILE_LINES=""
OPEN_CMD="clique duas vezes em iniciar-macos.command"

find_brew() {
  if ui_has brew; then
    command -v brew
    return 0
  fi
  local candidate
  for candidate in /opt/homebrew/bin/brew /usr/local/bin/brew; do
    if [ -x "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  done
  return 0
}

has_git() {
  xcode-select -p >/dev/null 2>&1 && git --version >/dev/null 2>&1
}

# ---------------------------------------------------------------- sistema

preflight() {
  [ "$(uname -s)" = "Darwin" ] ||
    ui_fail "Este script é para macOS." "No Linux, use o configurar-linux.sh; no Windows, o configurar-windows.bat."
  [ "$EUID" -ne 0 ] ||
    ui_fail "Não rode a configuração com sudo." "Use o seu usuário normal: o macOS pede a senha de administrador quando precisar."
  MACOS_VERSION="$(sw_vers -productVersion)"
  if [ "${MACOS_VERSION%%.*}" -lt 12 ]; then
    ui_fail "macOS $MACOS_VERSION é antigo demais para o Lume." "É preciso o macOS 12 (Monterey) ou mais novo."
  fi
  if [ "$(sysctl -in sysctl.proc_translated 2>/dev/null || true)" = "1" ]; then
    ui_fail "O Terminal está rodando pelo Rosetta (modo Intel)." "No Finder, em Aplicativos > Utilitários, clique no Terminal com o botão direito > Obter Informações, desmarque \"Abrir com o Rosetta\" e rode de novo."
  fi
}

inspect() {
  BREW="$(find_brew)"
  BREW_ACTION=""
  if [ -z "$BREW" ] && [ "$LUME_TOOLS" -eq 1 ]; then
    BREW_ACTION="ask"
  fi

  GIT_ACTION=""
  has_git || GIT_ACTION="missing"

  UV_VERSION="$(lume_uv_version)"
  UV_ACTION=""
  if [ -z "$UV_VERSION" ]; then
    UV_ACTION="install"
  elif ! ui_version_ge "$UV_VERSION" "$LUME_MIN_UV"; then
    UV_ACTION="update"
  fi

  NODE_VERSION="$(lume_node_version)"
  NODE_ACTION=""
  local major
  major="$(lume_node_major)"
  if [ -z "$major" ] || [ "$major" -lt "$LUME_MIN_NODE" ] || ! ui_has npm; then
    NODE_ACTION="missing"
  fi
  plan_npm
}

# Com Homebrew (ou com ele para instalar), o Node.js entra; sem ele, a interface pronta é usada.
plan_npm() {
  LUME_NPM_PLANNED=0
  if [ -z "$NODE_ACTION" ]; then
    LUME_NPM_PLANNED=1
  elif [ "$LUME_TOOLS" -eq 1 ] && { [ -n "$BREW" ] || [ "$BREW_ACTION" = "install" ]; }; then
    LUME_NPM_PLANNED=1
  fi
}

brew_planned() {
  [ -n "$BREW" ] || [ "$BREW_ACTION" = "install" ]
}

plan_tools() {
  local arch_text="$ARCH"
  [ "$ARCH" != "arm64" ] || arch_text="Apple Silicon"
  [ "$ARCH" != "x86_64" ] || arch_text="Intel"
  lume_row ok "Sistema" "macOS $MACOS_VERSION · $arch_text"

  if [ -n "$BREW" ]; then
    lume_row ok "Homebrew" "$("$BREW" --version 2>/dev/null | awk 'NR==1 { print $2 }')"
  elif [ "$LUME_TOOLS" -eq 0 ]; then
    lume_row skip "Homebrew" "não instalado (este modo não instala programas)"
  else
    case "$BREW_ACTION" in
      install) lume_row install "Homebrew" "instalador oficial (brew.sh); pede a senha de administrador" ;;
      ask) lume_row ask "Homebrew" "pergunto agora" "não instalado" ;;
      *) lume_row skip "Homebrew" "não instalado (você preferiu sem ele)" "não instalado" ;;
    esac
  fi

  if [ -z "$GIT_ACTION" ]; then
    lume_row ok "Git" "$(ui_version "$(git --version)")"
  elif [ "$LUME_TOOLS" -eq 1 ] && brew_planned; then
    lume_row install "Git" "pelo Homebrew" "não instalado"
  else
    lume_row warn "Git" "não instalado (opcional; para instalar: xcode-select --install)"
  fi

  case "$UV_ACTION" in
    "") lume_row ok "uv" "$UV_VERSION" ;;
    install)
      if [ "$LUME_TOOLS" -eq 0 ]; then
        lume_row warn "uv" "não instalado: este modo precisa dele"
      elif brew_planned; then
        lume_row install "uv" "pelo Homebrew" "não instalado"
      else
        lume_row install "uv" "instalador oficial (astral.sh), em ~/.local/bin" "não instalado"
      fi
      ;;
    update) lume_row update "uv" "$UV_VERSION $G_ARROW mais novo" "$UV_VERSION: antigo (precisa do $LUME_MIN_UV+)" ;;
  esac

  if [ -z "$NODE_ACTION" ]; then
    lume_row ok "Node.js" "$NODE_VERSION · npm $(npm --version 2>/dev/null || echo '?')"
  elif [ "$LUME_TOOLS" -eq 0 ]; then
    lume_row skip "Node.js" "não instalado; só serve para compilar a interface"
  elif brew_planned; then
    if [ -n "$NODE_VERSION" ]; then
      lume_row update "Node.js" "$NODE_VERSION $G_ARROW LTS pelo Homebrew" "$NODE_VERSION: antigo (precisa do $LUME_MIN_NODE+)"
    else
      lume_row install "Node.js" "LTS pelo Homebrew" "não instalado"
    fi
  else
    lume_row warn "Node.js" "sem Homebrew: a interface pronta do pacote é usada"
  fi

  if [ "$LUME_VSCODE" -eq 1 ]; then
    if [ -d "/Applications/Visual Studio Code.app" ] || ui_has code; then
      lume_row ok "VS Code" "já instalado"
    elif brew_planned; then
      lume_row install "VS Code" "pelo Homebrew"
    else
      lume_row warn "VS Code" "sem Homebrew: baixe em https://code.visualstudio.com"
    fi
  fi
}

# ---------------------------------------------------------------- etapas

step_system() {
  ui_step "Verificando o sistema"
  ui_ok "macOS $MACOS_VERSION ($ARCH)"
  if [ "${MACOS_VERSION%%.*}" -lt 14 ]; then
    ui_warn "macOS $MACOS_VERSION: o Homebrew pode precisar compilar alguns pacotes (fica mais lento)."
  fi
  if [ "$LUME_TOOLS" -eq 0 ]; then
    if has_git; then
      lume_component "Git" "$(ui_version "$(git --version)")" kept
    else
      lume_component "Git" "-" skip "não instalado"
    fi
  fi
  lume_check_disk
  lume_check_cloud_folder
  lume_check_internet ||
    ui_fail "Sem acesso a https://pypi.org." "Verifique a internet, o proxy ou o firewall e rode de novo."
  # Arquivos de um ZIP baixado ficam em quarentena (Gatekeeper). Libera só este projeto.
  xattr -dr com.apple.quarantine "$LUME_ROOT" 2>/dev/null || true
  chmod +x "$LUME_ROOT"/*.command "$LUME_ROOT"/scripts/*.sh "$LUME_ROOT"/scripts/lib/*.sh 2>/dev/null || true
}

step_homebrew() {
  ui_step "Homebrew"
  if [ -n "$BREW" ]; then
    ui_ok "$("$BREW" --version 2>/dev/null | awk 'NR==1')"
    lume_component "Homebrew" "$("$BREW" --version 2>/dev/null | awk 'NR==1 { print $2 }')" kept
  elif [ "$BREW_ACTION" = "install" ]; then
    ui_info "O instalador do Homebrew pede a senha de administrador do Mac e pode instalar as Ferramentas de Linha de Comando da Apple. Leva alguns minutos."
    local tmp
    tmp="$(mktemp "${TMPDIR:-/tmp}/lume-homebrew.XXXXXX")"
    if ui_run "Download do instalador (brew.sh)" lume_fetch "https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh" "$tmp" &&
      ui_run_live "Instalação do Homebrew" /bin/bash "$tmp"; then
      BREW="$(find_brew)"
    fi
    rm -f "$tmp"
    if [ -n "$BREW" ]; then
      ui_ok "$("$BREW" --version 2>/dev/null | awk 'NR==1')"
      lume_component "Homebrew" "$("$BREW" --version 2>/dev/null | awk 'NR==1 { print $2 }')" new
    else
      ui_warn "O Homebrew não foi instalado: o uv vem do instalador oficial, e Git e Node.js ficam para depois."
      lume_component "Homebrew" "-" warn "não instalado"
    fi
  else
    ui_info "Sem o Homebrew: o uv vem do instalador oficial, e Git e Node.js ficam de fora."
    lume_component "Homebrew" "-" skip "não instalado"
  fi
  if [ -n "$BREW" ]; then
    eval "$("$BREW" shellenv)"
    PROFILE_LINES="${PROFILE_LINES}eval \"\$($BREW shellenv)\""$'\n'
    step_profile
  fi
}

step_git() {
  ui_step "Git"
  if has_git; then
    ui_ok "$(git --version)"
    lume_component "Git" "$(ui_version "$(git --version)")" kept
  elif [ -n "$BREW" ] && ui_run "Git pelo Homebrew" brew install git; then
    hash -r
    ui_ok "$(git --version)"
    lume_component "Git" "$(ui_version "$(git --version)")" new
  else
    ui_warn "Git não instalado. Ele serve para versionar o código, não para rodar o app. Para instalar: xcode-select --install"
    lume_component "Git" "-" skip "não instalado"
  fi
}

step_uv() {
  ui_step "uv (gerenciador do Python)"
  if [ "$UV_ACTION" = "install" ]; then
    if [ "$LUME_TOOLS" -eq 0 ]; then
      ui_fail "O uv não está instalado, e o modo \"Só o projeto\" não instala programas." "Rode no modo completo (sem --sem-ferramentas) ou instale o uv: https://docs.astral.sh/uv/"
    fi
    if [ -n "$BREW" ]; then
      ui_run "uv pelo Homebrew" brew install uv ||
        ui_fail "Não foi possível instalar o uv pelo Homebrew." "Veja as últimas linhas acima. Rodar brew update e tentar de novo costuma resolver."
    else
      lume_run_installer "uv pelo instalador oficial (astral.sh)" "https://astral.sh/uv/install.sh" /bin/sh ||
        ui_fail "Não foi possível instalar o uv." "Verifique a internet e rode de novo. Outra opção: https://docs.astral.sh/uv/getting-started/installation/"
    fi
    hash -r
    LUME_UV_KIND=new
  elif [ "$UV_ACTION" = "update" ] && [ -n "$BREW" ] && brew list uv >/dev/null 2>&1; then
    ui_run "Atualização do uv pelo Homebrew" brew upgrade uv || true
    hash -r
    LUME_UV_KIND=upd
  fi
  lume_step_uv_check
}

step_node() {
  ui_step "Node.js LTS (para compilar a interface)"
  if [ -z "$NODE_ACTION" ]; then
    ui_ok "Node.js $NODE_VERSION, npm $(npm --version)"
    lume_component "Node.js" "$NODE_VERSION" kept
    return 0
  fi
  if [ -z "$BREW" ]; then
    ui_warn "Node.js $LUME_MIN_NODE+ não encontrado. Ele só serve para compilar a interface: sem ele, o app usa a que veio pronta. Para instalar: https://nodejs.org (versão LTS)."
    lume_component "Node.js" "${NODE_VERSION:--}" warn "não instalado"
    return 0
  fi

  local lts formula="node" kind=new
  [ -z "$NODE_VERSION" ] || kind=upd
  lts="$(lume_node_lts)"
  lts="${lts#v}"
  lts="${lts%%.*}"
  if [ -n "$lts" ] && brew info --formula "node@$lts" >/dev/null 2>&1; then
    formula="node@$lts"
  fi
  if ui_run "Node.js ($formula) pelo Homebrew" brew install "$formula"; then
    if [ "$formula" != "node" ]; then
      local node_bin
      node_bin="$(brew --prefix "$formula")/bin"
      export PATH="$node_bin:$PATH"
      PROFILE_LINES="${PROFILE_LINES}export PATH=\"$node_bin:\$PATH\""$'\n'
      step_profile
    fi
    hash -r
  fi
  local major
  major="$(lume_node_major)"
  if [ -n "$major" ] && [ "$major" -ge "$LUME_MIN_NODE" ] && ui_has npm; then
    ui_ok "Node.js $(lume_node_version), npm $(npm --version)"
    lume_component "Node.js" "$(lume_node_version)" "$kind"
  else
    ui_warn "O Node.js não ficou disponível: o app usa a interface que veio pronta."
    lume_component "Node.js" "${NODE_VERSION:--}" warn "não instalado"
  fi
}

step_vscode() {
  ui_step "Visual Studio Code"
  if [ -d "/Applications/Visual Studio Code.app" ] || ui_has code; then
    ui_ok "Visual Studio Code já instalado"
  elif [ -n "$BREW" ]; then
    ui_run "Visual Studio Code pelo Homebrew" brew install --cask visual-studio-code ||
      ui_warn "Não foi possível instalar o VS Code. Baixe em https://code.visualstudio.com"
  else
    ui_warn "Sem o Homebrew para instalar o VS Code. Baixe em https://code.visualstudio.com"
  fi
}

# Põe o .icns como ícone de um arquivo no Finder (o mesmo que colar o ícone em Obter Informações).
# Melhor esforço: sem ele, o atalho funciona igual, com o ícone de script.
mac_file_icon() {
  local file="$1" icns="$2"
  [ -f "$icns" ] && ui_has osascript || return 1
  osascript -l JavaScript -e '
function run(argv) {
  ObjC.import("AppKit");
  var image = $.NSImage.alloc.initWithContentsOfFile(argv[0]);
  if (image.isNil()) { throw new Error("ícone ilegível"); }
  if (!$.NSWorkspace.sharedWorkspace.setIconForFileOptions(image, argv[1], 0)) { throw new Error("não aplicou"); }
}' "$icns" "$file" >/dev/null 2>&1
}

# Atalho na Mesa: um .command que chama o iniciar-macos.command desta pasta, com o ícone do Lume.
step_shortcut() {
  ui_step "Atalho na Mesa"
  local file="$HOME/Desktop/Lume.command"
  # Gravado de uma vez (ui_write_file): fechar a janela no meio não deixa um atalho pela metade.
  if ! {
    printf '#!/bin/bash\n# Atalho do Lume, criado pela configuração. Se mover a pasta do projeto, rode a configuração de novo.\n'
    printf 'exec /bin/bash %q\n' "$LUME_ROOT/iniciar-macos.command"
  } | ui_write_file "$file"; then
    ui_warn "Não consegui criar o atalho na Mesa (o macOS pode ter negado acesso à pasta). Abra pelo iniciar-macos.command."
    return 0
  fi
  chmod +x "$file" 2>/dev/null || true
  mac_file_icon "$file" "$LUME_ROOT/icones/macos/Lume.icns" || true
  ui_ok "Atalho criado: Lume.command, na Mesa"
  ui_info "Se mover a pasta do projeto, rode a configuração de novo para atualizar o atalho."
  lume_component "Atalho" "Mesa (Lume.command)" new "criado"
}

step_profile() {
  # Terminais novos acham o Homebrew e o Node.js (bloco próprio no ~/.zprofile).
  lume_profile_block "$HOME/.zprofile" "$PROFILE_LINES"
}

# ---------------------------------------------------------------- principal

main() {
  ui_init "configurar-macos" "$LUME_LOGS"
  ui_trap_errors
  ui_banner "Lume · configuração do ambiente" "versão ${LUME_VERSION:-?} · macOS $(sw_vers -productVersion 2>/dev/null || echo '?') ($ARCH)"
  ui_kv "Projeto" "$LUME_ROOT"
  ui_kv "Log" "$UI_LOG_FILE"

  lume_choose_mode
  preflight
  inspect

  if [ "$LUME_DIAG" -eq 1 ]; then
    ui_title "Ferramentas"
    plan_tools
    lume_diag_project
    lume_diag_result "bash configurar-macos.command" "$OPEN_CMD"
    exit 0
  fi

  if [ -z "$LUME_SHORTCUT" ]; then
    LUME_SHORTCUT=0
    [ "$UI_INTERACTIVE" -eq 0 ] || LUME_SHORTCUT=ask
  fi

  # As perguntas vêm todas antes; depois, a configuração roda sozinha.
  if [ "$BREW_ACTION" = "ask" ]; then
    ui_title "Homebrew"
    ui_info "O Homebrew não está instalado. Ele instala Git, Node.js e uv de um jeito seguro e fácil de atualizar (https://brew.sh); a instalação pede a senha de administrador do Mac. Sem ele, o uv vem do instalador oficial e o app usa a interface que veio pronta."
    if ui_confirm "Instalar o Homebrew?" s; then BREW_ACTION=install; else BREW_ACTION=""; fi
    plan_npm
  fi

  ui_title "O que vai acontecer"
  plan_tools
  lume_plan_project
  case "$LUME_SHORTCUT" in
    1) lume_row install "Atalho" "Lume.command na Mesa" ;;
    ask) lume_row ask "Atalho" "pergunto agora" ;;
  esac
  if [ "$LUME_SHORTCUT" = "ask" ]; then
    printf '\n'
    if ui_confirm "Criar um atalho do Lume na Mesa?" s; then LUME_SHORTCUT=1; else LUME_SHORTCUT=0; fi
  fi
  lume_confirm_plan
  lume_check_app_closed

  local steps="step_system"
  [ "$LUME_TOOLS" -eq 0 ] || steps="$steps step_homebrew step_git"
  steps="$steps step_uv"
  [ "$LUME_TOOLS" -eq 0 ] || steps="$steps step_node"
  [ "$LUME_VSCODE" -eq 0 ] || [ "$LUME_TOOLS" -eq 0 ] || steps="$steps step_vscode"
  steps="$steps lume_step_frontend lume_step_python lume_step_deps lume_step_data"
  # O atalho vem assim que o app pode abrir: um teste ou a verificação não o deixam de fora.
  [ "$LUME_SHORTCUT" != "1" ] || steps="$steps step_shortcut"
  [ "$LUME_TESTS" -eq 0 ] || ! lume_has_tests || steps="$steps lume_step_tests"
  steps="$steps lume_step_doctor"

  local step count=0
  for step in $steps; do count=$((count + 1)); done
  ui_steps "$count"
  for step in $steps; do
    "$step"
  done

  if [ "$LUME_SHORTCUT" = "1" ]; then
    lume_finish "$OPEN_CMD (ou no atalho Lume, na Mesa)."
  else
    lume_finish "$OPEN_CMD."
  fi
}

main
