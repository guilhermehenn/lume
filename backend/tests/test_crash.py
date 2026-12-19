"""O app fechado de repente (janela fechada, processo morto, energia) não pode quebrar nada.

Cada teste mata um processo de verdade (``kill``, sem aviso) num ponto escolhido de uma
gravação e confere que: o banco abre íntegro, nada pela metade aparece com nome de arquivo bom
(backup, pacote, cofre) e a vez seguinte funciona normalmente, limpando as sobras.

O ponto da morte é marcado pelo próprio processo filho: ele grava um arquivo-marca e fica
parado ali; o teste espera a marca e mata. Assim o teste é determinístico (nada de sorte com o
tempo).
"""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import textwrap
import time
import urllib.request
from contextlib import closing
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

import pytest
from test_vaults import new_vault

from app import bootstrap, launcher
from app.core import config, files, paths, sqlite
from app.data import migrate
from app.launcher import close_gracefully_on_hangup, find_free_port
from app.services import backup, package
from app.vaults import registry, store
from app.vaults.maintenance import prepare_vaults

BACKEND = Path(__file__).resolve().parents[1]
OLD = time.time() - 2 * files.STALE_SECONDS  # "sobra antiga": de um processo que já morreu


def _age(*items: Path) -> None:
    for item in items:
        os.utime(item, (OLD, OLD))


