"""Backups do banco SQLite.

Regras:
- a cópia usa a API de backup do próprio SQLite, que é segura com o app aberto;
- cada cópia é gravada primeiro como ``.partial``, verificada (integrity_check), mandada para o
  disco e só então renomeada: um backup com nome final é sempre um backup íntegro, mesmo que o
  app seja fechado (ou a energia caia) no meio. A cópia extra segue a mesma regra;
- retenção: os 3 mais recentes + o último de cada um dos N dias + o último de
  cada uma das M semanas (padrão 7 e 4);
- só arquivos com o padrão de nome deste módulo são apagados pela retenção.
"""

from __future__ import annotations

import logging
import re
import shutil
import sqlite3
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from app.core import files, paths, sqlite
from app.core.config import get_settings

log = logging.getLogger(__name__)

KEEP_LATEST = 3
_TS_FORMAT = "%Y-%m-%d_%H-%M-%S"
_NAME_RE = re.compile(
    r"^(?P<stem>[A-Za-z0-9_-]+?)_(?P<ts>\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})"
    r"_(?P<reason>[a-z][a-z0-9-]*)\.db$"
)
_REASON_RE = re.compile(r"^[a-z][a-z-]{0,30}$")


class BackupError(Exception):
    """Falha ao criar, verificar ou restaurar um backup."""


@dataclass(frozen=True)
class BackupInfo:
    path: Path
    created_at: datetime
    reason: str
    size_bytes: int

    def as_dict(self) -> dict[str, object]:
        return {
            "name": self.path.name,
            "created_at": self.created_at.isoformat(timespec="seconds"),
            "reason": self.reason,
            "size_bytes": self.size_bytes,
        }


def check_integrity(db_path: Path, *, quick: bool = False) -> str:
    """Roda PRAGMA integrity_check (ou quick_check) em modo somente leitura. "ok" = íntegro."""
    pragma = "quick_check" if quick else "integrity_check"
    uri = f"{db_path.resolve().as_uri()}?mode=ro"
    try:
        conn = sqlite.connect(uri, uri=True, timeout=10)
        try:
            rows = conn.execute(f"PRAGMA {pragma}").fetchall()
        finally:
            conn.close()
    except sqlite3.DatabaseError as exc:
        # O nome do erro do SQLite (SQLITE_IOERR_TRUNCATE…) diz mais que "disk I/O error".
        name = getattr(exc, "sqlite_errorname", "")
        return f"erro: {exc} ({name})" if name else f"erro: {exc}"
    result = "; ".join(str(row[0]) for row in rows[:5])
    return result or "erro: sem resposta"


def parse_backup_name(path: Path) -> BackupInfo | None:
    match = _NAME_RE.match(path.name)
    if not match:
        return None
    try:
        created = datetime.strptime(match["ts"], _TS_FORMAT)
        size = path.stat().st_size
    except (ValueError, OSError):
        return None
    reason = re.sub(r"-\d+$", "", match["reason"])
    return BackupInfo(path=path, created_at=created, reason=reason, size_bytes=size)


def _sequence(path: Path) -> int:
    """Ordem da cópia dentro do mesmo segundo: o ``-N`` do fim do nome (sem ele, 1)."""
    match = _NAME_RE.match(path.name)
    suffix = re.search(r"-(\d+)$", match["reason"]) if match else None
    return int(suffix[1]) if suffix else 1


def _newest_first(b: BackupInfo) -> tuple[datetime, int, str]:
    """Chave de ordem: hora e, no mesmo segundo, a sequência do nome.

    O nome sozinho não serve: ``_before-restore.db`` vem depois de ``_before-restore-2.db`` na
    ordem alfabética (``.`` > ``-``), e ``-10`` antes de ``-2``. Com várias trocas no mesmo
    segundo, a retenção apagava as cópias mais novas e "Última cópia" mostrava a primeira.
    """
    return (b.created_at, _sequence(b.path), b.path.name)


def list_backups(folder: Path | None = None) -> list[BackupInfo]:
    """Backups do mais novo para o mais antigo."""
    folder = folder or paths.backups_dir()
    if not folder.is_dir():
        return []
    found = (parse_backup_name(p) for p in folder.iterdir() if p.is_file())
    backups = [b for b in found if b is not None]
    return sorted(backups, key=_newest_first, reverse=True)


