#!/bin/bash
# Backup do Lume no macOS. Clique duas vezes ou, no Terminal: bash backup-macos.command
# Opções: bash backup-macos.command --ajuda
cd "$(dirname "$0")" || exit 1
/bin/bash ./scripts/backup-macos.sh "$@"
status=$?
# Mantém a janela aberta para dar tempo de ler o resumo (o Terminal pode fechá-la ao terminar).
if [ -t 0 ] && [ -t 1 ]; then
  read -r -p "  Pressione Enter para fechar esta janela. " _ || true
fi
exit "$status"
