#!/bin/bash
# Backup do Lume no macOS: uma cópia verificada de cada cofre e, se você quiser, um pacote .zip
# para guardar fora do computador. Pode rodar com o Lume aberto.
#
# Uso:  bash backup-macos.command [opções]   (ou clique duas vezes no backup-macos.command)
#   --modo M         agora (padrão), pacote ou verificar; sem --modo, aparece um menu
#   --pacote         o backup e um .zip verificado para pendrive, HD externo ou iCloud Drive
#   --destino PASTA  onde salvar o pacote (implica --pacote)
#   --verificar      só confere os backups que existem; não muda nada
#   --sim, -y        sem menu e sem perguntas (para automação e agendamento)
#   --detalhes       mostra na tela a saída completa dos comandos
#   --sem-cor        sem cores (o mesmo que NO_COLOR=1)
#   --ajuda, -h      mostra esta ajuda
#
# Exemplos:  bash backup-macos.command --sim
#            bash backup-macos.command --destino /Volumes/PENDRIVE

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=scripts/lib/ui.sh
. "$SCRIPT_DIR/lib/ui.sh"
# shellcheck source=scripts/lib/lume.sh
. "$SCRIPT_DIR/lib/lume.sh"

lume_init "$ROOT"
# O Homebrew (onde o uv pode estar) não está no PATH de um Terminal aberto pelo Finder.
for brew_bin in /opt/homebrew/bin/brew /usr/local/bin/brew; do
  if [ -x "$brew_bin" ]; then
    eval "$("$brew_bin" shellenv)"
    break
  fi
done
lume_backup "$0" "bash configurar-macos.command" "bash backup-macos.command" "macOS $(sw_vers -productVersion 2>/dev/null || echo '?')" "$@"
exit $?
