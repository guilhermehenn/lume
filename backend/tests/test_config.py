from pathlib import Path

import pytest

from app.core.config import (
    PROJECT_ROOT,
    ConfigError,
    is_cloud_synced,
    load_settings,
    read_env_file,
)


def _env(tmp_path: Path, **extra: str) -> dict[str, str]:
    base = {"LUME_IGNORE_DOTENV": "1", "LUME_DATA_DIR": str(tmp_path / "dados")}
    base.update(extra)
    return base


def test_padroes(tmp_path):
    s = load_settings(_env(tmp_path))
    assert s.app_name == "Lume"
    assert s.port == 8765
    assert s.backup_keep_daily == 7
    assert s.backup_keep_weekly == 4
    assert s.backup_extra_dir is None
    assert s.data_dir == (tmp_path / "dados").resolve()


def test_pasta_padrao_usa_nome_do_app(tmp_path):
    s = load_settings({"LUME_IGNORE_DOTENV": "1", "LUME_NAME": "MeuApp"})
    assert s.data_dir.name == "MeuApp"


def test_le_arquivo_env(tmp_path):
    env_file = tmp_path / ".env"
    env_file.write_text(
        '# comentário\nLUME_PORT=9000\nLUME_DISPLAY_NAME="Minhas Finanças"\nOUTRA=ignorada\n',
        encoding="utf-8",
    )
    values = read_env_file(env_file)
    assert values == {"LUME_PORT": "9000", "LUME_DISPLAY_NAME": "Minhas Finanças"}


def test_env_antigo_com_app_continua_valendo_e_o_nome_novo_vence(tmp_path):
    # Um .env criado antes da 1.4.0 usa APP_; no mesmo arquivo, o nome novo vence.
    env_file = tmp_path / ".env"
    env_file.write_text(
        "APP_PORT=9000\nAPP_BACKUP_KEEP_DAILY=10\nLUME_BACKUP_KEEP_DAILY=12\n", encoding="utf-8"
    )
    assert read_env_file(env_file) == {"LUME_PORT": "9000", "LUME_BACKUP_KEEP_DAILY": "12"}


def test_variaveis_app_de_outro_programa_nao_mudam_o_lume(tmp_path):
    # APP_* no ambiente pode ser de outro app local: nem a porta nem a pasta de dados mudam.
    s = load_settings(
        _env(
            tmp_path,
            APP_PORT="9999",
            APP_NAME="Prancheta",
            APP_DATA_DIR=str(tmp_path / "outro-app"),
            APP_OPEN_BROWSER="talvez",
        )
    )
    assert s.port == 8765
    assert s.app_name == "Lume"
    assert s.data_dir == (tmp_path / "dados").resolve()
    assert s.open_browser is True


def test_endereco_do_navegador(tmp_path):
    assert load_settings(_env(tmp_path)).browser_host == "auto"
    for value in ("lume.localhost", "127.0.0.1", "LUME.LOCALHOST"):
        s = load_settings(_env(tmp_path, LUME_BROWSER_HOST=value))
        assert s.browser_host == value.lower()
    with pytest.raises(ConfigError, match="LUME_BROWSER_HOST"):
        load_settings(_env(tmp_path, LUME_BROWSER_HOST="prancheta.localhost"))


@pytest.mark.parametrize(
    "extra",
    [
        {"LUME_PORT": "80"},
        {"LUME_PORT": "abc"},
        {"LUME_NAME": "../fora"},
        {"LUME_NAME": "Finanças"},
        {"LUME_OPEN_BROWSER": "talvez"},
        {"LUME_LOG_LEVEL": "VERBOSE"},
        {"LUME_BACKUP_KEEP_DAILY": "0"},
    ],
)
def test_valores_invalidos(tmp_path, extra):
    with pytest.raises(ConfigError):
        load_settings(_env(tmp_path, **extra))


@pytest.mark.parametrize(
    "path",
    [
        "C:/Users/ana/OneDrive/Financas",
        "/Users/ana/Library/Mobile Documents/com~apple~CloudDocs/x",
        "/Users/ana/Library/CloudStorage/GoogleDrive-ana/x",
        "/Users/ana/Dropbox/x",
    ],
)
def test_detecta_pasta_sincronizada(path):
    assert is_cloud_synced(Path(path))


def test_recusa_banco_em_pasta_sincronizada(tmp_path):
    with pytest.raises(ConfigError):
        load_settings(_env(tmp_path, LUME_DATA_DIR=str(tmp_path / "OneDrive" / "dados")))


def test_env_example_do_projeto_e_valido():
    text = (PROJECT_ROOT / ".env.example").read_text(encoding="utf-8")
    assert "\nAPP_" not in text  # só os nomes novos
    values = read_env_file(PROJECT_ROOT / ".env.example")
    assert values["LUME_NAME"] == "Lume"
    assert values["LUME_BROWSER_HOST"] == "auto"
    s = load_settings({"LUME_IGNORE_DOTENV": "1", **values})
    assert s.port == 8765
    assert s.backup_extra_dir is None


def test_backup_extra_pode_ficar_na_nuvem(tmp_path):
    extra = tmp_path / "OneDrive" / "backups"
    s = load_settings(_env(tmp_path, LUME_BACKUP_EXTRA_DIR=str(extra)))
    assert s.backup_extra_dir == extra.resolve()
