"""Exportar e envio por e-mail.

O backup que o app gera volta igual (valores extremos, textos difíceis, volume), o corpo das
requisições tem teto, o e-mail com anexo grande demais ou assunto com quebra de linha é recusado
antes de gastar o limite de envios, a mensagem montada de verdade (acentos, HTML, anexo) e as
contagens e somas por ano conferidas pelo SQL contra a API.
"""

from __future__ import annotations

import asyncio
import base64
import random
import re
import sqlite3
import time
from email import message_from_bytes, policy
from pathlib import Path

import pytest
from desempenho import limite
from fastapi.testclient import TestClient
from test_vault_api import LOCAL, H, create
from test_vaults import NOW, bank, category, inv, new_vault, state, tx

from app.api.security import MAX_BODY_BYTES, LocalSecurityMiddleware
from app.main import create_app
from app.services import mailer
from app.vaults import models, registry, service
from app.vaults.sessions import LOGIN_THROTTLE, MAIL_LIMIT, SESSIONS

FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "src"


@pytest.fixture(autouse=True)
def _clean():
    SESSIONS.clear()
    LOGIN_THROTTLE._failures.clear()
    MAIL_LIMIT._events.clear()
    yield
    SESSIONS.clear()


def _restore(session, data: dict, base: int) -> int:
    """O mesmo lote que o navegador manda ao restaurar um backup: troca tudo, com restore=True."""
    current = service.load_data(session)["data"]
    deletes = {k: [x["id"] for x in current[k]] for k in models.COLLECTIONS}
    # Backup de antes da v1.1.0 não traz lembretes: a coleção vem vazia.
    keep = {k: {x["id"] for x in data.get(k, [])} for k in models.COLLECTIONS}
    deletes = {k: [i for i in ids if i not in keep[k]] for k, ids in deletes.items()}
    upserts = {k: data[k] for k in models.COLLECTIONS if data.get(k)}
    payload = {"baseRevision": base, "upserts": upserts, "deletes": deletes, "restore": True}
    return service.apply_changes(session, payload)


def _edge_state() -> dict:
    """Tudo o que costuma quebrar exportação e importação, dentro do que o app aceita."""
    long_note = ('Observação; com "aspas", vírgula, ponto e vírgula e acentuação: ção ãõ ü. ' * 7)[
        :500
    ]
    return state(
        banks=[
            bank("b1", isPrimary=True, initialBalance=-models.MAX_CENTS),
            bank(
                "b2", name="Banco 🚀 Ñandú & Cia <XP>", code=None, initialBalance=models.MAX_CENTS
            ),
        ],
        categories=[
            category(),
            category("c2", "income", nameKey="salary"),
            category("c3", nameKey=None, name="=SOMA(A1:A9)", icon="tag"),
        ],
        transactions=[
            tx("t-min", date="1900-01-01", amount=1),
            tx("t-max", date="2199-12-31", amount=models.MAX_CENTS, bankId="b2"),
            tx(
                "t-leap", date="2024-02-29", counterparty="Café ☕ “Colombo” — 東京", note=long_note
            ),
            tx(
                "t-csv", categoryId="c3", counterparty="+55 51 9999-0000", note="@cmd|' /C calc'!A0"
            ),
            tx("t-inc", kind="income", categoryId="c2", paymentMethod=None, counterparty="X" * 120),
        ],
        investments=[
            inv(
                "i-btc",
                type="crypto",
                asset="BTC",
                quantity=0.00000001,
                unitPrice=1,
                fees=0,
                amount=1,
            ),
            inv(
                "i-big",
                asset="PETR4",
                quantity=999_999_999.5,
                unitPrice=1,
                fees=0,
                amount=1_000_000_000,
            ),
            inv(
                "i-earn",
                operation="earning",
                type="fii",
                asset="HGLG11",
                quantity=None,
                unitPrice=None,
                fees=None,
                amount=12345,
                earningKind="fii_income",
                taxWithheld=0,
            ),
        ],
    )


def _strip_none(items: list[dict]) -> list[dict]:
    return [{k: v for k, v in x.items() if v is not None} for x in items]