def _unique_target(folder: Path, stem: str, stamp: str, reason: str) -> Path:
    """Nome livre para a cópia. No mesmo segundo, a sequência continua a maior que já existe,
    de qualquer motivo: assim a mais nova é sempre a de número maior, mesmo depois de a
    retenção apagar alguma do meio."""
    same_second = [
        _sequence(p) for p in folder.glob(f"{stem}_{stamp}_*.db") if _NAME_RE.match(p.name)
    ]
    if not same_second:
        return folder / f"{stem}_{stamp}_{reason}.db"
    counter = max(same_second) + 1
    target = folder / f"{stem}_{stamp}_{reason}-{counter}.db"
    while target.exists():  # pragma: no cover - só com outro processo gravando no mesmo segundo
        counter += 1
        target = folder / f"{stem}_{stamp}_{reason}-{counter}.db"
    return target


def _remove_sidecars(db_path: Path) -> None:
    for suffix in ("-wal", "-shm", "-journal"):
        sidecar = Path(f"{db_path}{suffix}")
        if sidecar.exists():
            sidecar.unlink()


def snapshot(db_path: Path, target: Path) -> None:
    """Copia o banco para ``target`` pela API de backup do SQLite (segura com o app aberto).

    A cópia é gravada como ``.partial``, verificada (integrity_check) e só então ganha o nome
    final: um arquivo com o nome final é sempre uma cópia íntegra, num arquivo só (sem -wal).
    """
    partial = target.with_name(target.name + ".partial")
    try:
        source = sqlite.connect(db_path, timeout=10)
        try:
            dest = sqlite3.connect(partial)
            try:
                source.backup(dest)
                dest.execute("PRAGMA journal_mode=DELETE")
                dest.commit()
            finally:
                dest.close()
        finally:
            source.close()
        _remove_sidecars(partial)

        status = check_integrity(partial)
        if status != "ok":
            raise BackupError(f"O backup gerado não passou na verificação: {status}")
        files.replace_durably(partial, target)
    except (sqlite3.Error, OSError) as exc:
        raise BackupError(f"Não foi possível criar o backup: {exc}") from exc
    finally:
        if partial.exists():
            partial.unlink()
        _remove_sidecars(partial)


def create_backup(
    reason: str = "manual",
    *,
    db_path: Path | None = None,
    backups_dir: Path | None = None,
    extra_dir: Path | None = None,
    now: datetime | None = None,
    apply_policy: bool = True,
) -> BackupInfo | None:
    """Cria um backup verificado. Retorna None se ainda não existe banco."""
    if not _REASON_RE.match(reason):
        raise BackupError(f"Motivo de backup inválido: {reason!r}.")
    settings = get_settings()
    db_path = db_path or paths.db_file()
    backups_dir = backups_dir or paths.backups_dir()
    if extra_dir is None:
        extra_dir = settings.backup_extra_dir

    if not db_path.exists() or db_path.stat().st_size == 0:
        return None

    backups_dir.mkdir(parents=True, exist_ok=True)
    stamp = (now or datetime.now()).strftime(_TS_FORMAT)
    target = _unique_target(backups_dir, db_path.stem, stamp, reason)
    snapshot(db_path, target)

    paths.secure_file(target)
    info = parse_backup_name(target)
    if info is None:  # pragma: no cover - nome gerado aqui sempre bate com o padrão
        raise BackupError("Nome de backup inesperado.")
    log.info("Backup criado: %s", target.name)

    if extra_dir is not None:
        _copy_to_extra(target, extra_dir)

    if apply_policy:
        apply_retention(backups_dir)
        if extra_dir is not None and extra_dir.is_dir():
            apply_retention(extra_dir)
    return info


def _copy_to_extra(backup: Path, extra_dir: Path) -> None:
    """Cópia extra fora da máquina (OneDrive, iCloud, pendrive). Falha aqui só gera aviso.

    Também por ``.partial``: um pendrive arrancado ou o app fechado no meio da cópia não deixa
    um backup truncado com cara de backup bom.
    """
    try:
        extra_dir.mkdir(parents=True, exist_ok=True)
        files.copy_atomic(backup, extra_dir / backup.name)
        log.info("Cópia extra gravada em %s", extra_dir)
    except OSError as exc:
        log.warning("Não foi possível copiar o backup para %s: %s", extra_dir, exc)


def select_to_keep(
    backups: list[BackupInfo], keep_daily: int, keep_weekly: int, keep_latest: int = KEEP_LATEST
) -> set[Path]:
    ordered = sorted(backups, key=_newest_first, reverse=True)
    keep = {b.path for b in ordered[:keep_latest]}

    days: list[object] = []
    weeks: list[object] = []
    for b in ordered:
        day = b.created_at.date()
        if day not in days:
            days.append(day)
            if len(days) <= keep_daily:
                keep.add(b.path)
        week = b.created_at.isocalendar()[:2]
        if week not in weeks:
            weeks.append(week)
            if len(weeks) <= keep_weekly:
                keep.add(b.path)
    return keep


