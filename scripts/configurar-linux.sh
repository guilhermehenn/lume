#!/usr/bin/env bash
# Configura o ambiente do Lume no Linux (64 bits: x86_64 ou arm64).
#
# Instala o que faltar e prepara o projeto para rodar:
#   - programas do sistema  git, curl, tar e xz, pelo gerenciador de pacotes da distribuição
#                           (apt, dnf, yum, pacman, zypper ou apk), com sudo e sua confirmação
#   - uv                    gerenciador do Python, pelo instalador oficial (em ~/.local/bin)
#   - Python 3.13           pelo uv, separado do Python do sistema
#   - Node.js LTS           do nodejs.org, conferido por SHA-256 (em ~/.local/opt/node)
#   - o projeto             interface, dependências, banco local + backup, testes e verificação
#   - atalho                no menu de aplicativos (pergunta antes)
#
# Pode rodar quantas vezes quiser: o que já está pronto é mantido.
#
# Uso:  bash configurar-linux.sh [opções]
#   --modo M           completa (padrão), rapida, projeto ou diagnostico
#   --rapida           o mesmo que --modo rapida: sem os testes automáticos
#   --diagnostico      só confere o que há; não muda nada
#   --sem-ferramentas  não instala programas; só prepara o projeto (precisa do uv)
#   --pular-testes     não roda os testes automáticos
#   --sim, -y          responde "sim" a tudo e não mostra o menu (para automação)
#   --atalho           cria o atalho sem perguntar (--sem-atalho: não cria)
#   --com-vscode       também instala o Visual Studio Code (pelo snap)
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

NODE_HOME="$HOME/.local/opt/node"
DISTRO="Linux"
ARCH="$(uname -m)"
NODE_ARCH=""
LIBC=""
LIBC_VERSION=""
IS_WSL=0
PKG=""
PKGS=""
MISSING=""
SUDO_MODE="" # "", "root", "sudo"
NODE_ACTION=""
UV_ACTION=""
OPEN_CMD="./iniciar-linux.sh"

# ---------------------------------------------------------------- sistema

detect_system() {
  if [ -r /etc/os-release ]; then
    DISTRO="$(. /etc/os-release && printf '%s' "${PRETTY_NAME:-${NAME:-Linux}}")"
  fi
  case "$ARCH" in
    x86_64 | amd64) NODE_ARCH="x64" ;;
    aarch64 | arm64) NODE_ARCH="arm64" ;;
  esac
  if LIBC_VERSION="$(ui_version "$(getconf GNU_LIBC_VERSION 2>/dev/null)")" && [ -n "$LIBC_VERSION" ]; then
    LIBC="glibc"
  elif [ -e /etc/alpine-release ] || ldd --version 2>&1 | grep -qi musl; then
    LIBC="musl"
  fi
  if grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null; then
    IS_WSL=1
  fi
}

preflight() {
  [ "$(uname -s)" = "Linux" ] ||
    ui_fail "Este script é para Linux." "No macOS, use o configurar-macos.command; no Windows, o configurar-windows.bat."
  if [ "$EUID" -eq 0 ] && [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != "root" ]; then
    ui_fail "Não rode a configuração com sudo." "Rode com o seu usuário: bash configurar-linux.sh. Quando precisar instalar programas do sistema, o script pede a senha do sudo."
  fi
  if [ "$EUID" -eq 0 ]; then
    SUDO_MODE="root"
    ui_warn "Rodando como root: as ferramentas e o projeto ficam com o root. Num computador de uso pessoal, rode com o seu usuário."
    if [ "$LUME_DIAG" -eq 0 ] && ! ui_confirm "Continuar como root?" n; then
      printf '\n  Nada foi alterado.\n\n'
      exit 0
    fi
  elif ui_has sudo; then
    SUDO_MODE="sudo"
  fi
}

