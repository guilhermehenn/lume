"""Gravação de arquivos que aguenta o app fechado de repente.

A regra é sempre a mesma: grava num arquivo temporário ao lado do final, manda para o disco e
só então troca o nome (``os.replace``, que é atômico). Quem lê vê o arquivo antigo inteiro ou o
novo inteiro, nunca um pela metade. Se o processo morrer no meio, sobra só o temporário, que
``remove_stale`` apaga depois.

Sem dependências do resto do app (o config.py também usa).
"""

from __future__ import annotations

import contextlib
import os
import shutil
import time
from collections.abc import Iterable
from pathlib import Path

#: Sobras mais velhas que isso são de um processo que morreu (nenhuma gravação demora tanto).
#: Mais novas podem ser de outro processo trabalhando agora (o script de backup com o app
#: aberto, por exemplo), então ficam.
STALE_SECONDS = 3600


def fsync_file(path: Path) -> None:
    """Grava no disco o conteúdo do arquivo (``rb+``: no Windows o fsync exige escrita)."""
    with path.open("rb+") as handle:
        os.fsync(handle.fileno())


def fsync_dir(folder: Path) -> None:
    """Grava no disco a própria pasta (a entrada de um arquivo recém-renomeado nela).

    Depois de ``os.replace``, o arquivo novo só sobrevive a uma queda de energia se a pasta
    também for gravada. No Windows não há como abrir uma pasta para isso (o NTFS registra a
    troca no próprio diário), então lá não faz nada. Melhor esforço: uma falha aqui não desfaz
    o que já foi feito.
    """
    if os.name != "posix":
        return
    try:
        fd = os.open(folder, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def replace_durably(source: Path, target: Path) -> None:
    """Troca ``target`` por ``source`` (já completo): disco, troca de nome, disco da pasta."""
    fsync_file(source)
    os.replace(source, target)
    fsync_dir(target.parent)


def temp_sibling(target: Path) -> Path:
    """Temporário ao lado de ``target`` (mesma pasta, mesmo disco: a troca de nome é atômica).

    ``.env`` -> ``.env.<pid>.tmp``; ``cache.json`` -> ``.cache.json.<pid>.tmp`` (oculto).
    """
    hidden = "" if target.name.startswith(".") else "."
    return target.with_name(f"{hidden}{target.name}.{os.getpid()}.tmp")


def write_text_atomic(target: Path, text: str, *, mode: int | None = None) -> None:
    """Grava ``text`` em ``target`` de uma vez: ou fica o arquivo antigo, ou o novo inteiro."""
    tmp = temp_sibling(target)
    try:
        with tmp.open("w", encoding="utf-8", newline="") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        if mode is not None and os.name == "posix":
            tmp.chmod(mode)
        os.replace(tmp, target)
    finally:
        with contextlib.suppress(OSError):
            tmp.unlink(missing_ok=True)
    fsync_dir(target.parent)


def copy_atomic(source: Path, target: Path) -> None:
    """Copia ``source`` para ``target`` por um ``.partial``: o nome final só aparece completo."""
    partial = target.with_name(target.name + ".partial")
    try:
        shutil.copy2(source, partial)
        replace_durably(partial, target)
    finally:
        with contextlib.suppress(OSError):
            partial.unlink(missing_ok=True)


def remove_stale(
    folder: Path,
    patterns: Iterable[str],
    max_age: float = STALE_SECONDS,
    *,
    now: float | None = None,
) -> list[Path]:
    """Apaga sobras (arquivos ou pastas) com esses padrões e mais velhas que ``max_age``.

    Melhor esforço: o que não der para apagar fica para a próxima vez. Devolve o que apagou.
    """
    if not folder.is_dir():
        return []
    limit = (now if now is not None else time.time()) - max_age
    removed: list[Path] = []
    for pattern in patterns:
        for candidate in folder.glob(pattern):
            try:
                if candidate.lstat().st_mtime > limit:
                    continue
                if candidate.is_dir() and not candidate.is_symlink():
                    shutil.rmtree(candidate)
                else:
                    candidate.unlink()
            except OSError:
                continue
            removed.append(candidate)
    return removed
