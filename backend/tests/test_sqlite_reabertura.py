"""Reabertura de um arquivo SQLite após o erro transitório do Windows (app.core.sqlite).

Logo depois de outro processo ser fechado de repente, o Windows demora um instante para soltar o
``-shm`` do modo WAL, e o SQLite devolve ``SQLITE_IOERR_TRUNCATE`` a quem abre o arquivo. Só a
abertura é repetida, e só esse erro, só no Windows. Os cofres (``store.connect``), a conferência
de integridade dos backups e o banco interno passam pela mesma abertura.
"""

import sqlite3
import sys
from contextlib import closing
from unittest import mock

import pytest

from app.core import sqlite
from app.services import backup
from app.vaults import store


def erro_sqlite(codigo):
    erro = sqlite3.OperationalError("erro simulado de SQLite")
    erro.sqlite_errorcode = codigo
    return erro


class ConexaoQueFalhaNaConfiguracao:
    def __init__(self, conexao, erro):
        self.conexao = conexao
        self.erro = erro
        self.row_factory = None
        self.fechada = False

    def execute(self, sql):
        if sql == "PRAGMA journal_mode=WAL":
            raise self.erro
        return self.conexao.execute(sql)

    def close(self):
        self.fechada = True
        self.conexao.close()


@pytest.fixture
def cofre(tmp_path):
    return tmp_path / "cofre.db"


@pytest.fixture
def banco_com_dados(cofre):
    with closing(sqlite3.connect(cofre)) as conn:
        conn.execute("CREATE TABLE dados (valor INTEGER)")
        conn.execute("INSERT INTO dados VALUES (42)")
        conn.commit()
    return cofre


def test_reabre_no_windows_e_fecha_conexao_que_falhou(cofre):
    tentativas = []
    falha = erro_sqlite(sqlite3.SQLITE_IOERR_TRUNCATE)
    conectar = sqlite3.connect

    def abrir(*args, **kwargs):
        conn = conectar(*args, **kwargs)
        if not tentativas:
            conn = ConexaoQueFalhaNaConfiguracao(conn, falha)
        tentativas.append(conn)
        return conn

    with (
        mock.patch.object(sys, "platform", "win32"),
        mock.patch.object(sqlite.sqlite3, "connect", side_effect=abrir),
        mock.patch.object(sqlite.time, "sleep") as espera,
        store.connect(cofre) as conn,
    ):
        conn.execute("CREATE TABLE dados (valor INTEGER)")
        conn.execute("INSERT INTO dados VALUES (42)")
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert conn.execute("SELECT valor FROM dados").fetchone()[0] == 42
        assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    assert len(tentativas) == 2
    assert tentativas[0].fechada
    espera.assert_called_once()


def test_erro_persistente_no_windows_nao_e_ignorado(cofre):
    falha = erro_sqlite(sqlite3.SQLITE_IOERR_TRUNCATE)
    with (
        mock.patch.object(sys, "platform", "win32"),
        mock.patch.object(sqlite.sqlite3, "connect", side_effect=falha) as abrir,
        mock.patch.object(sqlite.time, "monotonic", side_effect=[0, 0, 1, 2, 3]),
        mock.patch.object(sqlite.time, "sleep") as espera,
        pytest.raises(sqlite3.OperationalError) as erro,
        store.connect(cofre),
    ):
        pytest.fail("Uma conexão que falha não pode ser usada")
    assert erro.value is falha
    assert abrir.call_count == 4
    assert espera.call_count == 3


def test_reabre_em_modo_somente_leitura(banco_com_dados):
    falha = erro_sqlite(sqlite3.SQLITE_IOERR_TRUNCATE)
    conn_ro = sqlite3.connect(banco_com_dados.resolve().as_uri() + "?mode=ro", uri=True)
    with (
        closing(conn_ro),
        mock.patch.object(sys, "platform", "win32"),
        mock.patch.object(sqlite.sqlite3, "connect", side_effect=[falha, conn_ro]) as abrir,
        mock.patch.object(sqlite.time, "sleep"),
        store.connect(banco_com_dados, readonly=True) as conn,
    ):
        assert conn.execute("SELECT valor FROM dados").fetchone()[0] == 42
    assert abrir.call_count == 2


def test_somente_leitura_repete_quando_a_primeira_leitura_falha(banco_com_dados):
    # Em modo somente leitura, os PRAGMAs da abertura não leem o arquivo: o erro do Windows
    # aparecia na primeira consulta, fora da repetição (a lista de cofres, o "cofres" do terminal).
    falha = erro_sqlite(sqlite3.SQLITE_IOERR_TRUNCATE)
    conectar = sqlite3.connect
    tentativas = []

    class FalhaNaPrimeiraLeitura:
        def __init__(self, conn):
            self.conn = conn
            self.row_factory = None
            self.fechada = False

        def execute(self, sql, *args):
            if sql == "PRAGMA schema_version":
                raise falha
            return self.conn.execute(sql, *args)

        def close(self):
            self.fechada = True
            self.conn.close()

    def abrir(*args, **kwargs):
        conn = conectar(*args, **kwargs)
        if not tentativas:
            conn = FalhaNaPrimeiraLeitura(conn)
        tentativas.append(conn)
        return conn

    with (
        mock.patch.object(sys, "platform", "win32"),
        mock.patch.object(sqlite.sqlite3, "connect", side_effect=abrir),
        mock.patch.object(sqlite.time, "sleep") as espera,
        store.connect(banco_com_dados, readonly=True) as conn,
    ):
        assert conn.execute("SELECT valor FROM dados").fetchone()[0] == 42
    assert len(tentativas) == 2
    assert tentativas[0].fechada
    espera.assert_called_once()


