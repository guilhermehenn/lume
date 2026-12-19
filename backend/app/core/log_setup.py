"""Logging no console e em arquivo rotativo (logs/app.log, até 5 x 1 MB)."""

from __future__ import annotations

import logging
from logging.handlers import RotatingFileHandler
from pathlib import Path

from app.core.terminal import ConsoleLogHandler, QuietServerFilter, terminal

_MARKER = "_lume_configured"
_FORMAT = "%(asctime)s %(levelname)-7s %(name)s: %(message)s"


def setup_logging(level: str, logs_dir: Path) -> None:
    root = logging.getLogger()
    if getattr(root, _MARKER, False):
        return
    root.setLevel(level)
    # O Alembic anuncia cada plugin e a conexão em INFO: ruído na janela de quem só abriu o app.
    if root.level > logging.DEBUG:
        logging.getLogger("alembic").setLevel(logging.WARNING)

    # Na janela, no padrão dos scripts (app/core/terminal.py); no arquivo, o formato completo.
    console = ConsoleLogHandler(terminal())
    if root.level > logging.DEBUG:
        console.addFilter(QuietServerFilter())
    root.addHandler(console)

    logs_dir.mkdir(parents=True, exist_ok=True)
    file_handler = RotatingFileHandler(
        logs_dir / "app.log", maxBytes=1_000_000, backupCount=5, encoding="utf-8"
    )
    file_handler.setFormatter(logging.Formatter(_FORMAT))
    root.addHandler(file_handler)

    setattr(root, _MARKER, True)
