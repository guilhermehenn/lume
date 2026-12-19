"""Conexão com o banco.

Hoje: SQLite local em modo WAL. Na nuvem: trocar ``database_url`` por PostgreSQL.
Os PRAGMAs abaixo valem só para SQLite.

Fechar o app de repente (janela fechada, queda de energia) não pode deixar o banco pela metade:
- ``synchronous=FULL``: uma gravação confirmada já está no disco;
- transações de verdade, também para ``CREATE``/``ALTER``: o módulo sqlite3 do Python só abre
  transação antes de ``INSERT``/``UPDATE``/``DELETE``, então uma migration com várias tabelas
  era gravada aos pedaços. Aqui o próprio SQLAlchemy manda o ``BEGIN`` (receita da documentação
  do SQLAlchemy para o pysqlite), e uma migration interrompida não deixa nada para trás.
"""

from __future__ import annotations

import sqlite3
from functools import lru_cache

import sqlalchemy as sa
from sqlalchemy import event
from sqlalchemy.engine import Engine

from app.core import sqlite
from app.core.paths import db_file


def database_url() -> str:
    return f"sqlite:///{db_file().as_posix()}"


def _apply_sqlite_pragmas(dbapi_connection, _connection_record) -> None:  # noqa: ANN001
    # Sem transação implícita do módulo sqlite3: quem abre a transação é o _begin abaixo.
    dbapi_connection.isolation_level = None
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys=ON")  # o SQLite vem com isso DESLIGADO
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=FULL")
        cursor.execute("PRAGMA busy_timeout=10000")
    finally:
        cursor.close()


def _begin(connection) -> None:  # noqa: ANN001
    """Toda transação do SQLAlchemy vira uma transação do SQLite, inclusive com DDL."""
    connection.exec_driver_sql("BEGIN")


@lru_cache(maxsize=1)
def get_engine() -> Engine:
    # O SQLite cria o arquivo, mas não a pasta: sem ela, "unable to open database file".
    db_file().parent.mkdir(parents=True, exist_ok=True)
    path = db_file()

    def connect() -> sqlite3.Connection:
        # A abertura passa por app.core.sqlite: no Windows, logo depois de o Lume ser fechado de
        # repente, ela é repetida por um instante. Os PRAGMAs vêm depois, no evento "connect".
        # O arquivo é o desta hora, o mesmo da URL do engine.
        return sqlite.connect(path, check_same_thread=False, timeout=10)

    engine = sa.create_engine(database_url(), creator=connect)
    event.listen(engine, "connect", _apply_sqlite_pragmas)
    event.listen(engine, "begin", _begin)
    return engine


def reset_engine() -> None:
    """Fecha as conexões e descarta o engine em cache (usado nos testes e no restore)."""
    if get_engine.cache_info().currsize:
        get_engine().dispose()
    get_engine.cache_clear()