detect_packages() {
  local cmd
  for cmd in apt-get dnf yum pacman zypper apk; do
    if ui_has "$cmd"; then
      PKG="$cmd"
      break
    fi
  done
  MISSING=""
  for cmd in git curl tar; do
    ui_has "$cmd" || MISSING="$MISSING $cmd"
  done
  # O xz só é preciso para abrir o Node.js baixado do nodejs.org.
  if [ "$NODE_ACTION" = "tarball" ] && ! ui_has xz; then
    MISSING="$MISSING xz"
  fi
  MISSING="${MISSING# }"
  PKGS=""
  for cmd in $MISSING; do
    case "$cmd:$PKG" in
      xz:apt-get) PKGS="$PKGS xz-utils" ;;
      curl:*) PKGS="$PKGS curl ca-certificates" ;;
      *) PKGS="$PKGS $cmd" ;;
    esac
  done
  # No Alpine (musl), o Node.js vem do próprio apk.
  if [ "$NODE_ACTION" = "apk" ]; then
    PKGS="$PKGS nodejs npm"
  fi
  PKGS="${PKGS# }"
}

inspect() {
  local major glibc_ok=1
  UV_VERSION="$(lume_uv_version)"
  if [ -z "$UV_VERSION" ]; then
    UV_ACTION="install"
  elif ! ui_version_ge "$UV_VERSION" "$LUME_MIN_UV"; then
    UV_ACTION="update"
  fi

  NODE_VERSION="$(lume_node_version)"
  major="$(lume_node_major)"
  NODE_ACTION=""
  if [ -z "$major" ] || [ "$major" -lt "$LUME_MIN_NODE" ] || ! ui_has npm; then
    if [ "$LIBC" = "musl" ]; then
      NODE_ACTION="apk"
    elif [ -n "$NODE_ARCH" ] && [ "$LIBC" = "glibc" ]; then
      ui_version_ge "$LIBC_VERSION" "2.28" || glibc_ok=0
      [ "$glibc_ok" -eq 0 ] || NODE_ACTION="tarball"
    fi
    [ -n "$NODE_ACTION" ] || NODE_ACTION="unsupported"
  fi
  [ "$LUME_TOOLS" -eq 1 ] || { [ -z "$NODE_ACTION" ] || NODE_ACTION="skip"; }
  if [ "$NODE_ACTION" = "apk" ] && [ "$PKG" != "apk" ] && ! ui_has apk; then
    NODE_ACTION="unsupported"
  fi
  detect_packages

  LUME_NPM_PLANNED=0
  if [ -z "$NODE_ACTION" ] || [ "$NODE_ACTION" = "tarball" ] || [ "$NODE_ACTION" = "apk" ]; then
    LUME_NPM_PLANNED=1
  fi
}

can_install_packages() {
  [ -n "$PKG" ] && [ -n "$SUDO_MODE" ]
}

plan_tools() {
  local libc_text=""
  [ -z "$LIBC" ] || libc_text=" · $LIBC${LIBC_VERSION:+ $LIBC_VERSION}"
  lume_row ok "Sistema" "$DISTRO · $ARCH$libc_text"

  if [ -z "$PKGS" ]; then
    lume_row ok "Programas" "git, curl e tar já instalados"
  elif [ "$LUME_TOOLS" -eq 0 ]; then
    lume_row skip "Programas" "faltam: $MISSING (este modo não instala)"
  elif can_install_packages; then
    local how="$PKG"
    [ "$SUDO_MODE" = "root" ] || how="$PKG, com sudo"
    lume_row install "Programas" "$PKGS ($how)" "faltam: $MISSING"
  else
    lume_row warn "Programas" "faltam: $MISSING (sem sudo ou gerenciador de pacotes para instalar)"
  fi

  case "$UV_ACTION" in
    "") lume_row ok "uv" "$UV_VERSION" ;;
    install)
      if [ "$LUME_TOOLS" -eq 1 ]; then
        lume_row install "uv" "instalador oficial (astral.sh), em ~/.local/bin" "não instalado"
      else
        lume_row warn "uv" "não instalado: este modo precisa dele"
      fi
      ;;
    update) lume_row update "uv" "$UV_VERSION $G_ARROW mais novo (uv self update)" "$UV_VERSION: antigo (precisa do $LUME_MIN_UV+)" ;;
  esac

  case "$NODE_ACTION" in
    "") lume_row ok "Node.js" "$NODE_VERSION · npm $(npm --version 2>/dev/null || echo '?')" ;;
    tarball)
      if [ -n "$NODE_VERSION" ]; then
        lume_row update "Node.js" "$NODE_VERSION $G_ARROW LTS do nodejs.org, conferido por SHA-256" "$NODE_VERSION: antigo (precisa do $LUME_MIN_NODE+)"
      else
        lume_row install "Node.js" "LTS do nodejs.org, conferido por SHA-256, em ~/.local/opt/node" "não instalado"
      fi
      ;;
    apk) lume_row install "Node.js" "nodejs e npm do apk" "não instalado" ;;
    skip) lume_row skip "Node.js" "não instalado; só serve para compilar a interface" ;;
    *) lume_row warn "Node.js" "sem versão oficial para este sistema; a interface pronta do pacote é usada" ;;
  esac

  if [ "$LUME_VSCODE" -eq 1 ]; then
    if ui_has code; then
      lume_row ok "VS Code" "já instalado"
    elif ui_has snap && [ -n "$SUDO_MODE" ]; then
      lume_row install "VS Code" "pelo snap (code --classic)"
    else
      lume_row warn "VS Code" "sem snap: baixe em https://code.visualstudio.com"
    fi
  fi
}

