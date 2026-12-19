#!/usr/bin/env bash
# Configura o ambiente no Linux. No terminal, na pasta do projeto:
#   bash configurar-linux.sh       (depois da primeira vez, ./configurar-linux.sh também serve)
# Opções: bash configurar-linux.sh --ajuda
cd "$(dirname "$0")" || exit 1
exec bash ./scripts/configurar-linux.sh "$@"
