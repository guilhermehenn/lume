"""Um processo por vez na pasta de dados.

O app aberto (e também o setup, o restore e a troca de senha pelo terminal) segura uma trava do
sistema operacional em ``instancia.lock``, dentro da pasta de dados. O app anota a porta em que
está em ``instancia.json``. Quem chega depois vê a trava e não mexe nos dados ao mesmo tempo:
um segundo clique no iniciar abre o navegador no app que já está rodando, em qualquer porta.

A trava é do sistema (``flock`` no macOS, ``LockFileEx`` via ``msvcrt`` no Windows): ela some
sozinha quando o processo termina, mesmo se ele cair. Não sobra trava velha para apagar à mão.
"""

from __future__ import annotations

import contextlib
import json
import os
from pathlib import Path
from typing import BinaryIO

LOCK_NAME = "instancia.lock"
INFO_NAME = "instancia.json"


def _try_lock(handle: BinaryIO) -> bool:
    try:
        if os.name == "nt":
            import msvcrt

            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return False
    return True


def _unlock(handle: BinaryIO) -> None:
    try:
        if os.name == "nt":
            import msvcrt

            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
    except OSError:
        pass  # fechar o arquivo também solta a trava


class InstanceLock:
    """Trava exclusiva da pasta de dados. Use ``acquire()`` e, no fim, ``release()``."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.lock_path = folder / LOCK_NAME
        self.info_path = folder / INFO_NAME
        self._handle: BinaryIO | None = None

    @property
    def held(self) -> bool:
        return self._handle is not None

    def acquire(self) -> bool:
        """True se conseguiu a trava; False se outro processo está com ela."""
        if self._handle is not None:
            return True
        self.folder.mkdir(parents=True, exist_ok=True)
        handle = open(self.lock_path, "a+b")  # noqa: SIM115 - fica aberto enquanto a trava existir
        if not _try_lock(handle):
            handle.close()
            return False
        self._handle = handle
        return True

    def publish(self, port: int) -> None:
        """Anota a porta do app, para quem abrir depois achar a instância que já está rodando."""
        if self._handle is None:
            raise RuntimeError("publish() sem a trava")
        tmp = self.info_path.with_name(self.info_path.name + ".tmp")
        tmp.write_text(json.dumps({"port": port, "pid": os.getpid()}), encoding="utf-8")
        os.replace(tmp, self.info_path)

    def release(self) -> None:
        if self._handle is None:
            return
        with contextlib.suppress(OSError):
            self.info_path.unlink(missing_ok=True)
        _unlock(self._handle)
        self._handle.close()
        self._handle = None

    def __enter__(self) -> InstanceLock:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.release()


def is_in_use(folder: Path) -> bool:
    """True se outro processo (o app, o setup, um restore) está usando esta pasta de dados."""
    probe = InstanceLock(folder)
    if not probe.lock_path.exists():
        return False
    handle = open(probe.lock_path, "a+b")  # noqa: SIM115
    try:
        if _try_lock(handle):
            _unlock(handle)
            return False
        return True
    finally:
        handle.close()


def published_port(folder: Path) -> int | None:
    """A porta anotada pelo app aberto, se houver (pode ser de uma instância que já caiu)."""
    try:
        data = json.loads((folder / INFO_NAME).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    port = data.get("port") if isinstance(data, dict) else None
    return port if isinstance(port, int) and 0 < port < 65536 else None
