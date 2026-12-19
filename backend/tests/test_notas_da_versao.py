"""As notas da página de Releases (.github/scripts/notas_da_versao.py)."""

from __future__ import annotations

import importlib.util
import re
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[2]
SCRIPT = RAIZ / ".github" / "scripts" / "notas_da_versao.py"

_spec = importlib.util.spec_from_file_location("notas_da_versao", SCRIPT)
notas_da_versao = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(notas_da_versao)

EXEMPLO = """# Histórico

## [Não lançado]

## [9.9.9] - 2030-01-01

Um parágrafo
quebrado em duas linhas.

### Corrigido

- **Item:** começa aqui
  e continua.
  - Subitem
    quebrado.
- Outro item.

```text
linha 1
linha 2
```

## [9.9.8] - 2029-01-01

Outra versão.

[9.9.9]: https://exemplo.com
"""


def test_paragrafos_e_itens_viram_uma_linha():
    assert notas_da_versao.notas(EXEMPLO, "9.9.9") == (
        "Um parágrafo quebrado em duas linhas.\n\n### Corrigido\n\n"
        "- **Item:** começa aqui e continua.\n  - Subitem quebrado.\n- Outro item.\n\n"
        "```text\nlinha 1\nlinha 2\n```\n"
    )


def test_versao_fora_do_changelog_para_a_publicacao():
    with pytest.raises(SystemExit, match="9.9.7"):
        notas_da_versao.notas(EXEMPLO, "9.9.7")


def test_notas_de_cada_versao_publicada_mantem_o_texto():
    changelog = (RAIZ / "CHANGELOG.md").read_text(encoding="utf-8")
    versoes = re.findall(r"^## \[(\d+\.\d+\.\d+)\]", changelog, re.M)
    assert versoes
    for versao in versoes:
        secao = "\n".join(notas_da_versao.secao(changelog, versao))
        notas = notas_da_versao.notas(changelog, versao)
        assert re.sub(r"\s+", "", notas) == re.sub(r"\s+", "", secao), versao
        assert notas.strip(), versao


def test_release_monta_as_notas_pelo_script():
    workflow = (RAIZ / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    assert "python3 .github/scripts/notas_da_versao.py" in workflow