def _killed_at_mark(code: str, mark: Path, *args: str, timeout: float = 60) -> None:
    """Roda ``code`` num processo filho e o mata (sem aviso) assim que ele gravar ``mark``."""
    env = {**os.environ, "PYTHONPATH": os.pathsep.join([str(BACKEND), *sys.path])}
    proc = subprocess.Popen(  # noqa: S603 - o próprio Python, com código fixo do teste
        [sys.executable, "-c", textwrap.dedent(code), str(mark), *args],
        cwd=BACKEND,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    try:
        deadline = time.monotonic() + timeout
        while not mark.exists():
            if proc.poll() is not None:
                output = proc.stdout.read().decode(errors="replace") if proc.stdout else ""
                pytest.fail(f"o processo terminou antes do ponto marcado:\n{output}")
            assert time.monotonic() < deadline, "o processo não chegou ao ponto marcado"
            time.sleep(0.02)
    finally:
        proc.kill()  # sem chance de terminar nada: como a energia caindo para o processo
        proc.wait(10)
        if proc.stdout:
            proc.stdout.close()


# Trecho comum dos processos filhos: grava a marca e fica parado até ser morto.
_PARK = """
import sys, time
from pathlib import Path
MARK = Path(sys.argv[1])
def park(*_args, **_kwargs):
    MARK.write_text("aqui")
    time.sleep(600)
"""


def _tables(db: Path) -> set[str]:
    # Pela abertura do app: no Windows, logo depois de matar o processo, ela repete por um instante.
    with closing(sqlite.connect(db)) as conn:
        rows = conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
    return {r[0] for r in rows}


# ---------------------------------------------------------------- banco interno (lume.db)


def test_migration_com_erro_no_meio_nao_deixa_tabela_nenhuma(isolated_settings, monkeypatch):
    from alembic.operations import Operations

    def boom(*_args, **_kwargs):
        raise RuntimeError("falha no meio da migration")

    monkeypatch.setattr(Operations, "create_index", boom)
    with pytest.raises(RuntimeError):
        migrate.upgrade()
    # Antes, as tabelas criadas até o erro ficavam, e a próxima abertura parava em
    # "table users already exists".
    assert _tables(paths.db_file()) == set()

    monkeypatch.undo()
    migrate.upgrade()
    assert not migrate.is_pending()


def test_processo_morto_no_meio_da_migration_do_banco_interno(isolated_settings, tmp_path):
    code = (
        _PARK
        + """
from alembic.operations import Operations
from app.data import migrate
Operations.create_index = park  # a primeira tabela já foi criada quando chega aqui
migrate.upgrade()
"""
    )
    _killed_at_mark(code, tmp_path / "marca")

    db = paths.db_file()
    assert backup.check_integrity(db) == "ok"
    assert not ({"users", "accounts"} & _tables(db))  # nada da migration pela metade
    assert migrate.is_pending()

    bootstrap.prepare(run_backup=True)  # a abertura seguinte migra normalmente
    assert not migrate.is_pending()
    assert {"users", "accounts", "categories", "transactions"} <= _tables(db)


def test_banco_interno_grava_com_synchronous_full(isolated_settings):
    from app.data.db import get_engine

    with get_engine().connect() as conn:
        assert conn.exec_driver_sql("PRAGMA synchronous").scalar() == 2  # FULL
        assert conn.exec_driver_sql("PRAGMA journal_mode").scalar() == "wal"


# ---------------------------------------------------------------- cofres


def test_processo_morto_no_meio_da_migration_do_cofre(isolated_settings, tmp_path, monkeypatch):
    session = new_vault()
    path = registry.path_for(session.vault_id)
    nova = store.SCHEMA_VERSION + 1
    code = (
        _PARK
        + f"""
from app.vaults import store
store.SCHEMA_VERSION = {nova}
store._MIGRATIONS[{nova}] = "CREATE TABLE teste_a (x);\\nCREATE TABLE teste_b (y);"
def split(_script):
    yield "CREATE TABLE teste_a (x)"
    park()
store._split_sql = split
with store.connect(Path(sys.argv[2])) as conn:
    store.migrate(conn)
"""
    )
    _killed_at_mark(code, tmp_path / "marca", str(path))

    assert backup.check_integrity(path) == "ok"
    with store.connect(path) as conn:
        assert store.schema_version(conn) == store.SCHEMA_VERSION  # a versão nova não entrou
    assert "teste_a" not in _tables(path)  # nem a metade dela

    monkeypatch.setattr(store, "SCHEMA_VERSION", nova)
    monkeypatch.setitem(
        store._MIGRATIONS, nova, "CREATE TABLE teste_a (x);\nCREATE TABLE teste_b (y);"
    )
    with store.connect(path) as conn:
        assert store.migrate(conn) == 1
    assert {"teste_a", "teste_b"} <= _tables(path)


def test_processo_morto_na_criacao_do_cofre_nao_deixa_cofre(isolated_settings, tmp_path):
    code = (
        _PARK
        + """
from app.vaults import registry
registry._fsync_file = park  # o arquivo temporário já está completo quando chega aqui
registry.create_vault(name="Casa", first_name="Ana", last_name="Lima",
                      email="ana@example.com", password="senha-forte-123")
"""
    )
    _killed_at_mark(code, tmp_path / "marca")

    leftovers = list(registry.vaults_dir().glob("*.creating*"))
    assert leftovers  # sobrou o temporário...
    assert registry.vault_files() == []  # ...mas nenhum cofre aparece na lista
    prepare_vaults(run_backup=False)
    assert not list(registry.vaults_dir().glob("*.creating*"))


# ---------------------------------------------------------------- backups


def test_processo_morto_no_meio_do_backup_nao_deixa_backup_falso(isolated_settings, tmp_path):
    session = new_vault()
    path = registry.path_for(session.vault_id)
    folder = registry.vault_backups_dir(session.vault_id)
    code = (
        _PARK
        + """
from app.services import backup
backup.check_integrity = park  # a cópia .partial já está gravada quando chega aqui
backup.create_backup("manual", db_path=Path(sys.argv[2]), backups_dir=Path(sys.argv[3]))
"""
    )
    _killed_at_mark(code, tmp_path / "marca", str(path), str(folder))

    partials = list(folder.glob("*.partial"))
    assert partials
    assert backup.list_backups(folder) == []  # nada com nome de backup bom

    later = datetime(2030, 1, 2, 3, 4, 5)  # outro nome: não reaproveita o .partial que sobrou
    info = backup.create_backup("manual", db_path=path, backups_dir=folder, now=later)
    assert info is not None and backup.check_integrity(info.path) == "ok"
    # Recente, a sobra fica (pode ser de outro processo copiando agora); antiga, vai embora.
    assert all(p.exists() for p in partials)
    _age(*partials)
    bootstrap.remove_leftovers()
    assert not list(folder.glob("*.partial"))
    assert [b.path for b in backup.list_backups(folder)] == [info.path]


def test_processo_morto_na_copia_extra_nao_deixa_backup_truncado(
    isolated_settings, tmp_path, monkeypatch
):
    extra = tmp_path / "pendrive"
    monkeypatch.setenv("LUME_BACKUP_EXTRA_DIR", str(extra))
    config.reset_settings()
    session = new_vault()
    path = registry.path_for(session.vault_id)
    folder = registry.vault_backups_dir(session.vault_id)
    code = (
        _PARK
        + """
from app.core import files
from app.services import backup
real = files.fsync_file
def fsync(target):
    if str(target).startswith(sys.argv[4]):
        park()  # a cópia extra está no .partial, ainda sem o nome final
    real(target)
files.fsync_file = fsync
backup.create_backup("manual", db_path=Path(sys.argv[2]), backups_dir=Path(sys.argv[3]),
                     extra_dir=Path(sys.argv[4]))
"""
    )
    _killed_at_mark(code, tmp_path / "marca", str(path), str(folder), str(extra))

    [made] = backup.list_backups(folder)  # o backup principal terminou e está bom
    assert backup.check_integrity(made.path) == "ok"
    assert backup.list_backups(extra) == []  # a cópia extra não aparece pela metade
    assert list(extra.glob("*.partial"))


# ---------------------------------------------------------------- pacote


def test_processo_morto_no_meio_do_pacote_nao_deixa_pacote_falso(isolated_settings, tmp_path):
    new_vault()
    dest = tmp_path / "pendrive"
    code = (
        _PARK
        + """
from app.services import package
package.verify_package = park  # o .zip.partial já está gravado quando chega aqui
package.build_package(Path(sys.argv[2]))
"""
    )
    _killed_at_mark(code, tmp_path / "marca", str(dest))

    assert not list(dest.glob("*.zip"))  # nenhum pacote com nome de pacote pronto
    partials = list(dest.glob("Lume-backup_*.zip.partial"))
    work = list(paths.temp_dir().glob("pacote-*"))
    assert partials and work
    # As cópias de trabalho ficam na pasta de dados, não no temporário do sistema.
    assert all(paths.data_dir() in w.parents for w in work)

    _age(*partials, *work)
    result = package.build_package(dest)
    assert package.verify_package(result.path) == len(result.items)
    assert not list(dest.glob("*.partial"))
    assert not list(paths.temp_dir().glob("pacote-*"))


# ---------------------------------------------------------------- arquivos e sobras


def test_sobras_antigas_sao_apagadas_e_recentes_ficam(isolated_settings, tmp_path, monkeypatch):
    extra = tmp_path / "pendrive"
    monkeypatch.setenv("LUME_BACKUP_EXTRA_DIR", str(extra))
    config.reset_settings()
    session = new_vault()
    vault_folder = registry.vault_backups_dir(session.vault_id)
    info = backup.create_backup(
        "manual", db_path=registry.path_for(session.vault_id), backups_dir=vault_folder
    )
    cache = paths.data_dir() / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    work = paths.temp_dir() / "pacote-abc"
    work.mkdir(parents=True)
    (work / "lume.db").write_bytes(b"x")
    (extra / "cofres" / session.vault_id).mkdir(parents=True)

    old = [
        paths.backups_dir() / "lume_2026-01-01_00-00-00_auto.db.partial",
        vault_folder / "x_2026-01-01_00-00-00_auto.db.partial",
        cache / "mercado.1-2.tmp",
        paths.data_dir() / "instancia.json.tmp",
        extra / "lume_2026-01-01_00-00-00_auto.db.partial",
        extra / "cofres" / session.vault_id / "x_2026-01-01_00-00-00_auto.db.partial",
    ]
    for item in old:
        item.parent.mkdir(parents=True, exist_ok=True)
        item.write_bytes(b"pela metade")
    recent = vault_folder / "y_2026-01-02_00-00-00_auto.db.partial"
    recent.write_bytes(b"outro processo copiando agora")
    _age(*old, work)

    removed = bootstrap.remove_leftovers()
    assert {p.resolve() for p in removed} == {p.resolve() for p in (*old, work)}
    assert recent.exists()
    assert info.path.exists()  # backups de verdade nunca são tocados
    assert registry.path_for(session.vault_id).exists()


def test_env_e_criado_de_uma_vez(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "PROJECT_ROOT", tmp_path)
    (tmp_path / ".env.example").write_text("LUME_PORT=8765\n", encoding="utf-8")

    def fail(*_args):
        raise OSError("energia caiu bem aqui")

    monkeypatch.setattr(files.os, "replace", fail)
    with pytest.raises(OSError):
        config.ensure_env_file()
    assert sorted(p.name for p in tmp_path.iterdir()) == [".env.example"]  # nem .env, nem sobra

    monkeypatch.undo()
    monkeypatch.setattr(config, "PROJECT_ROOT", tmp_path)
    assert config.ensure_env_file() is True
    assert (tmp_path / ".env").read_text(encoding="utf-8") == "LUME_PORT=8765\n"
    if os.name == "posix":
        assert (tmp_path / ".env").stat().st_mode & 0o777 == 0o600
    assert sorted(p.name for p in tmp_path.iterdir()) == [".env", ".env.example"]


def test_write_text_atomic_mantem_o_antigo_se_a_troca_falhar(tmp_path, monkeypatch):
    target = tmp_path / "dados.json"
    target.write_text("antigo", encoding="utf-8")

    def fail(*_args):
        raise OSError("disco cheio")

    monkeypatch.setattr(files.os, "replace", fail)
    with pytest.raises(OSError):
        files.write_text_atomic(target, "novo")
    assert target.read_text(encoding="utf-8") == "antigo"
    assert [p.name for p in tmp_path.iterdir()] == ["dados.json"]


def test_interface_anterior_e_usada_se_a_troca_foi_interrompida(tmp_path, monkeypatch):
    from app import main

    monkeypatch.setattr(main, "get_settings", lambda: SimpleNamespace(project_root=tmp_path))
    frontend = tmp_path / "frontend"
    assert main.static_dir() == main.PLACEHOLDER_DIR

    (frontend / "dist.anterior").mkdir(parents=True)
    (frontend / "dist.anterior" / "index.html").write_text("anterior", encoding="utf-8")
    (frontend / "dist").mkdir()  # pela metade: sem index.html
    assert main.static_dir() == frontend / "dist.anterior"

    (frontend / "dist" / "index.html").write_text("nova", encoding="utf-8")
    assert main.static_dir() == frontend / "dist"


# ---------------------------------------------------------------- fechar a janela


@pytest.mark.skipif(not hasattr(signal, "SIGHUP"), reason="SIGHUP só existe no macOS e no Linux")
def test_sighup_vira_encerramento_com_calma():
    terms: list[int] = []
    hups: list[int] = []
    previous_term = signal.signal(signal.SIGTERM, lambda signum, _frame: terms.append(signum))
    previous_hup = signal.signal(signal.SIGHUP, lambda signum, _frame: hups.append(signum))
    try:
        before = (signal.getsignal(signal.SIGHUP), signal.getsignal(signal.SIGTERM))
        with close_gracefully_on_hangup():
            # Durante o servidor, o uvicorn põe o próprio tratador de SIGTERM; aqui, um que anota.
            signal.signal(signal.SIGTERM, lambda signum, _frame: terms.append(signum))
            signal.raise_signal(signal.SIGHUP)
            time.sleep(0.05)  # o Python roda o tratador entre uma instrução e outra
            assert terms == [signal.SIGTERM]
            assert hups == []
            # Depois de encerrar, o uvicorn repete o SIGTERM com o tratador de antes (o nosso).
            signal.signal(signal.SIGTERM, launcher._terminated)
            with pytest.raises(SystemExit) as exit_info:
                signal.raise_signal(signal.SIGTERM)
                time.sleep(0.05)
            assert exit_info.value.code == 0
        assert (signal.getsignal(signal.SIGHUP), signal.getsignal(signal.SIGTERM)) == before
    finally:
        signal.signal(signal.SIGTERM, previous_term)
        signal.signal(signal.SIGHUP, previous_hup)


@pytest.mark.skipif(not hasattr(signal, "SIGHUP"), reason="SIGHUP só existe no macOS e no Linux")
def test_fechar_a_janela_do_terminal_encerra_o_servidor_com_calma(isolated_settings):
    port = find_free_port(18765, attempts=200)
    env = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join([str(BACKEND), *sys.path]),
        "LUME_PORT": str(port),
    }
    proc = subprocess.Popen(  # noqa: S603 - o próprio app, com opções fixas do teste
        [sys.executable, "-m", "app", "--no-browser", "--port", str(port)],
        cwd=BACKEND,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        deadline = time.monotonic() + 60
        while True:
            assert proc.poll() is None, "o app terminou sozinho"
            try:
                with urllib.request.urlopen(  # noqa: S310 - endereço local do próprio teste
                    f"http://127.0.0.1:{port}/api/health", timeout=1
                ):
                    break
            except OSError:
                assert time.monotonic() < deadline, "o app não abriu"
                time.sleep(0.2)
        proc.send_signal(signal.SIGHUP)  # o que o sistema manda quando a janela fecha
        proc.wait(30)
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(10)
    log = (paths.logs_dir() / "app.log").read_text(encoding="utf-8")
    # Morte na hora (sem o tratador) não chegaria a registrar o fim do servidor.
    assert "Finished server process" in log
    assert proc.returncode == 0  # saiu pelo caminho normal...
    assert not (paths.data_dir() / "instancia.json").exists()  # ...que apaga a porta anotada
