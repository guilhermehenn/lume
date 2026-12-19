"""Pacote de backup para guardar fora do computador (pendrive, HD externo, pasta da nuvem).

Um .zip com uma cópia verificada de cada cofre e do banco interno, um manifesto (versão, data,
tamanho e SHA-256 de cada arquivo) e um LEIA-ME com o jeito de restaurar. O .zip é gravado como
``.partial``, conferido por inteiro (zip, SHA-256 e integridade de cada banco) e só então ganha o
nome final: um pacote com o nome final é sempre um pacote completo e verificado.

As cópias usam a API de backup do SQLite (``backup.snapshot``), segura com o app aberto.

O trabalho temporário (as cópias dos bancos antes de entrar no .zip) fica na pasta de dados
(``paths.temp_dir``), não no temporário do sistema: se o app ou o terminal forem fechados no meio,
nenhuma cópia dos dados fica solta fora dela. As sobras de um pacote interrompido (a pasta
temporária e o ``.zip.partial``) são apagadas na vez seguinte.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import tempfile
import zipfile
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from app import __version__
from app.core import files, paths
from app.services import backup

FORMAT = 1
PREFIX = "Lume-backup"
MANIFEST = "manifesto.json"
README = "LEIA-ME.txt"
_TS_FORMAT = "%Y-%m-%d_%H-%M-%S"


class PackageError(Exception):
    """O pacote não pôde ser criado ou não passou na verificação. A mensagem vai para a pessoa."""


@dataclass(frozen=True)
class PackageItem:
    kind: str  # "cofre" ou "interno"
    path: str  # caminho dentro do pacote: "cofres/<id>.db" ou "lume.db"
    vault_id: str | None
    name: str
    owner: str
    size_bytes: int
    sha256: str

    @property
    def label(self) -> str:
        if self.kind == "interno":
            return "Banco interno"
        owner = f" ({self.owner})" if self.owner else ""
        return f'Cofre "{self.name}"{owner}'


@dataclass(frozen=True)
class PackageResult:
    path: Path
    size_bytes: int
    items: list[PackageItem]
    failures: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class _Source:
    kind: str
    db_path: Path
    vault_id: str | None
    name: str
    owner: str

    @property
    def arcname(self) -> str:
        return "lume.db" if self.kind == "interno" else f"cofres/{self.vault_id}.db"


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _size(num: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if num < 1024 or unit == "GB":
            return f"{num:.0f} {unit}" if unit == "B" else f"{num:.1f} {unit}"
        num /= 1024
    return f"{num:.1f} GB"  # pragma: no cover


def _sources() -> list[_Source]:
    from app.vaults import registry

    found: list[_Source] = []
    db = paths.db_file()
    if db.is_file() and db.stat().st_size > 0:
        found.append(_Source("interno", db, None, "Banco interno", ""))
    for vault_path in registry.vault_files():
        summary = registry.summary(vault_path)
        found.append(
            _Source("cofre", vault_path, vault_path.stem, summary.name, summary.owner_first_name)
        )
    return found


def _inside(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
    except ValueError:
        return False
    return True


def _unique(dest_dir: Path, stem: str) -> Path:
    target = dest_dir / f"{stem}.zip"
    counter = 2
    while target.exists() or target.with_name(target.name + ".partial").exists():
        target = dest_dir / f"{stem}-{counter}.zip"
        counter += 1
    return target


def readme(items: list[PackageItem], created_at: datetime) -> str:
    vaults = [i for i in items if i.kind == "cofre"]
    lines = [
        "Pacote de backup do Lume",
        "========================",
        "",
        f"Criado em {created_at:%d/%m/%Y às %H:%M}, pelo Lume {__version__}.",
        "",
        "O que tem aqui",
        f"  cofres/<id>.db   uma cópia verificada de cada cofre ({len(vaults)})",
    ]
    if any(i.kind == "interno" for i in items):
        lines.append(
            "  lume.db          o banco interno do Lume (dados de antes dos cofres, da v0.2)"
        )
    lines += [
        "  manifesto.json   a lista dos arquivos, com o tamanho e o SHA-256 de cada um",
        "",
    ]
    if vaults:
        lines.append("Cofres neste pacote")
        width = max(len(i.label) for i in vaults)
        lines += [f"  {i.label.ljust(width)}   {i.path}" for i in vaults]
        lines.append("")
    lines += [
        "ATENÇÃO: estes arquivos não são criptografados. Quem tiver o pacote consegue ler os dados",
        "dos cofres com um programa de SQLite. Guarde-o num lugar só seu: um pendrive guardado, um",
        "disco criptografado ou uma pasta de nuvem com verificação em duas etapas.",
        "",
        "Como restaurar",
        "",
        "  Num computador onde o cofre ainda não existe (um computador novo, por exemplo):",
        "    1. Instale e configure o Lume (configurar-windows.bat, configurar-macos.command ou",
        "       configurar-linux.sh) e feche o app.",
        '    2. Copie os arquivos da pasta "cofres" deste pacote para a pasta "cofres" da pasta de',
        "       dados do Lume (ou da pasta de LUME_DATA_DIR, se você a mudou no .env):",
        "         Windows: %LOCALAPPDATA%\\Lume\\cofres",
        "         macOS:   ~/Library/Application Support/Lume/cofres",
        "         Linux:   ~/.local/share/Lume/cofres",
        "    3. Abra o Lume e entre no cofre com o e-mail e a senha de sempre.",
        "",
        "  Num computador onde o cofre já existe (para voltar a este ponto):",
        "    Feche o Lume e, no terminal, na pasta backend do projeto:",
        '      uv run python -m app.cli restore "<pasta do pacote>/cofres/<id>.db" --cofre <id>',
        '    O estado atual do cofre é guardado antes, como backup "pre-restore".',
        "",
        "Para conferir o pacote: o SHA-256 de cada arquivo está no manifesto.json.",
        "",
    ]
    return "\n".join(lines)


def _work_dir(prefix: str) -> tempfile.TemporaryDirectory[str]:
    """Pasta temporária dentro da pasta de dados (veja o começo deste arquivo)."""
    folder = paths.temp_dir()
    folder.mkdir(parents=True, exist_ok=True)
    if os.name == "posix":
        folder.chmod(0o700)
    return tempfile.TemporaryDirectory(prefix=prefix, dir=folder)


def remove_leftovers() -> list[Path]:
    """Apaga pastas temporárias de pacotes interrompidos (as recentes podem estar em uso)."""
    return files.remove_stale(paths.temp_dir(), ["pacote-*", "confere-*"])


def build_package(dest_dir: Path, now: datetime | None = None) -> PackageResult:
    """Cria o pacote em ``dest_dir`` e devolve onde ficou. Um cofre ilegível fica de fora
    (em ``failures``); se nada puder ser copiado, é erro."""
    now = now or datetime.now()
    dest_dir = dest_dir.expanduser()
    if _inside(dest_dir, paths.data_dir()):
        raise PackageError(
            "Escolha uma pasta fora da pasta de dados do Lume: o pacote é para guardar em outro "
            "lugar (pendrive, HD externo, pasta da nuvem)."
        )
    try:
        dest_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise PackageError(f"Não foi possível usar a pasta {dest_dir}: {exc}") from exc

    sources = _sources()
    if not sources:
        raise PackageError("Ainda não há dados para copiar: crie um cofre no Lume antes.")
    needed = sum(s.db_path.stat().st_size for s in sources)
    free = shutil.disk_usage(dest_dir).free
    if free < needed * 1.2:
        raise PackageError(
            f"Pouco espaço em {dest_dir}: o pacote pode precisar de até {_size(needed)}, e há "
            f"{_size(free)} livres."
        )

    # Sobras de um pacote interrompido (o app ou o terminal fechados no meio).
    files.remove_stale(dest_dir, [f"{PREFIX}_*.zip.partial"])
    remove_leftovers()

    stem = f"{PREFIX}_{now.strftime(_TS_FORMAT)}"
    zip_path = _unique(dest_dir, stem)
    root = zip_path.stem
    partial = zip_path.with_name(zip_path.name + ".partial")
    items: list[PackageItem] = []
    failures: list[str] = []
    with _work_dir("pacote-") as tmp:
        work = Path(tmp)
        for source in sources:
            target = work / source.arcname
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                backup.snapshot(source.db_path, target)
            except backup.BackupError as exc:
                ident = f" ({source.vault_id[:8]})" if source.vault_id else ""
                failures.append(f'"{source.name}"{ident}: {exc}')
                continue
            items.append(
                PackageItem(
                    source.kind,
                    source.arcname,
                    source.vault_id,
                    source.name,
                    source.owner,
                    target.stat().st_size,
                    _sha256(target),
                )
            )
        if not items:
            raise PackageError("Nenhum banco pôde ser copiado: " + "; ".join(failures))

        manifest = {
            "formato": FORMAT,
            "app": "Lume",
            "versao": __version__,
            "criado_em": now.isoformat(timespec="seconds"),
            "arquivos": [
                {
                    "caminho": i.path,
                    "tipo": i.kind,
                    "id": i.vault_id,
                    "nome": i.name,
                    "dono": i.owner,
                    "bytes": i.size_bytes,
                    "sha256": i.sha256,
                }
                for i in items
            ],
        }
        try:
            with zipfile.ZipFile(partial, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                archive.writestr(f"{root}/{README}", readme(items, now))
                archive.writestr(
                    f"{root}/{MANIFEST}", json.dumps(manifest, ensure_ascii=False, indent=2)
                )
                for item in items:
                    archive.write(work / item.path, f"{root}/{item.path}")
            verify_package(partial)
            files.replace_durably(partial, zip_path)
        except (OSError, zipfile.BadZipFile) as exc:
            raise PackageError(f"Não foi possível gravar o pacote em {dest_dir}: {exc}") from exc
        finally:
            if partial.exists():
                partial.unlink()
    paths.secure_file(zip_path)
    return PackageResult(zip_path, zip_path.stat().st_size, items, failures)


def verify_package(path: Path) -> int:
    """Confere o pacote inteiro: o zip, o SHA-256 e a integridade de cada banco. Devolve
    quantos bancos conferiu; levanta PackageError no primeiro problema."""
    try:
        with zipfile.ZipFile(path) as archive:
            broken = archive.testzip()
            if broken is not None:
                raise PackageError(f"O pacote tem um arquivo corrompido: {broken}")
            names = [n for n in archive.namelist() if n.endswith(f"/{MANIFEST}")]
            if len(names) != 1:
                raise PackageError("O pacote não tem o manifesto.json.")
            root = names[0].rsplit("/", 1)[0]
            manifest = json.loads(archive.read(names[0]).decode("utf-8"))
            entries = manifest.get("arquivos") or []
            with _work_dir("confere-") as tmp:
                for entry in entries:
                    target = Path(tmp) / "banco.db"
                    digest = hashlib.sha256()
                    with (
                        archive.open(f"{root}/{entry['caminho']}") as src,
                        target.open("wb") as dst,
                    ):
                        for chunk in iter(lambda: src.read(1024 * 1024), b""):
                            digest.update(chunk)
                            dst.write(chunk)
                    if digest.hexdigest() != entry["sha256"]:
                        raise PackageError(f"{entry['caminho']} não confere com o manifesto.")
                    status = backup.check_integrity(target)
                    if status != "ok":
                        raise PackageError(
                            f"{entry['caminho']} não passou na verificação: {status}"
                        )
                    target.unlink()
    except (KeyError, ValueError, zipfile.BadZipFile) as exc:
        raise PackageError(f"O pacote não pôde ser conferido: {exc}") from exc
    return len(entries)
