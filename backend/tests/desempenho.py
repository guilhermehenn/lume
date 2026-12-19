"""Limites de tempo dos testes de volume.

Cada limite é escrito para um computador comum: várias vezes o tempo medido, para pegar uma
mudança que deixa a operação muitas vezes mais lenta (conferir o cofre inteiro a cada item, uma
consulta por lançamento), não uma variação de poucos segundos.

Numa máquina compartilhada, como os executores do GitHub Actions, o mesmo trabalho às vezes leva
várias vezes mais, por causa de outras máquinas no mesmo servidor e do antivírus no Windows. A
variável ``FOLGA_DE_TEMPO_DOS_TESTES`` multiplica todos os limites de uma vez; os workflows a
definem. Sem ela, vale o limite escrito no teste.

Uma conferência de que algo não espera (2 s contra a espera de 10 s do SQLite, por exemplo) não
usa a folga: com ela, o limite chegaria perto da espera e a conferência deixaria de separar as duas.
"""

from __future__ import annotations

import math
import os

VARIAVEL = "FOLGA_DE_TEMPO_DOS_TESTES"


def ler_folga(valor: str | None) -> float:
    """A folga pedida, 1 se não houver. Valor inválido para os testes em vez de ser ignorado."""
    if valor is None or not valor.strip():
        return 1.0
    try:
        folga = float(valor)
    except ValueError:
        raise ValueError(f"{VARIAVEL} precisa ser um número, veio {valor!r}") from None
    if not math.isfinite(folga) or folga < 1:
        raise ValueError(f"{VARIAVEL} precisa ser 1 ou mais, veio {valor!r}")
    return folga


FOLGA = ler_folga(os.environ.get(VARIAVEL))


def limite(segundos: float) -> float:
    """Limite de tempo de um teste de volume, já com a folga da máquina."""
    return segundos * FOLGA
