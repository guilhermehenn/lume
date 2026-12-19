#!/bin/bash
# Configura o ambiente no macOS. Na primeira vez, rode pelo Terminal:
#   bash configurar-macos.command
# (o macOS pode bloquear o clique duplo em arquivos baixados). Depois disso, o clique duplo
# também funciona. Opções: bash configurar-macos.command --ajuda
cd "$(dirname "$0")" || exit 1
/bin/bash ./scripts/configurar-macos.sh "$@"
status=$?
# Mantém a janela aberta para dar tempo de ler o resumo (o Terminal pode fechá-la ao terminar).
if [ -t 0 ] && [ -t 1 ]; then
  read -r -p "  Pressione Enter para fechar esta janela. " _ || true
fi
exit "$status"