def test_backup_com_valores_extremos_volta_igual():
    """Criar um cofre com os dados de um backup e ler de volta: nada muda, nem um centavo."""
    data = _edge_state()
    session = new_vault(data=data)
    loaded = service.load_data(session)["data"]
    for key in ("banks", "categories", "transactions", "investments"):
        got = sorted(loaded[key], key=lambda x: x["id"])
        want = sorted(_strip_none(data[key]), key=lambda x: x["id"])
        assert got == want, key


def test_restaurar_backup_por_cima_de_outros_dados_volta_igual():
    """O backup exportado de um cofre, restaurado em outro com dados diferentes, fica idêntico."""
    original = service.load_data(new_vault(data=_edge_state()))["data"]
    other = new_vault(name="Outro", email="outro@example.com")
    rev = service.load_data(other)["revision"]
    _restore(other, original, rev)
    restored = service.load_data(other)["data"]
    for key in models.COLLECTIONS:
        assert sorted(restored[key], key=lambda x: x["id"]) == sorted(
            original[key], key=lambda x: x["id"]
        ), key


def test_backup_grande_restaura_e_abre_rapido():
    """100 mil lançamentos: o tamanho de um uso pesado de muitos anos."""
    banks = [bank("b1", isPrimary=True), bank("b2", name="XP", isPrimary=False)]
    many = [
        tx(
            f"t{i:06d}",
            amount=100 + i,
            date=f"{2000 + i % 27}-{1 + i % 12:02d}-{1 + i % 28:02d}",
            bankId="b1" if i % 3 else "b2",
            counterparty=f"Loja {i % 700}",
            createdAt=NOW,
        )
        for i in range(100_000)
    ]
    session = new_vault(data=state(banks=banks, transactions=[], investments=[]))
    started = time.perf_counter()
    _restore(session, state(banks=banks, transactions=many, investments=[]), 1)
    saved = time.perf_counter() - started
    started = time.perf_counter()
    loaded = service.load_data(session)["data"]["transactions"]
    opened = time.perf_counter() - started
    print(f"\n  100 mil lançamentos: restaurar {saved * 1000:.0f} ms, abrir {opened * 1000:.0f} ms")
    assert len(loaded) == 100_000
    assert sum(x["amount"] for x in loaded) == sum(x["amount"] for x in many)
    assert saved < limite(20) and opened < limite(3)


# ---------------------------------------------------------------- e-mail


def test_limite_de_anexo_igual_ao_do_navegador():
    source = (FRONTEND / "app" / "mail.ts").read_text(encoding="utf-8")
    match = re.search(r"MAIL_MAX_BYTES = (\d+) \* 1024 \* 1024", source)
    assert match, "MAIL_MAX_BYTES não encontrado em mail.ts"
    assert int(match.group(1)) * 1024 * 1024 == mailer.MAX_ATTACHMENTS_BYTES


def test_teto_do_corpo_cabe_o_maior_backup_aceito_pelo_navegador():
    source = (FRONTEND / "data" / "backup.ts").read_text(encoding="utf-8")
    match = re.search(r"BACKUP_MAX_BYTES = (\d+) \* 1024 \* 1024", source)
    assert match
    assert int(match.group(1)) * 1024 * 1024 <= MAX_BODY_BYTES


@pytest.fixture
def client():
    with TestClient(create_app(), base_url=LOCAL) as c:
        yield c


def _setup_mail(client, monkeypatch):
    create(client)
    resp = client.put(
        "/api/account/mail",
        headers=H,
        json={"provider": "gmail", "username": "maria@gmail.com", "password": "app-pass"},
    )
    assert resp.status_code == 200
    sent = []
    monkeypatch.setattr("app.services.mailer.send", lambda config, outgoing: sent.append(outgoing))
    return sent


def _attachment(size: int, name="lume-backup.json") -> dict:
    return {
        "filename": name,
        "contentType": "application/json",
        "data": base64.b64encode(b"x" * size).decode(),
    }


