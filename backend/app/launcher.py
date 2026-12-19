"""Inicia o app: prepara o banco, sobe o servidor em 127.0.0.1 e abre o navegador.

Uso (a partir de backend/):  uv run python -m app [--dev] [--no-browser] [--port 8765]
"""

from __future__ import annotations

import argparse
import contextlib
import errno
import json
import logging
import os
import signal
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from collections.abc import Iterator
from pathlib import Path

from app.core import address
from app.core.config import (
    APP_DIR,
    BROWSER_HOSTNAME,
    HOST,
    SERVICE_ID,
    ConfigError,
    Settings,
    get_settings,
)
from app.core.instance import InstanceLock, published_port
from app.core.terminal import Terminal, terminal

log = logging.getLogger("app.launcher")

# Sem proxy: o endereço é sempre local.
_LOCAL_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
PORT_ATTEMPTS = 20
# Quanto esperar por outra janela que está abrindo o app (backup e atualização dos cofres).
INSTANCE_WAIT = 90.0


def base_url(port: int) -> str:
    """O endereço das conferências internas (sempre 127.0.0.1). O do navegador é outro:
    ``address.url_for`` (lume.localhost, veja app/core/address.py)."""
    return f"http://{HOST}:{port}/"


def is_app_running(port: int, timeout: float = 1.0) -> bool:
    """True se já existe uma instância DESTE app respondendo nessa porta."""
    try:
        with _LOCAL_OPENER.open(f"{base_url(port)}api/health", timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except (OSError, ValueError):
        return False
    return isinstance(data, dict) and data.get("service") == SERVICE_ID


def is_port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):  # Windows
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            sock.bind((HOST, port))
        except OSError:
            return False
    return True


def find_free_port(preferred: int, attempts: int = PORT_ATTEMPTS) -> int:
    for port in range(preferred, min(preferred + attempts, 65536)):
        if is_port_free(port):
            return port
    raise RuntimeError(
        f"Nenhuma porta livre entre {preferred} e {preferred + attempts - 1}. "
        "Feche outros programas ou mude LUME_PORT no arquivo .env."
    )


#: Erros de "porta já em uso" (no Windows, com SO_EXCLUSIVEADDRUSE, vem como acesso negado).
_IN_USE_ERRNOS = {errno.EADDRINUSE, errno.EACCES} | {
    getattr(errno, name) for name in ("WSAEADDRINUSE", "WSAEACCES") if hasattr(errno, name)
}
_IN_USE_WINERRORS = {10048, 10013}


def _in_use(exc: OSError) -> bool:
    return exc.errno in _IN_USE_ERRNOS or getattr(exc, "winerror", None) in _IN_USE_WINERRORS


def _bound_socket(family: socket.AddressFamily, host: str, port: int) -> socket.socket:
    sock = socket.socket(family, socket.SOCK_STREAM)
    try:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):  # Windows: ninguém mais entra na mesma porta
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:  # macOS e Linux: reabre logo depois de fechar (como o uvicorn faz)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        if family == socket.AF_INET6:
            sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        sock.bind((host, port))
        # Já escutando: no Linux, dois sockets com SO_REUSEADDR ainda sem escutar dividiriam a
        # porta, e outro programa poderia entrar nela antes de o servidor abrir.
        sock.listen(2048)
    except BaseException:
        sock.close()
        raise
    return sock


