#!/usr/bin/env bash
# Backup do Lume no Linux: uma cópia verificada de cada cofre e, se você quiser, um pacote .zip
# para guardar fora do computador. Pode rodar com o Lume aberto.
#
# Uso:  bash backup-linux.sh [opções]
#   --modo M         agora (padrão), pacote ou verificar; sem --modo, aparece um menu
#   --pacote         o backup e um .zip verificado para pendrive, HD externo ou nuvem
#   --destino PASTA  onde salvar o pacote (implica --pacote)
#   --verificar      só confere os backups que existem; não muda nada
#   --sim, -y        sem menu e sem perguntas (para automação e agendamento)
#   --detalhes       mostra na tela a saída completa dos comandos
#   --sem-cor        sem cores (o mesmo que NO_COLOR=1)
#   --ajuda, -h      mostra esta ajuda
#
# Exemplos:  bash backup-linux.sh --sim
#            bash backup-linux.sh --destino /media/ana/PENDRIVE

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=scripts/lib/ui.sh
. "$SCRIPT_DIR/lib/ui.sh"
# shellcheck source=scripts/lib/lume.sh
. "$SCRIPT_DIR/lib/lume.sh"

lume_init "$ROOT"
system="Linux"
if [ -r /etc/os-release ]; then
  system="$(. /etc/os-release && printf '%s' "${PRETTY_NAME:-${NAME:-Linux}}")"
fi
lume_backup "$0" "bash configurar-linux.sh" "bash backup-linux.sh" "$system" "$@"
exit $?