def apply_retention(folder: Path | None = None) -> list[Path]:
    """Apaga backups antigos fora da política. Retorna os arquivos removidos."""
    settings = get_settings()
    folder = folder or paths.backups_dir()
    backups = list_backups(folder)
    keep = select_to_keep(backups, settings.backup_keep_daily, settings.backup_keep_weekly)
    removed: list[Path] = []
    for b in backups:
        if b.path not in keep:
            try:
                b.path.unlink()
                removed.append(b.path)
            except OSError as exc:
                log.warning("Não foi possível apagar o backup antigo %s: %s", b.path.name, exc)
    # Sobras de uma cópia interrompida (app fechado no meio). As recentes podem ser de outro
    # processo copiando agora (o script de backup com o app aberto): ficam para a próxima.
    files.remove_stale(folder, ["*.partial"])
    return removed


def has_backup_on(day: datetime, folder: Path | None = None) -> bool:
    return any(b.created_at.date() == day.date() for b in list_backups(folder))


def ensure_daily_backup(now: datetime | None = None) -> BackupInfo | None:
    """Faz o backup automático do dia, se ainda não houver um."""
    now = now or datetime.now()
    if has_backup_on(now):
        return None
    return create_backup("auto", now=now)


def resolve_backup(name_or_path: str, folder: Path | None = None) -> Path:
    """Aceita um nome de arquivo da pasta de backups ou um caminho completo."""
    candidate = Path(name_or_path).expanduser()
    if not candidate.is_absolute():
        candidate = (folder or paths.backups_dir()) / candidate.name
    if not candidate.is_file():
        raise BackupError(f"Backup não encontrado: {candidate}")
    return candidate


def _keep_damaged(db_path: Path, folder: Path) -> Path:
    """Guarda o arquivo danificado como está e o tira do lugar, para restaurar num arquivo novo.

    A extensão `.danificado` deixa a cópia fora da lista de backups: `restore --latest` nunca a
    escolhe, e a retenção não a apaga.
    """
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime(_TS_FORMAT)
    target = folder / f"{db_path.stem}_{stamp}_pre-restore.danificado"
    counter = 1
    while target.exists():
        counter += 1
        target = folder / f"{db_path.stem}_{stamp}_pre-restore-{counter}.danificado"
    try:
        shutil.copy2(db_path, target)
        paths.secure_file(target)
        db_path.unlink()
        _remove_sidecars(db_path)
    except OSError as exc:
        raise BackupError(f"Não foi possível guardar o arquivo danificado: {exc}") from exc
    log.info("Arquivo danificado guardado em %s antes de restaurar", target.name)
    return target


def restore_backup(
    backup_path: Path,
    *,
    db_path: Path | None = None,
    backups_dir: Path | None = None,
    extra_dir: Path | None = None,
) -> BackupInfo | Path | None:
    """Restaura um backup sobre o banco atual. O app precisa estar fechado.

    Antes, salva o estado atual como backup "pre-restore" e o retorna. Se o banco atual está
    danificado, retorna o caminho da cópia dele como estava (`.danificado`).
    """
    db_path = db_path or paths.db_file()
    status = check_integrity(backup_path)
    if status != "ok":
        raise BackupError(f"O arquivo escolhido não é um backup íntegro: {status}")

    safety: BackupInfo | Path | None
    try:
        safety = create_backup(
            "pre-restore",
            db_path=db_path,
            backups_dir=backups_dir,
            extra_dir=extra_dir,
            apply_policy=False,
        )
    except BackupError:
        # O banco atual não abre: a cópia pelo SQLite falha sempre, e o restore pelo terminal (o
        # caminho que a lista de cofres indica para um cofre danificado) não restaurava nada.
        if check_integrity(db_path) == "ok":
            raise
        safety = _keep_damaged(db_path, backups_dir or paths.backups_dir())

    try:
        db_path.parent.mkdir(parents=True, exist_ok=True)
        source = sqlite.connect(f"{backup_path.resolve().as_uri()}?mode=ro", uri=True)
        try:
            dest = sqlite.connect(db_path, timeout=10)
            try:
                source.backup(dest)
                dest.execute("PRAGMA journal_mode=WAL")
                dest.commit()
            finally:
                dest.close()
        finally:
            source.close()
    except sqlite3.Error as exc:
        raise BackupError(f"Falha ao restaurar: {exc}") from exc

    status = check_integrity(db_path)
    if status != "ok":
        raise BackupError(f"O banco restaurado não passou na verificação: {status}")
    paths.secure_file(db_path)
    log.info("Backup restaurado: %s", backup_path.name)
    return safety