def bind_port(
    preferred: int, attempts: int = PORT_ATTEMPTS, *, ipv6: bool = False
) -> tuple[int, list[socket.socket]]:
    """Reserva a primeira porta livre a partir de ``preferred`` e devolve os sockets já ligados.

    Com ``ipv6`` (o navegador chega por nome, como lume.localhost), a porta precisa estar livre
    também no ::1: os navegadores tentam o ::1 antes do 127.0.0.1, e outro programa escutando no
    ::1 da mesma porta receberia o Lume no lugar dele. Sem IPv6 no computador, fica só o 127.0.0.1.
    Reservar (e não só conferir) evita que outro programa pegue a porta entre a conferência e a
    abertura do servidor.
    """
    for port in range(preferred, min(preferred + attempts, 65536)):
        try:
            v4 = _bound_socket(socket.AF_INET, HOST, port)
        except OSError:
            continue
        if not ipv6 or not socket.has_ipv6:
            return port, [v4]
        try:
            v6 = _bound_socket(socket.AF_INET6, "::1", port)
        except OSError as exc:
            if _in_use(exc):
                v4.close()  # outro programa no ::1 desta porta: tenta a próxima
                continue
            return port, [v4]  # sem IPv6 neste computador
        return port, [v4, v6]
    raise RuntimeError(
        f"Nenhuma porta livre entre {preferred} e {preferred + attempts - 1}. "
        "Feche outros programas ou mude LUME_PORT no arquivo .env."
    )


def open_when_ready(port: int, url: str | None = None, timeout: float = 30.0) -> None:
    url = url or base_url(port)
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if is_app_running(port, timeout=0.5):
            if webbrowser.open(url, new=2):
                log.info("Navegador aberto em %s", url)
            else:
                log.warning("Não consegui abrir o navegador. Abra este endereço: %s", url)
            return
        time.sleep(0.25)
    log.warning("O servidor demorou para responder. Abra manualmente: %s", url)


def configure_command() -> str:
    """O script de configuração deste sistema, como a pessoa digita ou clica."""
    if sys.platform == "win32":
        return "configurar-windows.bat"
    if sys.platform == "darwin":
        return "bash configurar-macos.command"
    return "bash configurar-linux.sh"


def _short_path(path: str) -> str:
    """A pasta de dados como a pessoa reconhece: com ~ no lugar da pasta pessoal."""
    home = str(Path.home())
    return "~" + path[len(home) :] if path.startswith(home + os.sep) else path


def missing_dependencies() -> list[str]:
    """Bibliotecas novas que podem faltar se o setup não foi rodado de novo após atualizar."""
    import importlib.util

    return [name for name in ("cryptography",) if importlib.util.find_spec(name) is None]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app", description="Inicia o app no navegador.")
    parser.add_argument(
        "--dev", action="store_true", help="recarrega o servidor ao salvar arquivos"
    )
    parser.add_argument("--no-browser", action="store_true", help="não abre o navegador")
    parser.add_argument("--port", type=int, help="porta preferida (padrão: LUME_PORT do .env)")
    args = parser.parse_args(argv)
    try:
        return _main(args)
    except KeyboardInterrupt:
        terminal().warn("Interrompido. Nada ficou pela metade: abra o Lume de novo quando quiser.")
        return 130


def _main(args: argparse.Namespace) -> int:
    term = terminal()
    errors = Terminal(sys.stderr)
    missing = missing_dependencies()
    if missing:
        errors.fail(
            "Faltam bibliotecas desta versão do Lume (" + ", ".join(missing) + ").",
            f"Rode a configuração de novo, com internet: {configure_command()}",
        )
        return 1

    try:
        settings = get_settings()
    except ConfigError as exc:
        errors.fail(
            f"Erro de configuração: {exc}",
            "Corrija o arquivo .env da pasta do projeto (o .env.example explica cada opção) e "
            "abra de novo.",
        )
        return 2

    from app.core import paths
    from app.core.log_setup import setup_logging

    paths.ensure_dirs()
    setup_logging(settings.log_level, paths.logs_dir())
    want_browser = settings.open_browser and not args.no_browser
    preferred = args.port or settings.port
    host = address.browser_host(settings)

    lock = InstanceLock(settings.data_dir)
    running: int | None = None
    if not lock.acquire():
        with term.spinner("Esperando a outra janela do Lume terminar de abrir"):
            running = wait_for_other_instance(lock)
    if running is not None:
        if running == 0:
            errors.fail(
                "Outra janela do Lume (o app ou a configuração) está usando a pasta de dados e "
                "ainda não terminou.",
                "Espere ela terminar (ou feche-a) e abra o Lume de novo.",
            )
            return 1
        url = address.url_for(host, running)
        term.ok(f"O Lume já está aberto em {url}")
        if want_browser:
            webbrowser.open(url, new=2)
            term.info("Abri o navegador nele. Esta janela pode ser fechada.")
        return 0
    try:
        return _run(args, settings, lock, preferred, want_browser, host)
    finally:
        lock.release()


