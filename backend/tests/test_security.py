"""Middleware de segurança testado direto no protocolo ASGI (sem servidor)."""

import asyncio

import pytest

from app.api.security import LocalSecurityMiddleware, hostname_of, is_same_origin


async def _ok_app(scope, receive, send):
    await send({"type": "http.response.start", "status": 200, "headers": []})
    await send({"type": "http.response.body", "body": b"ok"})


def _call(method="GET", path="/api/health", headers=None, body_out=None):
    hdrs = [(b"host", b"127.0.0.1:8765")]
    for key, value in (headers or {}).items():
        if key.lower() == "host":
            hdrs = [h for h in hdrs if h[0] != b"host"]
        hdrs.append((key.lower().encode(), value.encode()))
    scope = {"type": "http", "method": method, "path": path, "headers": hdrs}
    sent = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        sent.append(message)

    asyncio.run(LocalSecurityMiddleware(_ok_app)(scope, receive, send))
    if body_out is not None:
        body_out.extend(m.get("body", b"") for m in sent[1:])
    start = sent[0]
    headers_out = {k.decode(): v.decode() for k, v in start["headers"]}
    return start["status"], headers_out


def test_get_local_passa_com_cabecalhos_de_seguranca():
    status, headers = _call()
    assert status == 200
    assert headers["x-content-type-options"] == "nosniff"
    assert headers["x-frame-options"] == "DENY"
    assert "content-security-policy" in headers
    assert headers["cache-control"] == "no-store"


@pytest.mark.parametrize(
    "host",
    [
        "evil.example.com",
        "evil.example.com:8765",
        "192.168.0.10:8765",
        # Outro app local com nome próprio: não é o Lume.
        "prancheta.localhost:8765",
        "lume.localhost.evil.example.com",
    ],
)
def test_bloqueia_host_estranho(host):
    status, _ = _call(headers={"Host": host})
    assert status == 400


@pytest.mark.parametrize(
    "host",
    ["lume.localhost:8765", "LUME.LOCALHOST:8765", "localhost:8765", "[::1]:8765", "127.0.0.1"],
)
def test_aceita_hosts_locais(host):
    status, _ = _call(headers={"Host": host})
    assert status == 200


def test_post_sem_cabecalho_csrf_e_bloqueado():
    status, _ = _call(method="POST", path="/api/backups")
    assert status == 403


def test_post_com_cabecalho_passa():
    status, _ = _call(method="POST", path="/api/backups", headers={"X-App-Request": "1"})
    assert status == 200


def test_post_de_outra_origem_e_bloqueado():
    status, _ = _call(
        method="POST",
        path="/api/backups",
        headers={"X-App-Request": "1", "Origin": "https://site-malicioso.com"},
    )
    assert status == 403


def test_post_da_mesma_origem_passa():
    status, _ = _call(
        method="POST",
        path="/api/backups",
        headers={"X-App-Request": "1", "Origin": "http://127.0.0.1:8765"},
    )
    assert status == 200


def test_post_pelo_nome_do_lume_passa_e_de_outro_app_local_nao():
    ok, _ = _call(
        method="POST",
        path="/api/backups",
        headers={
            "Host": "lume.localhost:8765",
            "X-App-Request": "1",
            "Origin": "http://lume.localhost:8765",
        },
    )
    assert ok == 200
    # Uma página de outro app local (mesmo computador, outra porta) não grava no Lume.
    other, _ = _call(
        method="POST",
        path="/api/backups",
        headers={"X-App-Request": "1", "Origin": "http://127.0.0.1:8000"},
    )
    assert other == 403


def test_service_worker_de_outro_app_recebe_um_que_se_desliga():
    # O Lume não usa service worker; um de outro app que usou esta porta é desligado.
    body: list[bytes] = []
    status, headers = _call(path="/sw.js", headers={"Service-Worker": "script"}, body_out=body)
    script = b"".join(body)
    assert status == 200
    assert headers["content-type"].startswith("text/javascript")
    assert headers["cache-control"] == "no-store"
    assert b"registration.unregister()" in script and b"skipWaiting" in script
    # Qualquer caminho: o Lume não sabe onde o outro app guardou o dele.
    status, _ = _call(path="/qualquer/worker.js", headers={"Service-Worker": "script"})
    assert status == 200
    # Sem o cabeçalho, segue normal (o app responde).
    body = []
    status, _ = _call(path="/sw.js", body_out=body)
    assert status == 200 and b"".join(body) == b"ok"


def test_icones_sempre_conferidos_com_o_servidor():
    for path in ("/favicon.ico", "/favicon.svg", "/apple-touch-icon.png"):
        _, headers = _call(path=path)
        assert headers["cache-control"] == "no-cache", path
    _, headers = _call(path="/assets/app.js")
    assert "cache-control" not in headers


def test_pagina_de_outro_app_guardada_no_navegador_nao_recebe_304():
    # O navegador guardou a página de outro app que usou esta porta e pergunta "mudou desde tal
    # data?". O Lume não pode responder pela data: o pedido chega ao app sem ela.
    seen: list[bool] = []

    async def html_app(scope, receive, send):
        seen.append(any(k == b"if-modified-since" for k, _ in scope["headers"]))
        headers = [(b"content-type", b"text/html; charset=utf-8")]
        await send({"type": "http.response.start", "status": 200, "headers": headers})
        await send({"type": "http.response.body", "body": b"<html></html>"})

    scope = {
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": [
            (b"host", b"127.0.0.1:8765"),
            (b"if-modified-since", b"Tue, 08 Dec 2026 05:00:00 GMT"),
            (b"if-none-match", b'"etag-do-outro"'),
        ],
    }
    sent = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        sent.append(message)

    asyncio.run(LocalSecurityMiddleware(html_app)(scope, receive, send))
    assert seen == [False]
    headers = {k.decode(): v.decode() for k, v in sent[0]["headers"]}
    assert headers["cache-control"] == "no-cache"  # HTML sempre conferido com o servidor


def test_docs_sem_csp():
    _, headers = _call(path="/api/docs")
    assert "content-security-policy" not in headers


def test_helpers():
    assert hostname_of("[::1]:8765") == "[::1]"
    assert hostname_of("LOCALHOST:1") == "localhost"
    assert is_same_origin("http://127.0.0.1:8765", "127.0.0.1:8765")
    assert not is_same_origin("null", "127.0.0.1:8765")
    assert not is_same_origin("https://127.0.0.1:8765", "127.0.0.1:8765")