def test_anexo_grande_demais_recusado_antes_de_decodificar(client, monkeypatch):
    sent = _setup_mail(client, monkeypatch)
    big = mailer.MAX_ATTACHMENTS_BYTES + 3
    resp = client.post(
        "/api/mail/send",
        headers=H,
        json={"subject": "B", "text": "t", "attachments": [_attachment(big)]},
    )
    assert resp.status_code == 413
    assert resp.json()["detail"]["code"] == "mail-too-big"
    assert "15 MB" in resp.json()["detail"]["message"]
    assert sent == []


def test_varios_anexos_somados_passam_do_limite(client, monkeypatch):
    sent = _setup_mail(client, monkeypatch)
    half = mailer.MAX_ATTACHMENTS_BYTES // 2 + 1024
    files = [_attachment(half, "a.csv"), _attachment(half, "b.csv")]
    resp = client.post(
        "/api/mail/send", headers=H, json={"subject": "B", "text": "t", "attachments": files}
    )
    assert resp.status_code == 413
    assert sent == []


def test_anexo_no_limite_passa_e_recusa_nao_gasta_tentativas(client, monkeypatch):
    sent = _setup_mail(client, monkeypatch)
    big = [_attachment(mailer.MAX_ATTACHMENTS_BYTES + 3)]
    for _ in range(25):  # mais que o limite de envios (20): recusado cedo, não conta tentativa
        client.post(
            "/api/mail/send", headers=H, json={"subject": "B", "text": "t", "attachments": big}
        )
    ok = [_attachment(mailer.MAX_ATTACHMENTS_BYTES)]
    resp = client.post(
        "/api/mail/send", headers=H, json={"subject": "B", "text": "t", "attachments": ok}
    )
    assert resp.status_code == 200, resp.text
    assert len(sent[0].attachments[0].data) == mailer.MAX_ATTACHMENTS_BYTES


def test_anexo_absurdo_nem_e_aceito(client, monkeypatch):
    _setup_mail(client, monkeypatch)
    huge = "A" * (4 * mailer.MAX_ATTACHMENTS_BYTES)
    body = {"subject": "B", "text": "t", "attachments": [{"filename": "x", "data": huge}]}
    resp = client.post("/api/mail/send", headers=H, json=body)
    assert resp.status_code == 422


# ---------------------------------------------------------------- teto do corpo


async def _ok_app(scope, receive, send):
    await send({"type": "http.response.start", "status": 200, "headers": []})
    await send({"type": "http.response.body", "body": b"ok"})


def _post(length: str) -> int:
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/vault/changes",
        "headers": [
            (b"host", b"127.0.0.1:8765"),
            (b"x-app-request", b"1"),
            (b"content-length", length.encode()),
        ],
    }
    sent = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        sent.append(message)

    asyncio.run(LocalSecurityMiddleware(_ok_app)(scope, receive, send))
    return sent[0]["status"]


def test_corpo_acima_do_teto_e_recusado_sem_ler():
    assert _post(str(MAX_BODY_BYTES + 1)) == 413
    assert _post(str(MAX_BODY_BYTES)) == 200
    assert _post("abc") == 200  # cabeçalho estranho: o servidor HTTP é quem recusa


def _setup_built_mail(client, monkeypatch) -> list:
    create(client)
    resp = client.put(
        "/api/account/mail",
        headers=H,
        json={"provider": "gmail", "username": "maria@gmail.com", "password": "app-pass"},
    )
    assert resp.status_code == 200
    sent: list = []

    def fake_send(config, outgoing):
        # Monta a mensagem como no envio de verdade: é aí que um cabeçalho ruim falhava.
        sent.append(mailer.build_message(config, outgoing))

    monkeypatch.setattr("app.services.mailer.send", fake_send)
    return sent


# ---------------------------------------------------------------- assunto


def test_assunto_com_quebra_de_linha_recusado_antes_sem_gastar_tentativa(client, monkeypatch):
    sent = _setup_built_mail(client, monkeypatch)
    for subject in ("Lume\r\nBcc: intruso@example.com", "Lume\nX: y", "Lume\x00", "Lume\x7f"):
        for _ in range(6):  # 24 tentativas, mais que o limite de envios (20)
            resp = client.post("/api/mail/send", headers=H, json={"subject": subject, "text": "t"})
            assert resp.status_code == 422, (repr(subject), resp.status_code)
    assert sent == []
    resp = client.post(
        "/api/mail/send", headers=H, json={"subject": "Lume: tudo certo", "text": "t"}
    )
    assert resp.status_code == 200, resp.text


