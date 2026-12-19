"""Abrir um arquivo SQLite, também logo depois de outro processo ser fechado de repente.

No Windows, um processo morto (o Lume fechado pelo Gerenciador de Tarefas, uma queda de energia
para o processo) demora um instante para soltar o arquivo ``-shm`` do modo WAL. O SQLite anterior
à correção 7c103a0b7d devolve ``SQLITE_IOERR_TRUNCATE`` ("disk I/O error") a quem abre o banco
nessa janela. Aqui só a abertura é repetida, por até 3 segundos: a conexão nova, os PRAGMAs dela
e uma leitura do cabeçalho. Nada do que a pessoa pediu é repetido.

Todo lugar do app que abre um arquivo do Lume (cofres, banco interno, backups) passa por aqui.
Sem dependências do resto do app.
"""

from __future__ import annotations

import sqlite3
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

#: Por quanto tempo a abertura é repetida antes de desistir.
RETRY_SECONDS = 3.0
#: Intervalo entre as tentativas.
RETRY_INTERVAL = 0.05


def _probe(conn: sqlite3.Connection) -> None:
    # O sqlite3 só toca no arquivo no primeiro comando que lê. Ler o cabeçalho faz o SQLite abrir
    # o banco (e o -shm do WAL) aqui dentro, onde a abertura ainda pode ser repetida. Um PRAGMA
    # que só muda a conexão (foreign_keys) não lê o arquivo.
    conn.execute("PRAGMA schema_version").fetchone()


def is_transient_open_error(exc: BaseException) -> bool:
    """O erro do Windows que passa sozinho em instantes (e só ele)."""
    return (
        sys.platform == "win32"
        and isinstance(exc, sqlite3.OperationalError)
        and getattr(exc, "sqlite_errorcode", None) == sqlite3.SQLITE_IOERR_TRUNCATE
    )


def connect(
    database: str | Path,
    *,
    setup: Callable[[sqlite3.Connection], None] | None = None,
    **kwargs: Any,
) -> sqlite3.Connection:
    """``sqlite3.connect`` que já abriu o arquivo de verdade.

    ``setup`` recebe a conexão nova (os PRAGMAs de quem chama); depois dele, o cabeçalho é lido,
    também em modo somente leitura. Uma conexão que falhou é sempre fechada. Outros erros, e o
    mesmo erro fora do Windows, não são repetidos.
    """
    deadline = time.monotonic() + RETRY_SECONDS
    while True:
        conn = None
        try:
            conn = sqlite3.connect(database, **kwargs)
            if setup is not None:
                setup(conn)
            _probe(conn)
        except BaseException as exc:
            if conn is not None:
                conn.close()
            if not is_transient_open_error(exc):
                raise
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise
            time.sleep(min(RETRY_INTERVAL, remaining))
        else:
            return conn
