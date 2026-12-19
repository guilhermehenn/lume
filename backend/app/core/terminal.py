"""O que o app escreve na janela do terminal, no padrão dos scripts do Lume (docs/scripts.md).

O mesmo desenho de scripts/lib/ui.sh e scripts/lib/ui.ps1: cores por papel, três conjuntos de
símbolos (completo; seguro para o console clássico do Windows; ASCII), linhas com símbolo, caixas
e um indicador girando com o tempo. Sem terminal (saída num arquivo) ou com NO_COLOR, sem cores;
FORCE_COLOR liga as cores mesmo sem terminal.
"""

from __future__ import annotations

import logging
import os
import shutil
import sys
import textwrap
import threading
import time
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from typing import TextIO

# Papéis das cores (ANSI), os mesmos dos scripts.
_ROLES = {
    "brand": "33",
    "accent": "36",
    "ok": "32",
    "warn": "33",
    "error": "31",
    "dim": "2",
    "bold": "1",
}


@dataclass(frozen=True)
class Glyphs:
    ok: str
    warn: str
    error: str
    info: str
    arrow: str
    dot: str
    brand: str
    h: str
    v: str
    tl: str
    tr: str
    bl: str
    br: str
    frames: tuple[str, ...]
    ellipsis: str


RICH = Glyphs(
    "✓", "!", "✗", "›", "→", "•", "●", "─", "│", "╭", "╮", "╰", "╯", tuple("⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"), "…"
)
# Console clássico do Windows (conhost, fontes Consolas e Lucida): só caracteres WGL4.
SAFE = Glyphs(
    "√", "!", "×", "›", "→", "•", "●", "─", "│", "┌", "┐", "└", "┘", tuple("|/-\\"), "..."
)
ASCII = Glyphs(
    "ok", "!", "x", ">", "->", "*", "*", "-", "|", "+", "+", "+", "+", tuple("|/-\\"), "..."
)


def _enable_windows_ansi(stream: TextIO) -> bool:
    """Liga as sequências de cor no console do Windows 10+; sem isso, elas saem como texto."""
    if os.name != "nt":
        return True
    try:
        import ctypes
        import msvcrt

        handle = msvcrt.get_osfhandle(stream.fileno())
        kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
        mode = ctypes.c_uint32()
        if not kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
            return False
        return bool(kernel32.SetConsoleMode(handle, mode.value | 0x0004))
    except (OSError, ValueError, AttributeError):
        return False


def _can_encode(stream: TextIO, text: str) -> bool:
    encoding = getattr(stream, "encoding", None) or "ascii"
    try:
        text.encode(encoding)
    except (LookupError, UnicodeEncodeError):
        return False
    return True


