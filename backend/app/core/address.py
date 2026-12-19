"""O endereço que o navegador abre: http://lume.localhost:PORTA (ou http://127.0.0.1:PORTA).

Por que um nome só do Lume
--------------------------
O navegador separa tudo por origem (esquema + nome + porta): o ícone da aba guardado, os dados
do ``localStorage``, os service workers, as senhas salvas. O cookie é ainda mais largo: vale para
o nome inteiro, em qualquer porta. Com ``127.0.0.1``, dois apps locais (o Lume e outro, como o
Prancheta) dividem o cookie sempre, e dividem todo o resto quando usam a mesma porta em dias
diferentes: um aparece com o favicon do outro, um service worker do outro responde no lugar do
Lume, o navegador oferece a senha errada.

Os navegadores levam qualquer ``*.localhost`` para o próprio computador sem perguntar a ninguém
(RFC 6761): Chrome, Edge, Brave, Opera, Vivaldi, Arc e Firefox (84+). Então
``http://lume.localhost:PORTA`` é o Lume, e só ele, em qualquer porta.

O Safari é a exceção: ele pergunta ao sistema, e o macOS não resolve ``*.localhost``. No macOS,
o modo ``auto`` só usa o nome quando o navegador padrão é um dos que resolvem sozinhos, ou quando
o próprio sistema resolve o nome (um ``/etc/hosts`` com ``127.0.0.1 lume.localhost``, por exemplo).
Senão, usa ``localhost``: o Safari abre, e ainda é uma origem diferente de ``127.0.0.1``, o
endereço que o Lume usava até a versão 1.3 e que outros apps locais costumam usar (os restos de
outro app guardados no navegador em ``127.0.0.1`` não valem em ``localhost``).
``LUME_BROWSER_HOST`` força um endereço.

O servidor aceita todos sempre (``app/api/security.py``): um favorito antigo em ``127.0.0.1``
continua abrindo.
"""

from __future__ import annotations

import ipaddress
import plistlib
import socket
import sys
import threading
from collections.abc import Callable
from pathlib import Path

from app.core.config import BROWSER_HOSTNAME, HOST, Settings

#: Navegadores do macOS que levam *.localhost para o próprio computador sozinhos (Chromium e
#: Firefox). Prefixo do identificador do app (bundle id), em minúsculas.
NAME_RESOLVING_BROWSERS = (
    "com.google.chrome",
    "com.microsoft.edgemac",
    "com.brave.browser",
    "company.thebrowser.browser",  # Arc
    "com.vivaldi.vivaldi",
    "com.operasoftware.opera",
    "org.chromium.chromium",
    "org.mozilla.firefox",
    "org.mozilla.nightly",
    "org.mozilla.firefoxdeveloperedition",
    "app.zen-browser.zen",
    "io.gitlab.librewolf-community",
    "net.waterfox.waterfox",
)

_LAUNCH_SERVICES = (
    "Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist"
)


def macos_default_browser(home: Path | None = None) -> str | None:
    """O app que abre links http no macOS (bundle id, em minúsculas), ou None se não der para
    saber. Sem escolha gravada, o padrão do sistema é o Safari."""
    plist = (home or Path.home()) / _LAUNCH_SERVICES
    try:
        with plist.open("rb") as handle:
            data = plistlib.load(handle)
    except FileNotFoundError:
        return "com.apple.safari"
    except (OSError, ValueError, plistlib.InvalidFileException):
        return None
    handlers = data.get("LSHandlers") if isinstance(data, dict) else None
    found: dict[str, str] = {}
    for handler in handlers if isinstance(handlers, list) else []:
        if not isinstance(handler, dict):
            continue
        scheme = handler.get("LSHandlerURLScheme")
        role = handler.get("LSHandlerRoleAll") or handler.get("LSHandlerRoleViewer")
        if scheme in ("http", "https") and isinstance(role, str):
            found[scheme] = role.lower()
    return found.get("http") or found.get("https") or "com.apple.safari"


def resolves_to_loopback(name: str, timeout: float = 1.5) -> bool:
    """O sistema leva ``name`` para o próprio computador? Com limite de tempo: num sistema que
    pergunta ao DNS, a resposta pode demorar, e a abertura do app não espera por isso."""
    result: list[bool] = []

    def lookup() -> None:
        try:
            infos = socket.getaddrinfo(name, None, proto=socket.IPPROTO_TCP)
        except (OSError, UnicodeError):
            result.append(False)
            return
        addresses = {info[4][0] for info in infos}
        result.append(
            bool(addresses)
            and all(ipaddress.ip_address(a.split("%", 1)[0]).is_loopback for a in addresses)
        )

    worker = threading.Thread(target=lookup, daemon=True)
    worker.start()
    worker.join(timeout)
    return bool(result and result[0])


def browser_host(
    settings: Settings,
    *,
    platform: str | None = None,
    default_browser: Callable[[], str | None] = macos_default_browser,
    resolves: Callable[[str], bool] = resolves_to_loopback,
) -> str:
    """O nome que vai no endereço do navegador (veja o começo do arquivo)."""
    choice = settings.browser_host
    if choice != "auto":
        return choice
    if (platform or sys.platform) != "darwin":
        return BROWSER_HOSTNAME  # Windows e Linux: os navegadores de lá resolvem sozinhos
    browser = default_browser()
    if browser and browser.startswith(NAME_RESOLVING_BROWSERS):
        return BROWSER_HOSTNAME
    if resolves(BROWSER_HOSTNAME):
        return BROWSER_HOSTNAME
    return "localhost"


def uses_name(host: str) -> bool:
    """O navegador vai chegar por nome (e pode tentar o ::1 antes do 127.0.0.1)."""
    return host not in (HOST, "[::1]")


def url_for(host: str, port: int) -> str:
    return f"http://{host}:{port}/"
