"""Backup pelo terminal: backup de tudo, pacote para fora do computador e verificação
(app/services/package.py e os comandos backup --todos, pacote e verificar-backups)."""

import json
import shutil
import zipfile
from datetime import datetime, timedelta

import pytest
from test_vaults import PASSWORD, new_vault

from app import cli
from app.core import config
from app.services import backup, package
from app.vaults import registry, service
from app.vaults.sessions import SESSIONS


def _zip_root(path):
    with zipfile.ZipFile(path) as archive:
        return archive.namelist()[0].split("/")[0]


def test_pacote_com_cada_cofre_manifesto_e_leia_me(isolated_settings, tmp_path):
    first = new_vault("Pessoal", "maria@example.com")
    second = new_vault("Casa", "joao@example.com")
    result = package.build_package(tmp_path / "pendrive")

    assert result.path.name.startswith("Lume-backup_") and result.path.suffix == ".zip"
    assert not list((tmp_path / "pendrive").glob("*.partial"))
    assert result.failures == []
    assert {i.vault_id for i in result.items} == {first.vault_id, second.vault_id}
    assert package.verify_package(result.path) == 2

    root = _zip_root(result.path)
    with zipfile.ZipFile(result.path) as archive:
        names = set(archive.namelist())
        manifest = json.loads(archive.read(f"{root}/manifesto.json"))
        readme = archive.read(f"{root}/LEIA-ME.txt").decode("utf-8")
    assert f"{root}/cofres/{first.vault_id}.db" in names
    assert manifest["formato"] == 1 and manifest["app"] == "Lume"
    assert {a["nome"] for a in manifest["arquivos"]} == {"Pessoal", "Casa"}
    assert all(len(a["sha256"]) == 64 for a in manifest["arquivos"])
    assert "não são criptografados" in readme and "Como restaurar" in readme
    assert 'Cofre "Pessoal" (Maria)' in readme


def test_pacote_restaura_num_computador_novo(isolated_settings, tmp_path, monkeypatch):
    # O caminho do LEIA-ME: copiar cofres/<id>.db para a pasta de dados nova e entrar.
    session = new_vault("Pessoal", "maria@example.com")
    result = package.build_package(tmp_path / "pendrive")
    extracted = tmp_path / "extraido"
    with zipfile.ZipFile(result.path) as archive:
        archive.extractall(extracted)
    vault_file = extracted / _zip_root(result.path) / "cofres" / f"{session.vault_id}.db"

    monkeypatch.setenv("LUME_DATA_DIR", str(tmp_path / "computador-novo"))
    config.reset_settings()
    SESSIONS.clear()
    registry.ensure_dirs()
    shutil.copy2(vault_file, registry.vaults_dir() / vault_file.name)

    assert [v.name for v in registry.list_vaults()] == ["Pessoal"]
    again = service.login(session.vault_id, "maria@example.com", PASSWORD)
    assert again.data_key == session.data_key


def test_pacote_nao_vai_para_dentro_da_pasta_de_dados(isolated_settings):
    new_vault()
    with pytest.raises(package.PackageError, match="fora da pasta de dados"):
        package.build_package(isolated_settings / "cofres" / "copia")


def test_pacote_sem_dados_e_sem_espaco(isolated_settings, tmp_path, monkeypatch):
    with pytest.raises(package.PackageError, match="Ainda não há dados"):
        package.build_package(tmp_path / "pendrive")
    new_vault()
    usage = shutil.disk_usage(tmp_path)
    monkeypatch.setattr(package.shutil, "disk_usage", lambda _p: usage._replace(free=1024))
    with pytest.raises(package.PackageError, match="Pouco espaço"):
        package.build_package(tmp_path / "pendrive")


def test_cofre_ilegivel_fica_de_fora_e_o_resto_vai(isolated_settings, tmp_path):
    new_vault("Pessoal")
    broken = registry.vaults_dir() / ("f" * 32 + ".db")
    broken.write_bytes(b"isto nao e um banco sqlite" * 100)
    result = package.build_package(tmp_path / "pendrive")
    assert [i.name for i in result.items] == ["Pessoal"]
    assert len(result.failures) == 1 and "ffffffff" in result.failures[0]


def test_pacote_adulterado_nao_passa_na_conferencia(isolated_settings, tmp_path):
    new_vault()
    result = package.build_package(tmp_path / "pendrive")
    root = _zip_root(result.path)
    tampered = tmp_path / "adulterado.zip"
    with zipfile.ZipFile(result.path) as src, zipfile.ZipFile(tampered, "w") as dst:
        for item in src.infolist():
            data = src.read(item)
            if item.filename.endswith(".db"):
                data = data[:-10] + b"0123456789"
            dst.writestr(item, data)
    assert root
    with pytest.raises(package.PackageError, match="não confere"):
        package.verify_package(tampered)


def test_comando_backup_todos(isolated_settings, capsys):
    new_vault("Pessoal")
    new_vault("Casa", "joao@example.com")
    assert cli.main(["backup", "--todos"]) == 0
    out = capsys.readouterr().out
    assert out.count("[ ok  ] Cofre") == 2 and "Pasta dos backups" in out
    for vault in registry.list_vaults():
        assert len(backup.list_backups(registry.vault_backups_dir(vault.id))) == 1


def test_comando_pacote(isolated_settings, tmp_path, capsys):
    new_vault()
    assert cli.main(["pacote", "--destino", str(tmp_path / "pendrive")]) == 0
    out = capsys.readouterr().out
    assert "[ ok  ] Pacote salvo: " in out and "não é criptografado" in out
    assert cli.main(["pacote", "--destino", str(isolated_settings / "x")]) == 1


def test_comando_verificar_backups(isolated_settings, capsys, monkeypatch):
    new_vault("Pessoal")
    assert cli.main(["verificar-backups"]) == 0
    assert "nenhum backup ainda" in capsys.readouterr().out

    assert cli.main(["backup", "--todos"]) == 0
    capsys.readouterr()
    assert cli.main(["verificar-backups"]) == 0
    out = capsys.readouterr().out
    assert '[ ok  ] Cofre "Pessoal" (Maria): 1 backup' in out and "íntegro" in out
    assert "Cópia extra fora do computador: desativada" in out

    # Daqui a 10 dias, sem abrir o Lume: aviso.
    later = datetime.now() + timedelta(days=10)
    monkeypatch.setattr(cli, "datetime", type("D", (), {"now": staticmethod(lambda: later)}))
    assert cli.main(["verificar-backups"]) == 0
    assert "o mais recente é de há 10 dias" in capsys.readouterr().out


def test_comando_verificar_backups_acusa_copia_estragada(isolated_settings, capsys):
    new_vault("Pessoal")
    cli.main(["backup", "--todos"])
    vault = registry.list_vaults()[0]
    latest = backup.list_backups(registry.vault_backups_dir(vault.id))[0].path
    latest.write_bytes(latest.read_bytes()[:4096] + b"\x00" * 4096 * 3)
    capsys.readouterr()
    assert cli.main(["verificar-backups"]) == 1
    assert "[falha]" in capsys.readouterr().out
