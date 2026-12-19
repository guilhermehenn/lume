"""Configuração do app.

Ordem de prioridade (a última vence):
1. valores padrão deste arquivo;
2. arquivo .env na raiz do projeto;
3. variáveis de ambiente do sistema com os mesmos nomes.

Os nomes começam com ``LUME_`` (``LUME_PORT``, ``LUME_DATA_DIR``…). Até a versão 1.3 eram
``APP_``: no .env do projeto, que é só do Lume, os nomes antigos continuam valendo. No ambiente do
sistema, não: ``APP_PORT`` ou ``APP_DATA_DIR`` são nomes genéricos, que outro programa (outro app
local, um script) pode ter definido para si, e o Lume não pode abrir a porta nem a pasta de dados
de outro programa por causa disso.

Só as chaves listadas em ``KNOWN_KEYS`` são lidas. O servidor escuta só no computador
(127.0.0.1, e ::1 quando o navegador usa o nome lume.localhost): nunca fica exposto na rede.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from platformdirs import user_data_dir

from app.core.files import write_text_atomic

APP_DIR = Path(__file__).resolve().parents[1]
BACKEND_DIR = APP_DIR.parent
PROJECT_ROOT = BACKEND_DIR.parent

HOST = "127.0.0.1"
SERVICE_ID = "lume"

#: O nome do Lume no navegador. Os navegadores levam qualquer ``*.localhost`` para o próprio
#: computador (RFC 6761), e um nome só do Lume dá a ele uma origem própria: favicon, dados do
#: navegador, cookie, senhas salvas e service workers não se misturam com os de outro app local que
#: use 127.0.0.1, em qualquer porta. Veja app/core/address.py.
BROWSER_HOSTNAME = "lume.localhost"
BROWSER_HOSTS = ("auto", BROWSER_HOSTNAME, HOST, "localhost")

KNOWN_KEYS = (
    "LUME_NAME",
    "LUME_DISPLAY_NAME",
    "LUME_PORT",
    "LUME_BROWSER_HOST",
    "LUME_DATA_DIR",
    "LUME_BACKUP_EXTRA_DIR",
    "LUME_BACKUP_KEEP_DAILY",
    "LUME_BACKUP_KEEP_WEEKLY",
    "LUME_OPEN_BROWSER",
    "LUME_LOG_LEVEL",
)
#: Nomes de antes da 1.4.0, aceitos só no .env do projeto (veja o começo do arquivo).
LEGACY_KEYS = {key.replace("LUME_", "APP_", 1): key for key in KNOWN_KEYS}
#: Para os testes e o CI: não lê o .env do projeto.
IGNORE_DOTENV = "LUME_IGNORE_DOTENV"

DEFAULTS = {
    "LUME_NAME": "Lume",
    "LUME_DISPLAY_NAME": "Lume",
    "LUME_PORT": "8765",
    "LUME_BROWSER_HOST": "auto",
    "LUME_DATA_DIR": "",
    "LUME_BACKUP_EXTRA_DIR": "",
    "LUME_BACKUP_KEEP_DAILY": "7",
    "LUME_BACKUP_KEEP_WEEKLY": "4",
    "LUME_OPEN_BROWSER": "true",
    "LUME_LOG_LEVEL": "INFO",
}

# Trechos de caminho típicos de pastas sincronizadas com a nuvem.
# O banco em uso nunca pode ficar nelas: a sincronização pode corromper o SQLite.
CLOUD_SYNC_MARKERS = (
    "onedrive",
    "icloud",
    "mobile documents",
    "clouddocs",
    "cloudstorage",
    "dropbox",
    "google drive",
    "googledrive",
    "box sync",
)

_APP_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$")
_LOG_LEVELS = {"DEBUG", "INFO", "WARNING", "ERROR"}


class ConfigError(Exception):
    """Configuração inválida. A mensagem é mostrada ao usuário."""


@dataclass(frozen=True)
class Settings:
    app_name: str
    display_name: str
    port: int
    data_dir: Path
    backup_extra_dir: Path | None
    backup_keep_daily: int
    backup_keep_weekly: int
    open_browser: bool
    log_level: str
    project_root: Path
    browser_host: str = "auto"


def read_env_file(path: Path) -> dict[str, str]:
    """Lê um arquivo .env simples (CHAVE=valor). Ignora comentários e linhas vazias.

    Devolve as chaves com o nome atual (``LUME_``). Um nome antigo (``APP_``) vale só se o novo
    não estiver no arquivo.
    """
    current: dict[str, str] = {}
    legacy: dict[str, str] = {}
    if not path.is_file():
        return current
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if key in KNOWN_KEYS:
            current[key] = value
        elif key in LEGACY_KEYS:
            legacy[LEGACY_KEYS[key]] = value
    return {**legacy, **current}


def is_cloud_synced(path: Path) -> bool:
    text = str(path).replace("\\", "/").lower()
    return any(marker in text for marker in CLOUD_SYNC_MARKERS)


def _expand_path(value: str) -> Path:
    return Path(os.path.expandvars(os.path.expanduser(value))).resolve()


def _to_int(raw: str, key: str, minimum: int, maximum: int) -> int:
    try:
        number = int(raw)
    except ValueError as exc:
        raise ConfigError(f"{key} precisa ser um número inteiro (recebido: {raw!r}).") from exc
    if not minimum <= number <= maximum:
        raise ConfigError(f"{key} precisa estar entre {minimum} e {maximum} (recebido: {number}).")
    return number


def _to_bool(raw: str, key: str) -> bool:
    lowered = raw.strip().lower()
    if lowered in ("1", "true", "sim", "yes", "on"):
        return True
    if lowered in ("0", "false", "nao", "não", "no", "off"):
        return False
    raise ConfigError(f"{key} precisa ser true ou false (recebido: {raw!r}).")


def load_settings(environ: dict[str, str] | None = None) -> Settings:
    env = dict(os.environ if environ is None else environ)
    values = dict(DEFAULTS)
    if env.get(IGNORE_DOTENV) != "1":
        values.update(read_env_file(PROJECT_ROOT / ".env"))
    # Do ambiente, só os nomes do Lume (veja o começo do arquivo).
    values.update({k: v for k, v in env.items() if k in KNOWN_KEYS})

    app_name = values["LUME_NAME"].strip()
    if not _APP_NAME_RE.match(app_name):
        raise ConfigError(
            "LUME_NAME aceita até 60 caracteres: letras sem acento, números, espaço, ponto, "
            f"hífen ou sublinhado (recebido: {app_name!r})."
        )

    data_dir = (
        _expand_path(values["LUME_DATA_DIR"])
        if values["LUME_DATA_DIR"].strip()
        else Path(user_data_dir(app_name, appauthor=False, roaming=False))
    )
    if is_cloud_synced(data_dir):
        raise ConfigError(
            f"A pasta de dados ({data_dir}) parece estar sincronizada com a nuvem. "
            "O banco em uso não pode ficar em OneDrive, iCloud, Dropbox ou Google Drive. "
            "Use LUME_BACKUP_EXTRA_DIR para mandar só as cópias de backup para lá."
        )

    extra_raw = values["LUME_BACKUP_EXTRA_DIR"].strip()
    extra_dir = _expand_path(extra_raw) if extra_raw else None
    if extra_dir is not None and extra_dir == data_dir:
        raise ConfigError("LUME_BACKUP_EXTRA_DIR precisa ser diferente da pasta de dados.")

    log_level = values["LUME_LOG_LEVEL"].strip().upper()
    if log_level not in _LOG_LEVELS:
        raise ConfigError(f"LUME_LOG_LEVEL precisa ser um de {sorted(_LOG_LEVELS)}.")

    browser_host = values["LUME_BROWSER_HOST"].strip().lower() or "auto"
    if browser_host not in BROWSER_HOSTS:
        raise ConfigError(
            "LUME_BROWSER_HOST precisa ser auto, lume.localhost, 127.0.0.1 ou localhost "
            f"(recebido: {values['LUME_BROWSER_HOST']!r})."
        )

    return Settings(
        app_name=app_name,
        display_name=values["LUME_DISPLAY_NAME"].strip() or app_name,
        port=_to_int(values["LUME_PORT"], "LUME_PORT", 1024, 65000),
        data_dir=data_dir,
        backup_extra_dir=extra_dir,
        backup_keep_daily=_to_int(
            values["LUME_BACKUP_KEEP_DAILY"], "LUME_BACKUP_KEEP_DAILY", 1, 365
        ),
        backup_keep_weekly=_to_int(
            values["LUME_BACKUP_KEEP_WEEKLY"], "LUME_BACKUP_KEEP_WEEKLY", 0, 104
        ),
        open_browser=_to_bool(values["LUME_OPEN_BROWSER"], "LUME_OPEN_BROWSER"),
        log_level=log_level,
        project_root=PROJECT_ROOT,
        browser_host=browser_host,
    )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return load_settings()


def reset_settings() -> None:
    """Descarta a configuração em cache (usado nos testes)."""
    get_settings.cache_clear()


def ensure_env_file() -> bool:
    """Cria o .env a partir do .env.example se ainda não existir. Retorna True se criou.

    De uma vez (temporário + troca de nome): fechar a janela no meio não deixa um .env pela
    metade, que depois seria lido como se estivesse certo.
    """
    target = PROJECT_ROOT / ".env"
    example = PROJECT_ROOT / ".env.example"
    if target.exists() or not example.is_file():
        return False
    write_text_atomic(target, example.read_text(encoding="utf-8"), mode=0o600)
    return True
