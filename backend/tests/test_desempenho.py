"""A folga dos limites de tempo (tests/desempenho.py)."""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from desempenho import VARIAVEL, ler_folga

TESTS = Path(__file__).parent
WORKFLOWS = TESTS.parents[1] / ".github" / "workflows"


@pytest.mark.parametrize(("valor", "esperado"), [(None, 1.0), ("", 1.0), ("1", 1.0), ("3", 3.0)])
def test_folga_lida(valor, esperado):
    assert ler_folga(valor) == esperado


@pytest.mark.parametrize("valor", ["três", "0.5", "0", "-2", "nan", "inf"])
def test_folga_invalida_para_os_testes(valor):
    with pytest.raises(ValueError, match=VARIAVEL):
        ler_folga(valor)


def test_workflows_que_rodam_o_pytest_definem_a_folga():
    """Os executores do GitHub são compartilhados: sem a folga, um teste de volume falha à toa."""
    for workflow in ("ci.yml", "release.yml"):
        text = (WORKFLOWS / workflow).read_text(encoding="utf-8")
        assert re.search(rf"^\s+{VARIAVEL}: \"\d+\"", text, re.M), workflow


def test_limites_de_tempo_passam_pela_folga():
    """Um limite de tempo escrito direto no teste não ganharia a folga da máquina."""
    medida = re.compile(
        r"\b(elapsed|merged|restored|saved|opened|best|ms|\w+_in|\w+_time|median\(values\))"
        r"\s*<=?\s*\d"
    )
    soltos = [
        f"{path.name}:{n}: {line.strip()}"
        for path in sorted(TESTS.glob("test_*.py"))
        for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1)
        if medida.search(line)
    ]
    assert soltos == []