SHUTDOWN_GRACE_SECONDS = 10


def _serve(uvicorn, common: dict, sockets: list[socket.socket]) -> bool:  # noqa: ANN001
    """Roda o servidor nos sockets já reservados (127.0.0.1 e, se der, ::1). Devolve se ele
    chegou a abrir. Mesmo comportamento do ``uvicorn.run``: o Ctrl+C só encerra."""
    from app.main import create_app

    server = uvicorn.Server(uvicorn.Config(create_app(), access_log=False, **common))
    try:
        server.run(sockets=sockets)
    except KeyboardInterrupt:
        pass
    finally:
        for sock in sockets:
            sock.close()
    return bool(server.started)


def _hangup(_signum: int, _frame: object) -> None:
    # Vira um SIGTERM, que o servidor (uvicorn) já trata como "encerrar com calma".
    signal.raise_signal(signal.SIGTERM)


def _terminated(_signum: int, _frame: object) -> None:
    # O uvicorn repete o SIGTERM depois de encerrar com calma, com o tratador de antes (este).
    # Sem ele, o processo morreria ali mesmo; assim sai pelo caminho normal, que solta a trava e
    # apaga a porta anotada (instancia.json). Nada é escrito na tela: a janela pode já ter fechado.
    raise SystemExit(0)


@contextlib.contextmanager
def close_gracefully_on_hangup() -> Iterator[None]:
    """Fechar a janela do terminal no macOS e no Linux (SIGHUP) encerra como o Ctrl+C.

    Sem isso o processo morre na hora. Os dados já aguentam isso (toda gravação é uma transação
    do SQLite: ou entra inteira, ou nada entra), mas assim a gravação que estava em andamento
    termina antes, e quem salvou nesse instante não precisa salvar de novo. Um ``kill`` (SIGTERM)
    também termina assim. No Windows o sistema encerra o processo logo depois de a janela fechar;
    lá vale só a garantia das transações.
    """
    hup = getattr(signal, "SIGHUP", None)
    if hup is None or threading.current_thread() is not threading.main_thread():
        yield
        return
    previous_hup = signal.signal(hup, _hangup)
    previous_term = signal.signal(signal.SIGTERM, _terminated)
    try:
        yield
    finally:
        signal.signal(hup, previous_hup)
        signal.signal(signal.SIGTERM, previous_term)


def wait_for_other_instance(lock: InstanceLock, timeout: float | None = None) -> int | None:
    """Tenta pegar a trava da pasta de dados.

    Devolve None quando conseguiu (este processo abre o app), a porta do app quando outra
    instância já está respondendo, ou 0 quando outra janela segurou a pasta por mais que
    ``timeout`` segundos sem o app responder (um setup longo, por exemplo).
    """
    deadline = time.monotonic() + (INSTANCE_WAIT if timeout is None else timeout)
    while not lock.acquire():
        port = published_port(lock.folder)
        if port is not None and is_app_running(port, timeout=0.5):
            return port
        if time.monotonic() >= deadline:
            return 0
        time.sleep(0.5)
    return None