def test_mensagem_montada_de_verdade_com_acentos_html_e_anexo(client, monkeypatch):
    sent = _setup_built_mail(client, monkeypatch)
    csv = "\ufeffData;Valor\r\n05/01/2026;5000,00\r\n".encode()
    body = {
        "subject": "Lume: Pacote para o contador (ano-calendário 2026)",
        "text": "Segue em anexo: Pacote para o contador (ano-calendário 2026).",
        "html": "<p>Relatório <b>anual</b> 2026</p>",
        "attachments": [
            {
                "filename": "lume-lancamentos-2026.csv",
                "contentType": "text/csv",
                "data": base64.b64encode(csv).decode(),
            }
        ],
    }
    resp = client.post("/api/mail/send", headers=H, json=body)
    assert resp.status_code == 200, resp.text
    raw = sent[0].as_bytes()
    message = message_from_bytes(raw, policy=policy.default)
    assert message["Subject"] == body["subject"]
    assert "Bcc" not in message
    parts = list(message.iter_attachments())
    assert [p.get_filename() for p in parts] == ["lume-lancamentos-2026.csv"]
    assert parts[0].get_content_type() == "text/csv"
    assert parts[0].get_payload(decode=True) == csv
    html = message.get_body(("html",))
    assert html is not None and "Relatório <b>anual</b> 2026" in html.get_content()


# ---------------------------------------------------------------- veracidade


def test_contagens_e_somas_por_ano_no_sqlite_iguais_as_da_api():
    rnd = random.Random(108)  # noqa: S311 (dados de teste, não segredo)
    txs = []
    for i in range(2000):
        income = rnd.random() < 0.2
        year = rnd.choice([2019, 2025, 2026, 2027])
        item = tx(
            f"t{i}",
            kind="income" if income else "expense",
            categoryId="salario" if income else "mercado",
            amount=rnd.randint(1, 5_000_000),
            date=f"{year}-{rnd.randint(1, 12):02d}-{rnd.randint(1, 28):02d}",
        )
        if income:
            del item["paymentMethod"]
        txs.append(item)
    invs = [
        inv(f"i{i}", date=f"{rnd.choice([2020, 2026])}-{rnd.randint(1, 12):02d}-10")
        for i in range(300)
    ]
    session = new_vault(
        data=state(
            banks=[bank("b1", isPrimary=True)],
            categories=[
                category("mercado", nameKey="groceries", icon="cart"),
                category("salario", "income", nameKey="salary", icon="briefcase"),
            ],
            transactions=txs,
            investments=invs,
            reports=[],
        )
    )
    data = service.load_data(session)["data"]
    conn = sqlite3.connect(registry.path_for(session.vault_id))
    try:
        sql_tx = conn.execute(
            "SELECT substr(date, 1, 4), kind, COUNT(*), SUM(amount) FROM transactions GROUP BY 1, 2"
        ).fetchall()
        sql_inv = conn.execute(
            "SELECT substr(date, 1, 4), COUNT(*), SUM(amount) FROM investments GROUP BY 1"
        ).fetchall()
    finally:
        conn.close()
    api_tx: dict[tuple[str, str], list[int]] = {}
    for t in data["transactions"]:
        acc = api_tx.setdefault((t["date"][:4], t["kind"]), [0, 0])
        acc[0] += 1
        acc[1] += t["amount"]
    api_inv: dict[str, list[int]] = {}
    for i in data["investments"]:
        acc = api_inv.setdefault(i["date"][:4], [0, 0])
        acc[0] += 1
        acc[1] += i["amount"]
    assert {(y, k): [c, s] for y, k, c, s in sql_tx} == api_tx
    assert {y: [c, s] for y, c, s in sql_inv} == api_inv
    assert sum(c for _, _, c, _ in sql_tx) == 2000
