#!/bin/bash
# Abre o Lume no macOS: confere o ambiente, põe as bibliotecas em dia, sobe o app em
# http://lume.localhost (no Safari, http://localhost) e abre o navegador. A janela fica
# aberta enquanto o app roda.
#
# Uso:  ./iniciar-macos.command [opções]   (ou clique duas vezes no iniciar-macos.command)
#   --sem-navegador  não abre o navegador (o endereço aparece na janela)
#   --porta N        tenta abrir nesta porta (padrão: 8765, ou a próxima livre)
#   --dev            recarrega o servidor ao salvar o código (para quem desenvolve)
#   --detalhes       mostra na tela a saída completa das conferências
#   --sem-cor        sem cores (o mesmo que NO_COLOR=1)
#   --ajuda, -h      mostra esta ajuda
#
# Para encerrar: feche a janela ou aperte Ctrl+C.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=scripts/lib/ui.sh
. "$SCRIPT_DIR/lib/ui.sh"
# shellcheck source=scripts/lib/lume.sh
. "$SCRIPT_DIR/lib/lume.sh"

lume_init "$ROOT"
# O Homebrew (uv e Node.js) não está no PATH de um Terminal aberto pelo Finder.
for brew_bin in /opt/homebrew/bin/brew /usr/local/bin/brew; do
  if [ -x "$brew_bin" ]; then
    eval "$("$brew_bin" shellenv)"
    break
  fi
done

lume_start "$0" "bash configurar-macos.command" "$@"
exit $?