class Terminal:
    """Escreve no padrão. Seguro para usar de mais de uma thread (o indicador e os registros)."""

    def __init__(self, stream: TextIO | None = None, env: Mapping[str, str] | None = None) -> None:
        self.stream = stream if stream is not None else sys.stdout
        env = os.environ if env is None else env
        try:
            self.tty = bool(self.stream.isatty())
        except (AttributeError, ValueError):
            self.tty = False
        # Sequências de controle (cor, apagar a linha do indicador): no Windows, depois de ligadas.
        self.vt = self.tty and _enable_windows_ansi(self.stream)
        color = self.vt and not env.get("NO_COLOR") and env.get("TERM") != "dumb"
        if env.get("FORCE_COLOR"):
            color = True
        self.color = bool(color)
        self.glyphs = self._pick_glyphs(env)
        columns = shutil.get_terminal_size((80, 24)).columns if self.tty else 80
        self.width = max(48, min(78, columns - 2))
        self._lock = threading.RLock()
        self._spinner_line = ""

    def _pick_glyphs(self, env: Mapping[str, str]) -> Glyphs:
        if env.get("UI_ASCII") == "1" or not _can_encode(self.stream, "✓╭⠋●→"):
            return ASCII
        if os.name == "nt" and not (env.get("WT_SESSION") or env.get("TERM_PROGRAM") == "vscode"):
            return SAFE
        return RICH

    # ------------------------------------------------------------ escrita

    def paint(self, text: str, role: str) -> str:
        code = _ROLES.get(role)
        if role == "dim" and os.name == "nt":
            code = "90"  # o console do Windows ignora o esmaecido; cinza é o DarkGray do ui.ps1
        if not self.color or not code or not text:
            return text
        return f"\033[{code}m{text}\033[0m"

    def write(self, text: str = "") -> None:
        """Uma ou mais linhas; se o indicador estiver girando, ele sai da frente e volta depois."""
        with self._lock:
            if self._spinner_line:
                self.stream.write("\r\033[K")
            self.stream.write(text + "\n")
            self.stream.flush()

    def line(self, role: str, glyph: str, text: str) -> None:
        indent = " " * (len(glyph) + 5)
        wrapped = textwrap.wrap(text, self.width - len(glyph) - 6) or [""]
        rows = [f"    {self.paint(glyph, role)} {wrapped[0]}"]
        rows += [indent + part for part in wrapped[1:]]
        self.write("\n".join(rows))

    def ok(self, text: str) -> None:
        self.line("ok", self.glyphs.ok, text)

    def info(self, text: str) -> None:
        self.line("dim", self.glyphs.info, text)

    def warn(self, text: str) -> None:
        self.line("warn", self.glyphs.warn, text)

    def error(self, text: str) -> None:
        self.line("error", self.glyphs.error, text)

    def title(self, text: str) -> None:
        self.write(f"\n  {self.paint(text, 'bold')}")

    def kv_rows(self, rows: list[tuple[str, str]]) -> list[str]:
        """Pares alinhados ("Endereço   http://…") para pôr numa caixa."""
        return [f"{key:<10} {value}" for key, value in rows]

    def box(self, role: str, title: str, rows: list[str]) -> None:
        g = self.glyphs
        inner = self.width - 6
        lines = [""]
        rest = max(1, self.width - len(title) - 7)
        lines.append(
            "  "
            + self.paint(g.tl + g.h, role)
            + " "
            + self.paint(title, "bold")
            + " "
            + self.paint(g.h * rest + g.tr, role)
        )
        for row in rows:
            for part in textwrap.wrap(row, inner, subsequent_indent=" " * 11) or [""]:
                lines.append(
                    f"  {self.paint(g.v, role)} {part.ljust(inner)} {self.paint(g.v, role)}"
                )
        lines.append("  " + self.paint(g.bl + g.h * (self.width - 4) + g.br, role))
        self.write("\n".join(lines))

    def fail(self, message: str, hint: str = "") -> None:
        """Caixa de erro com "O que fazer:" (como ui_fail, mas sem sair: quem chama decide)."""
        self.box("error", f"{self.glyphs.error} Não deu certo", [message])
        if hint:
            self.write(f"  {self.paint('O que fazer:', 'bold')}")
            self.line("accent", self.glyphs.arrow, hint)
        self.write()

    # ------------------------------------------------------------ indicador

    @contextmanager
    def spinner(self, text: str) -> Iterator[None]:
        """Indicador com os segundos enquanto o bloco roda. Sem terminal, não mostra nada."""
        if not self.vt:
            yield
            return
        stop = threading.Event()
        started = time.monotonic()

        def spin() -> None:
            i = 0
            while not stop.is_set():
                frame = self.glyphs.frames[i % len(self.glyphs.frames)]
                seconds = int(time.monotonic() - started)
                label = f" {text} {seconds}s"[: self.width - 6]
                with self._lock:
                    self._spinner_line = label
                    self.stream.write(f"\r\033[K    {self.paint(frame, 'accent')}{label}")
                    self.stream.flush()
                i += 1
                stop.wait(0.1)

        thread = threading.Thread(target=spin, name="indicador", daemon=True)
        try:
            self.stream.write("\033[?25l")
            thread.start()
            yield
        finally:
            stop.set()
            thread.join()
            with self._lock:
                self._spinner_line = ""
                self.stream.write("\r\033[K\033[?25h")
                self.stream.flush()


# ------------------------------------------------------------ registros na janela


class ConsoleLogFormatter(logging.Formatter):
    """Registros na janela: "    00:26:10  › mensagem", com o símbolo e a cor do nível."""

    def __init__(self, term: Terminal) -> None:
        super().__init__()
        self.term = term

    def format(self, record: logging.LogRecord) -> str:
        g = self.term.glyphs
        if record.levelno >= logging.ERROR:
            glyph, role = g.error, "error"
        elif record.levelno >= logging.WARNING:
            glyph, role = g.warn, "warn"
        else:
            glyph, role = g.info, "dim"
        when = time.strftime("%H:%M:%S", time.localtime(record.created))
        text = record.getMessage()
        if record.exc_info:
            text += "\n" + self.formatException(record.exc_info)
        first, *rest = text.splitlines() or [""]
        rows = [f"    {self.term.paint(when, 'dim')}  {self.term.paint(glyph, role)} {first}"]
        rows += [" " * 16 + part for part in rest]
        return "\n".join(rows)


class ConsoleLogHandler(logging.Handler):
    """Escreve pelo Terminal (o indicador sai da frente da mensagem)."""

    def __init__(self, term: Terminal) -> None:
        super().__init__()
        self.term = term
        self.setFormatter(ConsoleLogFormatter(term))

    def emit(self, record: logging.LogRecord) -> None:
        # log.x(..., extra={"console": False}): só no arquivo (a janela já mostrou do seu jeito).
        if getattr(record, "console", True) is False:
            return
        try:
            self.term.write(self.format(record))
        except Exception:  # noqa: BLE001 - um registro nunca derruba o app
            self.handleError(record)


class QuietServerFilter(logging.Filter):
    """Na janela, o servidor só fala quando algo dá errado ("Uvicorn running on…" e cia. ficam
    no arquivo de registros): o endereço e como encerrar já estão na caixa do Lume aberto."""

    def filter(self, record: logging.LogRecord) -> bool:
        return not (record.name.startswith("uvicorn") and record.levelno < logging.WARNING)


_DEFAULT: Terminal | None = None


def terminal() -> Terminal:
    """O Terminal da saída padrão, criado na primeira vez que alguém pede."""
    global _DEFAULT  # noqa: PLW0603 - um só por processo
    if _DEFAULT is None or _DEFAULT.stream is not sys.stdout:
        _DEFAULT = Terminal()
    return _DEFAULT
