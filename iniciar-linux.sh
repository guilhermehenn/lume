#!/usr/bin/env bash
# Abre o app no navegador. Para encerrar: Ctrl+C ou feche a janela do terminal.
cd "$(dirname "$0")" || exit 1
exec bash ./scripts/iniciar-linux.sh "$@"