def test_outro_erro_no_windows_nao_e_repetido(cofre):
    falha = erro_sqlite(sqlite3.SQLITE_IOERR_WRITE)
    with (
        mock.patch.object(sys, "platform", "win32"),
        mock.patch.object(sqlite.sqlite3, "connect", side_effect=falha) as abrir,
        mock.patch.object(sqlite.time, "sleep") as espera,
        pytest.raises(sqlite3.OperationalError) as erro,
        store.connect(cofre),
    ):
        pytest.fail("Uma conexão que falha não pode ser usada")
    assert erro.value is falha
    abrir.assert_called_once()
    espera.assert_not_called()


def test_erro_igual_fora_do_windows_nao_e_repetido(cofre):
    falha = erro_sqlite(sqlite3.SQLITE_IOERR_TRUNCATE)
    with (
        mock.patch.object(sys, "platform", "linux"),
        mock.patch.object(sqlite.sqlite3, "connect", side_effect=falha) as abrir,
        mock.patch.object(sqlite.time, "sleep") as espera,
        pytest.raises(sqlite3.OperationalError) as erro,
        store.connect(cofre),
    ):
        pytest.fail("Uma conexão que falha não pode ser usada")
    assert erro.value is falha
    abrir.assert_called_once()
    espera.assert_not_called()


def test_erro_de_operacao_nao_repete_o_codigo_do_usuario(cofre):
    falha = erro_sqlite(sqlite3.SQLITE_IOERR_TRUNCATE)
    with (
        mock.patch.object(sys, "platform", "win32"),
        mock.patch.object(sqlite.sqlite3, "connect", wraps=sqlite3.connect) as abrir,
        mock.patch.object(sqlite.time, "sleep") as espera,
        pytest.raises(sqlite3.OperationalError) as erro,
        store.connect(cofre),
    ):
        raise falha
    assert erro.value is falha
    abrir.assert_called_once()
    espera.assert_not_called()


def test_conferir_integridade_reabre_no_windows(banco_com_dados):
    # O caminho de test_crash.py no CI do Windows: o processo morto no meio de uma gravação e a
    # conferência logo em seguida davam "erro: disk I/O error".
    falha = erro_sqlite(sqlite3.SQLITE_IOERR_TRUNCATE)
    conectar = sqlite3.connect
    tentativas = []

    def abrir(*args, **kwargs):
        tentativas.append(args)
        if len(tentativas) == 1:
            raise falha
        return conectar(*args, **kwargs)

    with (
        mock.patch.object(sys, "platform", "win32"),
        mock.patch.object(sqlite.sqlite3, "connect", side_effect=abrir),
        mock.patch.object(sqlite.time, "sleep") as espera,
    ):
        assert backup.check_integrity(banco_com_dados) == "ok"
    assert len(tentativas) == 2
    espera.assert_called_once()


def test_conferir_integridade_le_o_arquivo_dentro_da_abertura(banco_com_dados):
    # O sqlite3 só toca no arquivo no primeiro comando: sem a leitura do cabeçalho dentro da
    # abertura, o erro do Windows apareceria depois, fora da repetição.
    comandos = []
    conectar = sqlite3.connect

    class Espiao:
        def __init__(self, conn):
            self.conn = conn

        def execute(self, sql, *args):
            comandos.append(sql)
            return self.conn.execute(sql, *args)

        def close(self):
            self.conn.close()

    with mock.patch.object(
        sqlite.sqlite3, "connect", side_effect=lambda *a, **k: Espiao(conectar(*a, **k))
    ):
        assert backup.check_integrity(banco_com_dados) == "ok"
    assert comandos[0] == "PRAGMA schema_version"


def test_banco_interno_reabre_no_windows(isolated_settings):
    from app.data import db

    falha = erro_sqlite(sqlite3.SQLITE_IOERR_TRUNCATE)
    conectar = sqlite3.connect
    tentativas = []

    def abrir(*args, **kwargs):
        tentativas.append(args)
        if len(tentativas) == 1:
            raise falha
        return conectar(*args, **kwargs)

    db.reset_engine()
    try:
        with (
            mock.patch.object(sqlite, "is_transient_open_error", lambda exc: exc is falha),
            mock.patch.object(sqlite.sqlite3, "connect", side_effect=abrir),
            mock.patch.object(sqlite.time, "sleep") as espera,
            db.get_engine().connect() as conn,
        ):
            assert conn.exec_driver_sql("PRAGMA journal_mode").scalar() == "wal"
            assert conn.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
    finally:
        db.reset_engine()
    assert len(tentativas) == 2
    espera.assert_called_once()
