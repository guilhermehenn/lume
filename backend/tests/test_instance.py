"""Um processo por vez na pasta de dados (app/core/instance.py), no launcher e no terminal.

Sem a trava, dois cliques no iniciar abririam dois servidores na mesma pasta de dados, fazendo
backup e atualizando o banco ao mesmo tempo, e o restore não perceberia o app aberto numa porta
diferente da do .env.
"""

import json
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from app import cli, launcher
from app.core import address, instance
from app.core.config import SERVICE_ID, get_settings


def _url(port: int) -> str:
    """O endereço que a pessoa vê (lume.localhost; no macOS com o Safari, localhost)."""
    return address.url_for(address.browser_host(get_settings()), port)


@pytest.fixture
def fake_app():
    """Um servidor que responde /api/health como o Lume, numa porta livre."""

    class Health(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802 - nome exigido pelo http.server
            body = json.dumps({"service": SERVICE_ID}).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Health)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield server.server_address[1]
    server.shutdown()
    server.server_close()


def test_a_trava_e_exclusiva_e_volta_a_ficar_livre(isolated_settings):
    first = instance.InstanceLock(isolated_settings)
    second = instance.InstanceLock(isolated_settings)
    assert first.acquire()
    assert instance.is_in_use(isolated_settings)
    assert not second.acquire()
    first.release()
    assert not instance.is_in_use(isolated_settings)
    assert second.acquire()
    second.release()


def test_a_porta_anotada_some_quando_o_app_fecha(isolated_settings):
    lock = instance.InstanceLock(isolated_settings)
    assert lock.acquire()
    lock.publish(8766)
    assert instance.published_port(isolated_settings) == 8766
    lock.release()
    assert instance.published_port(isolated_settings) is None


@pytest.mark.parametrize("content", ["", "{", '{"port": "8765"}', '{"port": 70000}', "[8765]"])
def test_anotacao_invalida_e_ignorada(isolated_settings, content):
    isolated_settings.mkdir(parents=True, exist_ok=True)
    (isolated_settings / instance.INFO_NAME).write_text(content, encoding="utf-8")
    assert instance.published_port(isolated_settings) is None


def test_a_trava_some_se_o_processo_cai(isolated_settings):
    code = (
        "import sys, time; from pathlib import Path; from app.core.instance import InstanceLock;"
        f"lock = InstanceLock(Path({str(isolated_settings)!r})); assert lock.acquire();"
        "print('ok', flush=True); time.sleep(60)"
    )
    child = subprocess.Popen(  # noqa: S603 - o próprio Python, com código fixo do teste
        [sys.executable, "-c", code], stdout=subprocess.PIPE, text=True
    )
    try:
        assert child.stdout.readline().strip() == "ok"
        assert instance.is_in_use(isolated_settings)
    finally:
        child.kill()  # sem chance de soltar a trava por conta própria
        child.wait(timeout=10)
    # O sistema solta a trava ao fechar o processo; no Windows isso pode levar um instante.
    deadline = time.monotonic() + 5
    while instance.is_in_use(isolated_settings) and time.monotonic() < deadline:
        time.sleep(0.05)
    assert not instance.is_in_use(isolated_settings)
    lock = instance.InstanceLock(isolated_settings)
    assert lock.acquire()
    lock.release()


def test_segundo_clique_abre_o_app_que_ja_esta_rodando(isolated_settings, fake_app, capsys):
    holder = instance.InstanceLock(isolated_settings)
    assert holder.acquire()
    holder.publish(fake_app)  # uma porta qualquer, não a do .env
    try:
        assert launcher.main(["--no-browser"]) == 0
    finally:
        holder.release()
    assert f"já está aberto em {_url(fake_app)}" in capsys.readouterr().out


def test_segundo_clique_espera_o_primeiro_terminar_de_abrir(isolated_settings, fake_app):
    holder = instance.InstanceLock(isolated_settings)
    assert holder.acquire()
    # O primeiro ainda está fazendo backup: só anota a porta um pouco depois.
    timer = threading.Timer(0.8, holder.publish, args=(fake_app,))
    timer.start()
    waiting = instance.InstanceLock(isolated_settings)
    started = time.monotonic()
    try:
        assert launcher.wait_for_other_instance(waiting, timeout=10) == fake_app
    finally:
        timer.join()
        holder.release()
    assert time.monotonic() - started >= 0.7
    assert not waiting.held


def test_segundo_clique_desiste_se_a_pasta_continua_presa(isolated_settings, monkeypatch, capsys):
    holder = instance.InstanceLock(isolated_settings)
    assert holder.acquire()  # por exemplo, um setup demorado, sem porta anotada
    monkeypatch.setattr(launcher, "INSTANCE_WAIT", 0.6)
    try:
        assert launcher.main(["--no-browser"]) == 1
    finally:
        holder.release()
    assert "Outra janela do Lume" in capsys.readouterr().err


def test_se_o_primeiro_cai_o_segundo_assume(isolated_settings):
    holder = instance.InstanceLock(isolated_settings)
    assert holder.acquire()
    holder.publish(1)  # porta anotada, mas ninguém responde nela
    threading.Timer(0.5, holder.release).start()
    waiting = instance.InstanceLock(isolated_settings)
    assert launcher.wait_for_other_instance(waiting, timeout=10) is None
    assert waiting.held
    waiting.release()


@pytest.mark.parametrize(
    ("argv", "action"),
    [
        (["setup"], "rodar a configuração"),
        (["restore", "--latest", "--yes"], "restaurar um backup"),
        (["redefinir-senha", "--cofre", "x", "--senha", "12345678"], "trocar a senha"),
        (["aberto"], "continuar"),
    ],
)
def test_terminal_nao_mexe_nos_dados_com_o_app_aberto(
    isolated_settings, fake_app, monkeypatch, capsys, argv, action
):
    monkeypatch.setattr(cli, "ensure_env_file", lambda: False)  # não cria .env no projeto
    holder = instance.InstanceLock(isolated_settings)
    assert holder.acquire()
    holder.publish(fake_app)
    try:
        assert cli.main(argv) == cli.EXIT_IN_USE
    finally:
        holder.release()
    out = capsys.readouterr().out
    assert f"aberto em {_url(fake_app)}" in out
    assert action in out


def test_aberto_diz_fechado_e_o_setup_solta_a_trava(isolated_settings, monkeypatch, capsys):
    monkeypatch.setattr(cli, "ensure_env_file", lambda: False)
    assert cli.main(["aberto"]) == 0
    assert "fechado" in capsys.readouterr().out
    assert cli.main(["setup"]) == 0
    assert not instance.is_in_use(isolated_settings)