# ---------------------------------------------------------------- etapas

step_system() {
  ui_step "Verificando o sistema"
  local libc_text=""
  [ -z "$LIBC" ] || libc_text=", $LIBC${LIBC_VERSION:+ $LIBC_VERSION}"
  ui_ok "$DISTRO ($ARCH$libc_text)"
  if [ -z "$NODE_ARCH" ]; then
    ui_warn "Arquitetura $ARCH não testada: o Lume é testado em x86_64 e arm64."
  fi
  if [ "$LIBC" = "glibc" ] && ! ui_version_ge "$LIBC_VERSION" "2.28"; then
    ui_warn "glibc $LIBC_VERSION é antiga para o Node.js oficial (precisa da 2.28): o app usa a interface que veio pronta."
  fi
  if [ "$IS_WSL" -eq 1 ]; then
    ui_info "WSL detectado: o app abre no navegador do Windows pelo endereço que aparece ao iniciar."
    case "$LUME_ROOT" in
      /mnt/*) ui_warn "O projeto está numa pasta do Windows (/mnt/...). No WSL isso é bem mais lento: prefira uma pasta do Linux, como ~/lume." ;;
    esac
  fi
  if [ "$LUME_TOOLS" -eq 0 ]; then
    if ui_has git; then
      lume_component "Git" "$(ui_version "$(git --version)")" kept
    else
      lume_component "Git" "-" skip "não instalado"
    fi
  fi
  lume_check_disk
  lume_check_cloud_folder
  if ui_has curl && ! lume_check_internet; then
    ui_fail "Sem acesso a https://pypi.org." "Verifique a internet, o proxy ou o firewall e rode de novo."
  fi
  # Arquivos extraídos de um ZIP podem perder a permissão de execução.
  chmod +x "$LUME_ROOT"/*.sh "$LUME_ROOT"/scripts/*.sh 2>/dev/null || true
}

# Roda um comando como administrador: direto se for root; senão, pelo sudo.
# Com a senha já confirmada, usa o indicador; se o sudo não aceitar sem terminal, mostra a saída.
as_admin() {
  local desc="$1"
  shift
  if [ "$SUDO_MODE" = "root" ]; then
    ui_run "$desc" "$@"
  elif [ "${SUDO_NONINTERACTIVE:-0}" -eq 1 ]; then
    ui_run "$desc" sudo -n "$@"
  else
    ui_run_live "$desc" sudo "$@"
  fi
}

step_packages() {
  ui_step "Programas do sistema"
  if [ -z "$PKGS" ]; then
    ui_ok "git, curl e tar já instalados"
    lume_component "Git" "$(ui_version "$(git --version)")" kept
    return 0
  fi
  if ! can_install_packages; then
    ui_warn "Faltam: $MISSING. Sem sudo (ou sem um gerenciador de pacotes conhecido), peça a quem administra o computador para instalar."
  else
    if [ "$SUDO_MODE" = "sudo" ]; then
      ui_info "Para instalar $PKGS, o sudo vai pedir a senha do seu usuário."
      if ! sudo -v; then
        ui_fail "O sudo não confirmou a senha." "Rode de novo e digite a senha do seu usuário. Sem permissão de administrador, peça a quem cuida do computador para instalar: $PKGS."
      fi
      SUDO_NONINTERACTIVE=0
      if (sudo -n true) </dev/null >/dev/null 2>&1; then
        SUDO_NONINTERACTIVE=1
      fi
    fi
    # shellcheck disable=SC2086 # a lista de pacotes é separada por espaços de propósito
    case "$PKG" in
      apt-get)
        as_admin "Lista de pacotes (apt-get update)" env DEBIAN_FRONTEND=noninteractive apt-get update -q || true
        as_admin "Instalação: $PKGS" env DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends $PKGS || true
        ;;
      dnf | yum) as_admin "Instalação: $PKGS" "$PKG" install -y $PKGS || true ;;
      pacman) as_admin "Instalação: $PKGS" pacman -S --needed --noconfirm $PKGS || true ;;
      zypper) as_admin "Instalação: $PKGS" zypper --non-interactive install $PKGS || true ;;
      apk) as_admin "Instalação: $PKGS" apk add --no-cache $PKGS || true ;;
    esac
    hash -r
  fi

  local cmd still=""
  for cmd in $MISSING; do
    ui_has "$cmd" || still="$still $cmd"
  done
  if ui_has git; then
    case " $MISSING " in
      *" git "*) lume_component "Git" "$(ui_version "$(git --version)")" new ;;
      *) lume_component "Git" "$(ui_version "$(git --version)")" kept ;;
    esac
  else
    ui_warn "Git não instalado. Ele serve para versionar o código, não para rodar o app."
    lume_component "Git" "-" skip "não instalado"
  fi
  case "$still" in
    *curl*)
      if [ "$UV_ACTION" = "install" ] || [ "$NODE_ACTION" = "tarball" ]; then
        ui_fail "Falta o curl, que baixa o uv e o Node.js." "Instale o curl pelo gerenciador de pacotes (ex.: sudo apt-get install curl) e rode de novo."
      fi
      ;;
  esac
  case "$still" in
    *xz*)
      ui_warn "Falta o xz para abrir o Node.js baixado: o app usa a interface que veio pronta."
      NODE_ACTION="unsupported"
      ;;
  esac
  [ -n "$still" ] || ui_ok "Programas instalados: $PKGS"
}

step_uv() {
  ui_step "uv (gerenciador do Python)"
  if [ "$UV_ACTION" = "install" ]; then
    if [ "$LUME_TOOLS" -eq 0 ]; then
      ui_fail "O uv não está instalado, e o modo \"Só o projeto\" não instala programas." "Rode no modo completo (sem --sem-ferramentas) ou instale o uv: https://docs.astral.sh/uv/"
    fi
    if ! ui_has curl; then
      ui_fail "Falta o curl para baixar o uv." "Instale o curl pelo gerenciador de pacotes e rode de novo."
    fi
    lume_run_installer "uv pelo instalador oficial (astral.sh)" "https://astral.sh/uv/install.sh" sh ||
      ui_fail "Não foi possível instalar o uv." "Verifique a internet e rode de novo. Outra opção: https://docs.astral.sh/uv/getting-started/installation/"
    hash -r
    LUME_UV_KIND=new
  fi
  lume_step_uv_check
}

install_node_tarball() {
  local version file url tmp expected actual dest
  version="$(lume_node_lts)"
  if [ -z "$version" ]; then
    ui_warn "Não consegui consultar a versão LTS em nodejs.org: o app usa a interface que veio pronta."
    return 1
  fi
  file="node-$version-linux-$NODE_ARCH.tar.xz"
  url="https://nodejs.org/dist/$version"
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/lume-node.XXXXXX")"
  if ! ui_run "Download do Node.js $version" lume_fetch "$url/$file" "$tmp/$file" ||
    ! ui_run "Lista de conferência (SHASUMS256.txt)" lume_fetch "$url/SHASUMS256.txt" "$tmp/SHASUMS256.txt"; then
    rm -rf "$tmp"
    ui_warn "Não foi possível baixar o Node.js: o app usa a interface que veio pronta."
    return 1
  fi
  expected="$(awk -v f="$file" '$2 == f { print $1 }' "$tmp/SHASUMS256.txt")"
  if ui_has sha256sum; then
    actual="$(sha256sum "$tmp/$file" | awk '{ print $1 }')"
  else
    actual="$(shasum -a 256 "$tmp/$file" | awk '{ print $1 }')"
  fi
  if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
    rm -rf "$tmp"
    ui_fail "O Node.js baixado não confere com a lista oficial (SHA-256)." "Pode ser a rede ou um proxy alterando o download. Rode de novo mais tarde; nada foi instalado."
  fi
  ui_ok "Arquivo conferido (SHA-256)"

  dest="$NODE_HOME/$version"
  rm -rf "$dest.novo"
  mkdir -p "$dest.novo"
  if ! ui_run "Instalação em ~/.local/opt/node" tar -xJf "$tmp/$file" -C "$dest.novo" --strip-components=1; then
    rm -rf "$tmp" "$dest.novo"
    ui_warn "Não foi possível abrir o Node.js baixado: o app usa a interface que veio pronta."
    return 1
  fi
  rm -rf "$tmp" "$dest"
  mv "$dest.novo" "$dest"
  ln -sfn "$dest" "$NODE_HOME/current"

  # Só os links que são nossos (ou ainda não existem) em ~/.local/bin.
  local bin target
  mkdir -p "$HOME/.local/bin"
  for bin in node npm npx corepack; do
    [ -e "$NODE_HOME/current/bin/$bin" ] || continue
    target="$HOME/.local/bin/$bin"
    if [ ! -e "$target" ] && [ ! -L "$target" ]; then
      ln -s "$NODE_HOME/current/bin/$bin" "$target"
    elif [ -L "$target" ]; then
      case "$(readlink "$target")" in
        "$NODE_HOME"/*) ln -sfn "$NODE_HOME/current/bin/$bin" "$target" ;;
        *) ui_warn "$target já existe e não é do Lume; deixei como está." ;;
      esac
    else
      ui_warn "$target já existe e não é do Lume; deixei como está."
    fi
  done
  # Versões antigas que o próprio script instalou.
  for bin in "$NODE_HOME"/v*; do
    if [ -d "$bin" ] && [ "$bin" != "$dest" ]; then rm -rf "$bin"; fi
  done
  export PATH="$NODE_HOME/current/bin:$PATH"
  hash -r

  # Terminais novos: ~/.local/bin no PATH (a maioria das distribuições já faz isso).
  case ":$LUME_ORIGINAL_PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *)
      if ! grep -qs '\.local/bin' "$HOME/.profile" "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.zshrc" "$HOME/.local/bin/env"; then
        lume_profile_block "$HOME/.profile" 'case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac'$'\n'
      fi
      ;;
  esac
  return 0
}

step_node() {
  ui_step "Node.js LTS (para compilar a interface)"
  local kind=new
  [ -z "$NODE_VERSION" ] || kind=upd
  case "$NODE_ACTION" in
    "")
      ui_ok "Node.js $NODE_VERSION, npm $(npm --version)"
      lume_component "Node.js" "$NODE_VERSION" kept
      return 0
      ;;
    tarball) install_node_tarball || true ;;
    apk) ;; # instalado com os programas do sistema
    skip)
      ui_info "Este modo não instala programas. Sem o Node.js, o app usa a interface que veio pronta."
      lume_component "Node.js" "-" skip "não instalado"
      return 0
      ;;
    *)
      ui_warn "Não há Node.js oficial para este sistema ($ARCH${LIBC:+, $LIBC}): o app usa a interface que veio pronta. Para compilar, instale o Node.js $LUME_MIN_NODE+ e o npm pelo gerenciador de pacotes."
      lume_component "Node.js" "-" warn "não instalado"
      return 0
      ;;
  esac
  local major
  major="$(lume_node_major)"
  if [ -n "$major" ] && [ "$major" -ge "$LUME_MIN_NODE" ] && ui_has npm; then
    ui_ok "Node.js $(lume_node_version), npm $(npm --version)"
    lume_component "Node.js" "$(lume_node_version)" "$kind"
  else
    ui_warn "O Node.js $LUME_MIN_NODE+ não ficou disponível: o app usa a interface que veio pronta."
    lume_component "Node.js" "${NODE_VERSION:--}" warn "não instalado"
  fi
}

step_vscode() {
  ui_step "Visual Studio Code"
  if ui_has code; then
    ui_ok "Visual Studio Code já instalado"
  elif ui_has snap && [ -n "$SUDO_MODE" ]; then
    as_admin "Visual Studio Code (snap)" snap install code --classic ||
      ui_warn "Não foi possível instalar o VS Code pelo snap. Baixe em https://code.visualstudio.com"
  else
    ui_warn "Sem o snap para instalar o VS Code. Baixe em https://code.visualstudio.com"
  fi
}

# Atalho no menu de aplicativos (padrão freedesktop): abre o iniciar-linux.sh num terminal.
step_shortcut() {
  ui_step "Atalho no menu de aplicativos"
  local dir="${XDG_DATA_HOME:-$HOME/.local/share}/applications" file
  file="$dir/lume.desktop"
  case "$LUME_ROOT" in
    *'"'* | *'`'* | *'$'* | *'\'*)
      ui_warn "A pasta do projeto tem caracteres que o atalho não aceita. Abra pelo terminal: $OPEN_CMD"
      return 0
      ;;
  esac
  # O ícone vai para o tema do usuário, em todos os tamanhos; sem ele, o .desktop aponta direto
  # para o PNG de 256 px do projeto.
  local icon="lume"
  if ! lume_install_linux_icons; then
    icon="$LUME_ROOT/icones/linux/hicolor/256x256/apps/lume.png"
  fi
  # Gravado de uma vez (ui_write_file): fechar a janela no meio não deixa um atalho pela metade.
  if ! mkdir -p "$dir" 2>/dev/null || ! ui_write_file "$file" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Lume
GenericName=Finanças pessoais
Comment=Suas finanças, no seu computador
Exec=env LUME_ATALHO=1 bash "$LUME_ROOT/iniciar-linux.sh"
Path=$LUME_ROOT
Icon=$icon
Terminal=true
Categories=Office;Finance;
EOF
  then
    ui_warn "Não consegui gravar o atalho em $file. Abra pelo terminal: $OPEN_CMD"
    return 0
  fi
  chmod +x "$file" 2>/dev/null || true
  if ui_has update-desktop-database; then
    update-desktop-database "$dir" >/dev/null 2>&1 || true
  fi
  ui_ok "Atalho criado: Lume, no menu de aplicativos"
  ui_info "Se mover a pasta do projeto, rode a configuração de novo para atualizar o atalho."
  lume_component "Atalho" "menu de aplicativos" new "criado"
}

has_desktop() {
  [ "$IS_WSL" -eq 0 ] && { [ -n "${XDG_CURRENT_DESKTOP:-}" ] || [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; }
}

# ---------------------------------------------------------------- principal

main() {
  ui_init "configurar-linux" "$LUME_LOGS"
  ui_trap_errors
  detect_system
  ui_banner "Lume · configuração do ambiente" "versão ${LUME_VERSION:-?} · $DISTRO ($ARCH)"
  ui_kv "Projeto" "$LUME_ROOT"
  ui_kv "Log" "$UI_LOG_FILE"

  lume_choose_mode
  preflight
  inspect

  if [ "$LUME_DIAG" -eq 1 ]; then
    ui_title "Ferramentas"
    plan_tools
    lume_diag_project
    lume_diag_result "bash configurar-linux.sh" "$OPEN_CMD"
    exit 0
  fi

  if [ -z "$LUME_SHORTCUT" ]; then
    LUME_SHORTCUT=0
    if [ "$UI_INTERACTIVE" -eq 1 ] && has_desktop; then
      LUME_SHORTCUT=ask
    fi
  fi

  ui_title "O que vai acontecer"
  plan_tools
  lume_plan_project
  case "$LUME_SHORTCUT" in
    1) lume_row install "Atalho" "Lume no menu de aplicativos" ;;
    ask) lume_row ask "Atalho" "pergunto agora" ;;
  esac
  if [ "$LUME_SHORTCUT" = "ask" ]; then
    printf '\n'
    if ui_confirm "Criar um atalho do Lume no menu de aplicativos?" s; then LUME_SHORTCUT=1; else LUME_SHORTCUT=0; fi
  fi
  lume_confirm_plan
  lume_check_app_closed

  local steps="step_system"
  if [ "$LUME_TOOLS" -eq 1 ]; then
    steps="$steps step_packages"
  fi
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
    lume_finish "$OPEN_CMD, ou o atalho Lume no menu de aplicativos."
  else
    lume_finish "$OPEN_CMD"
  fi
}

main
