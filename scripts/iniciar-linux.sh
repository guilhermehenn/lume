#!/usr/bin/env bash
# Abre o Lume no Linux: confere o ambiente, põe as bibliotecas em dia, sobe o app em
# http://lume.localhost e abre o navegador. A janela fica aberta enquanto o app roda.
#
# Uso:  ./iniciar-linux.sh [opções]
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

# Aberto pelo atalho do menu, o terminal fecha junto com o script: num erro (inclusive a caixa
# de erro do padrão, que sai pelo EXIT), espera um Enter para dar tempo de ler.
pause_if_shortcut() {
  case "$1" in 0 | 2 | 130) return 0 ;; esac
  if [ "${LUME_ATALHO:-0}" = "1" ] && [ -t 0 ]; then
    printf '  Pressione Enter para fechar. '
    read -r _ || true
  fi
}
UI_EXIT_HOOK=pause_if_shortcut

lume_start "$0" "bash configurar-linux.sh" "$@"
code=$?
exit "$code"
