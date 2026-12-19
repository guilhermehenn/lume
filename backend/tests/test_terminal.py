"""O que o app escreve na janela (app/core/terminal.py), no padrão dos scripts (docs/scripts.md)."""

import io
import logging
import sys
import time

import pytest

from app.core import terminal as t

# No Windows, as cores e o indicador só funcionam num console de verdade (precisam ser ligados).
only_unix = pytest.mark.skipif(sys.platform == "win32", reason="precisa de um console de verdade")


class _Out(io.StringIO):
    """Saída num arquivo em UTF-8 (o StringIO puro não diz a codificação: vira ASCII)."""

    encoding = "utf-8"


class _Tty(_Out):
    def isatty(self) -> bool:
        return True


def _term(env=None, stream=None):
    return t.Terminal(stream if stream is not None else _Out(), env=env or {})


def test_sem_terminal_sem_cores_e_sem_indicador():
    out = _Out()
    term = _term(stream=out)
    g = term.glyphs
    assert not term.tty and not term.color
    with term.spinner("Algo demorado"):
        pass
    term.ok("pronto")
    term.warn("cuidado")
    term.error("falhou")
    text = out.getvalue()
    assert "\033[" not in text
    assert f"{g.ok} pronto" in text and f"{g.warn} cuidado" in text and f"{g.error} falhou" in text


@only_unix
def test_cores_no_terminal_e_no_color_desliga():
    assert _term(stream=_Tty()).color
    assert not _term(env={"NO_COLOR": "1"}, stream=_Tty()).color


def test_force_color_liga_mesmo_sem_terminal():
    assert _term(env={"FORCE_COLOR": "1"}).color


def test_simbolos_ascii_quando_pedido_ou_sem_unicode():
    assert _term(env={"UI_ASCII": "1"}).glyphs is t.ASCII

    class Latin1(io.StringIO):
        encoding = "latin-1"

    assert _term(stream=Latin1()).glyphs is t.ASCII
    assert _term(stream=io.StringIO()).glyphs is t.ASCII


def test_simbolos_completos_fora_do_console_classico_do_windows():
    expected = t.SAFE if sys.platform == "win32" else t.RICH
    assert _term().glyphs is expected
    assert _term(env={"WT_SESSION": "1"}).glyphs is t.RICH  # Windows Terminal


def test_caixa_tem_a_largura_do_padrao_e_quebra_texto_longo():
    out = _Out()
    term = _term(stream=out)
    rows = term.kv_rows([("Endereço", "http://127.0.0.1:8765/")]) + ["x " * 60]
    term.box("ok", "Lume aberto", rows)
    lines = [line for line in out.getvalue().splitlines() if line]
    assert {len(line) for line in lines} == {term.width}
    assert lines[1].startswith(f"  {term.glyphs.v} Endereço   http://127.0.0.1:8765/")
    assert len(lines) == 5  # topo, endereço, duas linhas de "x", base


def test_erro_diz_o_que_fazer():
    out = _Out()
    term = _term(stream=out)
    term.fail("Não abriu.", "Rode a configuração.")
    text = out.getvalue()
    assert "Não deu certo" in text and "Não abriu." in text
    assert "O que fazer:" in text and f"{term.glyphs.arrow} Rode a configuração." in text


def test_registros_na_janela_com_hora_e_simbolo_e_servidor_quieto():
    out = _Out()
    term = _term(stream=out)
    g = term.glyphs
    handler = t.ConsoleLogHandler(term)
    handler.addFilter(t.QuietServerFilter())

    def record(name, level, msg, **extra):
        rec = logging.LogRecord(name, level, __file__, 1, msg, None, None)
        rec.__dict__.update(extra)
        return rec

    handler.handle(record("app.vaults", logging.INFO, "Cofre aberto"))
    handler.handle(record("app.launcher", logging.WARNING, "Porta ocupada"))
    handler.handle(record("uvicorn.error", logging.INFO, "Uvicorn running on http://127.0.0.1"))
    handler.handle(record("uvicorn.error", logging.ERROR, "Erro no servidor"))
    handler.handle(record("app.launcher", logging.ERROR, "Só no arquivo", console=False))
    text = out.getvalue()
    assert f"{g.info} Cofre aberto" in text and f"{g.warn} Porta ocupada" in text
    assert f"{g.error} Erro no servidor" in text
    assert "Uvicorn running" not in text and "Só no arquivo" not in text


@only_unix
def test_indicador_sai_da_frente_das_mensagens():
    out = _Tty()
    term = _term(env={"NO_COLOR": "1"}, stream=out)
    with term.spinner("Pasta de dados"):
        time.sleep(0.3)  # o indicador já desenhou ao menos uma vez
        term.ok("no meio")
    text = out.getvalue()
    assert f"\r\033[K    {term.glyphs.ok} no meio" in text
    assert text.endswith("\r\033[K\033[?25h")
