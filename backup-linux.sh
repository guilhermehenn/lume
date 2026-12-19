#!/usr/bin/env bash
# Backup do Lume no Linux. No terminal, na pasta do projeto:
#   bash backup-linux.sh           (opções: bash backup-linux.sh --ajuda)
cd "$(dirname "$0")" || exit 1
exec bash ./scripts/backup-linux.sh "$@"