def _run(
    args: argparse.Namespace,
    settings: Settings,
    lock: InstanceLock,
    preferred: int,
    want_browser: bool,
    host: str = HOST,
) -> int:
    from app.bootstrap import StartupError, prepare

    term = terminal()
    try:
        with term.spinner("Pasta de dados: verificação e backup do dia"):
            report = prepare(run_backup=True)
    except StartupError as exc:
        log.error("%s", exc, extra={"console": False})
        Terminal(sys.stderr).fail(
            str(exc),
            "Se não souber o que fazer, mande o arquivo logs/app.log da pasta de dados para quem "
            "mantém o projeto.",
        )
        return 1

    if report.created_db and not report.vaults:
        term.ok("Pasta de dados nova, pronta para o primeiro cofre")
    elif report.created_db:
        term.ok("Banco interno criado de novo (os cofres não dependem dele)")
    elif report.daily_backup:
        term.ok(f"Backup do dia: {report.daily_backup.path.name}")
    else:
        term.ok("Pasta de dados verificada (o backup de hoje já existe)")
    if report.migrated and report.pre_migration_backup:
        term.ok(
            "Banco atualizado para esta versão (cópia de antes: "
            f"{report.pre_migration_backup.path.name})"
        )
    damaged = [v for v in report.vaults if v.status in ("damaged", "too-new")]
    if report.vaults:
        count = len(report.vaults)
        term.ok(f"{count} cofre{'s' if count != 1 else ''} verificado{'s' if count != 1 else ''}")
    for vault in damaged:
        term.warn(f"Cofre {vault.vault_id[:8]}: {vault.message or vault.status}")

    # No modo de desenvolvimento, o uvicorn abre (e reabre) o servidor sozinho, só no 127.0.0.1.
    dual = address.uses_name(host) and not args.dev
    sockets: list[socket.socket] = []
    try:
        if args.dev:
            port = find_free_port(preferred)
        else:
            port, sockets = bind_port(preferred, ipv6=dual)
    except RuntimeError as exc:
        Terminal(sys.stderr).fail(str(exc), "Feche o outro programa ou mude LUME_PORT no .env.")
        return 1
    if port != preferred:
        term.warn(f"A porta {preferred} está ocupada por outro programa; usando a {port}.")
        log.warning(
            "A porta %s está ocupada; usando %s.", preferred, port, extra={"console": False}
        )
    lock.publish(port)
    url = address.url_for(host, port)

    g = term.glyphs
    term.box(
        "ok",
        f"{g.brand} {settings.display_name} aberto",
        term.kv_rows(
            [
                ("Endereço", url),
                ("Dados", _short_path(str(settings.data_dir))),
                ("Encerrar", "feche esta janela ou aperte Ctrl+C"),
            ]
        ),
    )
    if sys.platform == "darwin" and host == BROWSER_HOSTNAME:
        term.info(
            f"No Safari, use {address.url_for('localhost', port)} "
            "(o Safari não abre endereços .localhost)."
        )
    term.info("Deixe esta janela aberta enquanto usa o Lume: fechar a janela fecha o app.")
    term.title("Registros")

    if want_browser:
        threading.Thread(target=open_when_ready, args=(port, url), daemon=True).start()

    import uvicorn

    common = {
        "host": HOST,
        "port": port,
        "log_config": None,
        "log_level": settings.log_level.lower(),
        "server_header": False,
        # Ao encerrar, espera o que está em andamento (uma gravação, um backup) por até 10 s.
        "timeout_graceful_shutdown": SHUTDOWN_GRACE_SECONDS,
    }
    with close_gracefully_on_hangup():
        if args.dev:
            uvicorn.run(
                "app.main:create_app",
                factory=True,
                reload=True,
                reload_dirs=[str(APP_DIR)],
                **common,
            )
        elif not _serve(uvicorn, common, sockets):
            Terminal(sys.stderr).fail(
                "O servidor do Lume não conseguiu abrir.",
                "Veja as linhas acima e o arquivo logs/app.log da pasta de dados. Se não souber "
                "o que fazer, mande esse arquivo para quem mantém o projeto.",
            )
            return 1
    term.write()
    term.ok(f"{settings.display_name} encerrado.")
    term.info(
        "Se uma aba do Lume ficou aberta no navegador, não a feche: o que faltava gravar vai "
        "quando você abrir o Lume de novo."
    )
    term.write()
    return 0
