"""O endereço do navegador (lume.localhost ou 127.0.0.1) e a porta reservada nos dois protocolos."""

import plistlib
import socket
from dataclasses import replace

import pytest

from app.core import address
from app.core.config import get_settings
from app.launcher import bind_port


def _settings(choice="auto"):
    return replace(get_settings(), browser_host=choice)


def _never(_name):
    raise AssertionError("não devia perguntar ao sistema")


@pytest.mark.parametrize("platform", ["win32", "linux"])
def test_windows_e_linux_usam_o_nome_do_lume(platform):
    # Os navegadores de lá (Edge, Chrome, Firefox...) resolvem *.localhost sozinhos.
    host = address.browser_host(
        _settings(), platform=platform, default_browser=lambda: None, resolves=_never
    )
    assert host == "lume.localhost"


@pytest.mark.parametrize(
    "browser", ["com.google.chrome", "org.mozilla.firefox", "com.microsoft.edgemac.beta"]
)
def test_macos_com_navegador_que_resolve_usa_o_nome(browser):
    host = address.browser_host(
        _settings(), platform="darwin", default_browser=lambda: browser, resolves=_never
    )
    assert host == "lume.localhost"


@pytest.mark.parametrize("browser", ["com.apple.safari", "com.kagi.kagimacos", None])
def test_macos_com_safari_usa_localhost(browser):
    # O Safari (e quem usa o motor dele) pergunta ao sistema, que não resolve *.localhost.
    # localhost ele abre, e ainda é outra origem que 127.0.0.1 (o endereço antigo, que outros
    # apps locais também usam).
    host = address.browser_host(
        _settings(), platform="darwin", default_browser=lambda: browser, resolves=lambda n: False
    )
    assert host == "localhost"


def test_macos_com_safari_e_nome_no_hosts_usa_o_nome():
    host = address.browser_host(
        _settings(),
        platform="darwin",
        default_browser=lambda: "com.apple.safari",
        resolves=lambda name: name == "lume.localhost",
    )
    assert host == "lume.localhost"


@pytest.mark.parametrize("choice", ["lume.localhost", "127.0.0.1", "localhost"])
def test_escolha_no_env_vale_em_qualquer_sistema(choice):
    for platform in ("darwin", "win32", "linux"):
        host = address.browser_host(
            _settings(choice), platform=platform, default_browser=_never, resolves=_never
        )
        assert host == choice


def _launch_services(home, handlers):
    plist = home / "Library/Preferences/com.apple.LaunchServices"
    plist.mkdir(parents=True)
    with (plist / "com.apple.launchservices.secure.plist").open("wb") as handle:
        plistlib.dump({"LSHandlers": handlers}, handle, fmt=plistlib.FMT_BINARY)


def test_navegador_padrao_do_macos(tmp_path):
    # Sem escolha gravada, o padrão do sistema é o Safari.
    assert address.macos_default_browser(tmp_path) == "com.apple.safari"
    _launch_services(
        tmp_path,
        [
            {"LSHandlerContentType": "public.html", "LSHandlerRoleAll": "com.apple.safari"},
            {"LSHandlerURLScheme": "https", "LSHandlerRoleAll": "org.mozilla.firefox"},
            {"LSHandlerURLScheme": "http", "LSHandlerRoleAll": "com.google.Chrome"},
        ],
    )
    assert address.macos_default_browser(tmp_path) == "com.google.chrome"


def test_navegador_padrao_ilegivel_e_desconhecido(tmp_path):
    folder = tmp_path / "Library/Preferences/com.apple.LaunchServices"
    folder.mkdir(parents=True)
    (folder / "com.apple.launchservices.secure.plist").write_bytes(b"isso nao e um plist")
    assert address.macos_default_browser(tmp_path) is None


def test_resolucao_pelo_sistema():
    assert address.resolves_to_loopback("localhost") is True
    assert address.resolves_to_loopback("nome-que-nao-existe.invalid", timeout=3) is False


def test_endereco_e_uso_do_nome():
    assert address.url_for("lume.localhost", 8765) == "http://lume.localhost:8765/"
    assert address.uses_name("lume.localhost") and address.uses_name("localhost")
    assert not address.uses_name("127.0.0.1")


# ---------------------------------------------------------------- porta reservada


def _ipv6_loopback() -> bool:
    if not socket.has_ipv6:
        return False
    try:
        with socket.socket(socket.AF_INET6, socket.SOCK_STREAM) as sock:
            sock.bind(("::1", 0))
    except OSError:
        return False
    return True


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def test_reserva_a_porta_e_pula_a_ocupada():
    start = _free_port()
    port, sockets = bind_port(start, ipv6=False)
    try:
        assert port == start
        assert [s.getsockname()[:2] for s in sockets] == [("127.0.0.1", start)]
        # Ocupada (pelo próprio teste): a próxima.
        other, more = bind_port(start, attempts=5, ipv6=False)
        try:
            assert other != start
        finally:
            for s in more:
                s.close()
    finally:
        for s in sockets:
            s.close()


def test_com_o_nome_sem_ipv6_fica_so_o_127():
    start = _free_port()
    port, sockets = bind_port(start, ipv6=True)
    try:
        assert port == start
        assert sockets[0].getsockname()[:2] == ("127.0.0.1", start)
        if not _ipv6_loopback():
            assert len(sockets) == 1
    finally:
        for s in sockets:
            s.close()


@pytest.mark.skipif(not _ipv6_loopback(), reason="sem IPv6 neste computador")
def test_com_o_nome_a_porta_fica_do_lume_tambem_no_ipv6():
    start = _free_port()
    # Outro programa no ::1 desta porta: o navegador chegaria nele por lume.localhost.
    intruder = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
    intruder.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
    try:
        intruder.bind(("::1", start))
        intruder.listen()
    except OSError:
        intruder.close()
        pytest.skip("porta ocupada no ::1 por outro programa")
    try:
        port, sockets = bind_port(start, attempts=10, ipv6=True)
        try:
            assert port != start
            families = sorted(s.family for s in sockets)
            assert families == sorted([socket.AF_INET, socket.AF_INET6])
        finally:
            for s in sockets:
                s.close()
        # Só pelo 127.0.0.1 (endereço numérico), o ::1 não importa.
        port4, sockets4 = bind_port(start, attempts=10, ipv6=False)
        try:
            assert port4 == start
        finally:
            for s in sockets4:
                s.close()
    finally:
        intruder.close()


def test_sem_porta_livre_diz_o_que_fazer():
    start = _free_port()
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as busy:
        busy.bind(("127.0.0.1", start))
        busy.listen()
        with pytest.raises(RuntimeError, match="LUME_PORT"):
            bind_port(start, attempts=1)


# ---------------------------------------------------------------- de ponta a ponta


def test_app_abre_no_nome_do_lume_e_continua_aceitando_o_127(isolated_settings):
    import http.client
    import os
    import subprocess
    import sys
    import time
    from pathlib import Path

    backend = Path(__file__).resolve().parents[1]
    port = _free_port()
    env = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join([str(backend), *sys.path]),
        "LUME_BROWSER_HOST": "lume.localhost",
        "NO_COLOR": "1",
    }
    proc = subprocess.Popen(  # noqa: S603 - o próprio app, com opções fixas do teste
        [sys.executable, "-m", "app", "--no-browser", "--port", str(port)],
        cwd=backend,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )

    def get(host_header: str) -> tuple[int, bytes]:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
        try:
            conn.request("GET", "/api/health", headers={"Host": host_header})
            resp = conn.getresponse()
            return resp.status, resp.read()
        finally:
            conn.close()

    try:
        deadline = time.monotonic() + 60
        while True:
            assert proc.poll() is None, "o app terminou sozinho"
            try:
                status, body = get(f"lume.localhost:{port}")
                break
            except OSError:
                assert time.monotonic() < deadline, "o app não abriu"
                time.sleep(0.2)
        assert status == 200 and b'"service":"lume"' in body.replace(b" ", b"")
        assert get(f"127.0.0.1:{port}")[0] == 200  # favoritos antigos continuam abrindo
        assert get(f"prancheta.localhost:{port}")[0] == 400  # outro app local, não
    finally:
        proc.terminate()
        output = proc.communicate(timeout=30)[0].decode("utf-8", "replace")
    assert f"http://lume.localhost:{port}/" in output
