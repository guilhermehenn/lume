"""Tela Início: cotações, notícias e a leitura do cofre que alimenta saldos e resumo do mês.

Na busca de cotações e notícias: redirecionamento só para endereços da lista, tempo total de uma
busca (também contra servidor lento), quem tem dado guardado não espera a busca de outra
requisição, "Atualizar" só vale vindo do app e DOCTYPE em qualquer ponto do RSS. Os números da
tela conferidos pelo SQL contra a API.
"""

from __future__ import annotations

import json
import random
import sqlite3
import threading
import time
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from desempenho import limite
from test_vaults import PASSWORD, bank, category, inv, new_vault, state, tx

from app.services import market, news, remote
from app.vaults import registry, service, store
from app.vaults.sessions import LOGIN_THROTTLE, SESSIONS

QUOTES = {
    "USDBRL": {"bid": "5.4321", "pctChange": "-0.35", "timestamp": "1795200000"},
    "EURBRL": {"bid": "6.1000", "pctChange": "0.10", "timestamp": "1795200000"},
}
SELIC = [{"data": "19/11/2026", "valor": "14.25"}]
CDI = [{"data": "19/11/2026", "valor": "14.15"}]
IPCA = [{"data": f"01/{m:02d}/2026", "valor": "0.40"} for m in range(1, 13)]
RSS = """<?xml version="1.0"?><rss version="2.0"><channel>
<item><title>Notícia certa</title><link>https://www.infomoney.com.br/a/</link>
<pubDate>Fri, 20 Nov 2026 13:05:00 -0300</pubDate></item>
<item><title>Notícia do futuro</title><link>https://www.infomoney.com.br/b/</link>
<pubDate>Fri, 20 Nov 2026 23:59:00 -0300</pubDate></item>
</channel></rss>""".encode()


@pytest.fixture(autouse=True)
def _fresh_caches():
    market.reset_cache()
    news.reset_cache()
    yield
    market.reset_cache()
    news.reset_cache()


class Clock:
    def __init__(self, now: float = 1_000_000.0):
        self.now = now

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock(monkeypatch):
    fake = Clock()
    monkeypatch.setattr(market._cache, "clock", fake)
    monkeypatch.setattr(news._cache, "clock", fake)
    return fake


def online(calls: list[str] | None = None, delay: float = 0.0, quotes=QUOTES):
    responses = {"awesomeapi": quotes, "sgs.432": SELIC, "sgs.4389": CDI, "sgs.433": IPCA}

    def fetch(url):
        if calls is not None:
            calls.append(url)
        if delay:
            time.sleep(delay)
        for key, value in responses.items():
            if key in url:
                return value
        raise remote.RemoteError(url)

    return fetch


def offline(calls: list[str]):
    def fetch(url, **_kwargs):
        calls.append(url)
        raise remote.RemoteError("sem internet")

    return fetch


# ---------------------------------------------------------------- mercado


def test_varias_abas_ao_mesmo_tempo_fazem_uma_busca_so(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(remote, "fetch_json", online(calls, delay=0.2))
    results: list[dict] = []
    threads = [
        threading.Thread(target=lambda: results.append(market.get_market())) for _ in range(8)
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(results) == 8
    assert sum("awesomeapi" in url for url in calls) == 1
    assert all(r["quotes"][0]["value"] == pytest.approx(5.4321) for r in results)


def test_sem_internet_nao_insiste_a_cada_pedido(monkeypatch, clock):
    monkeypatch.setattr(remote, "fetch_json", online())
    market.get_market()
    clock.now += market.CACHE_TTL_SECONDS + 1  # venceu

    calls: list[str] = []
    monkeypatch.setattr(remote, "fetch_json", offline(calls))
    first = market.get_market()
    tried = len(calls)
    assert tried > 0 and first["stale"] is True
    assert all(q["stale"] for q in first["quotes"])

    # Pedidos seguidos (outras abas, o minuto seguinte) voltam na hora com o último dado.
    for _ in range(5):
        again = market.get_market()
        assert again["quotes"][0]["value"] == pytest.approx(5.4321)
    assert len(calls) == tried

    clock.now += market.RETRY_AFTER_FAILURE_SECONDS
    market.get_market()
    assert len(calls) == tried * 2


def test_sem_internet_e_sem_cache_responde_rapido_da_segunda_vez(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(remote, "fetch_json", offline(calls))
    first = market.get_market()
    second = market.get_market()
    assert first["quotes"] == second["quotes"] == []
    assert second["errors"] and second["stale"] is True
    assert len(calls) == 4  # 1 de cotações + 3 indicadores, só na primeira


def test_atualizar_a_toda_hora_respeita_o_intervalo_minimo(monkeypatch, clock):
    calls: list[str] = []
    monkeypatch.setattr(remote, "fetch_json", online(calls))
    market.get_market()
    for _ in range(5):
        market.get_market(force=True)
    assert len(calls) == 4
    clock.now += market.MIN_FORCED_REFRESH_SECONDS
    market.get_market(force=True)
    assert len(calls) == 8


@pytest.mark.parametrize("bad", ["NaN", "nan", "inf", "-Infinity", "1e999", "0", "-5"])
def test_cotacao_invalida_e_ignorada_e_a_resposta_continua_json_valido(monkeypatch, bad):
    quotes = {**QUOTES, "USDBRL": {**QUOTES["USDBRL"], "bid": bad}}
    monkeypatch.setattr(remote, "fetch_json", online(quotes=quotes))
    result = market.get_market()
    assert [q["id"] for q in result["quotes"]] == ["EUR"]
    json.dumps(result, allow_nan=False)


def test_indicador_com_nan_vira_falha_parcial(monkeypatch):
    def fetch(url):
        if "sgs.432" in url:
            return [{"data": "19/11/2026", "valor": "NaN"}]
        return online()(url)

    monkeypatch.setattr(remote, "fetch_json", fetch)
    result = market.get_market()
    assert "SELIC" not in [i["id"] for i in result["indicators"]]
    assert any(e.startswith("selic") for e in result["errors"])
    json.dumps(result, allow_nan=False)


def test_cache_gravado_no_futuro_vence(monkeypatch, clock, isolated_settings):
    monkeypatch.setattr(remote, "fetch_json", online())
    market.get_market()
    path = isolated_settings / "cache" / "market.json"
    saved = json.loads(path.read_text(encoding="utf-8"))
    saved["stored_at"] = clock.now + 30 * 86400  # relógio do computador voltou um mês
    path.write_text(json.dumps(saved), encoding="utf-8")

    fresh = remote.TimedCache("market", market.CACHE_TTL_SECONDS, clock=clock)
    assert fresh.get() is not None
    assert fresh.is_fresh() is False


@pytest.mark.parametrize(
    "content",
    ["", "{", "[]", '{"value": [], "stored_at": 1}', '{"value": {}, "stored_at": "NaN"}'],
)
def test_cache_em_disco_estragado_e_ignorado(isolated_settings, content):
    path = isolated_settings / "cache" / "market.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    cache = remote.TimedCache("market", 60)
    assert cache.get() is None
    assert cache.is_fresh() is False


def test_gravacao_do_cache_nao_deixa_temporarios(monkeypatch, isolated_settings):
    monkeypatch.setattr(remote, "fetch_json", online())
    market.get_market()
    files = sorted(p.name for p in (isolated_settings / "cache").iterdir())
    assert files == ["market.json"]


def test_endpoint_sem_internet_responde_json_valido(monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import create_app

    calls: list[str] = []
    monkeypatch.setattr(remote, "fetch_json", offline(calls))
    monkeypatch.setattr(remote, "fetch_bytes", offline(calls))
    with TestClient(create_app(), base_url="http://127.0.0.1:8765") as client:
        body = client.get("/api/market").json()
        assert body["quotes"] == [] and body["indicators"] == [] and body["stale"] is True
        started = time.perf_counter()
        assert client.get("/api/market").status_code == 200
        assert client.get("/api/news").json()["items"] == []
        assert time.perf_counter() - started < 2


# ---------------------------------------------------------------- notícias


def test_noticia_com_data_no_futuro_fica_com_a_hora_da_busca():
    now = datetime(2026, 11, 20, 17, 0, tzinfo=UTC)  # 14:00 em Brasília
    items = {i["title"]: i for i in news.parse_rss(RSS, "InfoMoney", now=now)}
    assert items["Notícia certa"]["published_at"] == "2026-11-20T16:05:00+00:00"
    assert items["Notícia do futuro"]["published_at"] == now.isoformat(timespec="seconds")


def test_noticias_varias_abas_uma_busca_e_sem_internet_espera(monkeypatch, clock):
    calls: list[str] = []

    def fetch(url, **_kwargs):
        calls.append(url)
        time.sleep(0.1)
        return RSS

    monkeypatch.setattr(remote, "fetch_bytes", fetch)
    threads = [threading.Thread(target=news.get_news) for _ in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(calls) == len(news.FEEDS)

    clock.now += news.CACHE_TTL_SECONDS + 1
    failed: list[str] = []
    monkeypatch.setattr(remote, "fetch_bytes", offline(failed))
    assert news.get_news()["stale"] is True
    assert news.get_news()["items"]
    assert len(failed) == len(news.FEEDS)


# ---------------------------------------------------------------- leitura do cofre


def test_leitura_e_um_retrato_de_um_instante_so():
    """Uma gravação no meio da leitura não aparece pela metade."""
    session = new_vault(data=state())
    original = store.read_state

    # Gravação real pela API do serviço, disparada no meio da leitura.
    def read_with_service_write(conn):
        service.apply_changes(
            session,
            {
                "baseRevision": 1,
                "upserts": {
                    "banks": [bank("b2", name="Itaú")],
                    "transactions": [tx("t2", bankId="b2")],
                },
            },
        )
        return original(conn)

    store.read_state = read_with_service_write
    try:
        payload = service.load_data(session)
    finally:
        store.read_state = original
    data = payload["data"]
    assert payload["revision"] == 1
    assert {b["id"] for b in data["banks"]} == {"b1"}
    assert {t["id"] for t in data["transactions"]} == {"t1"}
    # E a próxima leitura vê tudo junto, com a revisão nova.
    after = service.load_data(session)
    assert after["revision"] == 2
    assert {t["bankId"] for t in after["data"]["transactions"]} <= {
        b["id"] for b in after["data"]["banks"]
    }


def test_leitura_mantem_tipos_e_omite_vazios():
    report = {
        "id": "r1",
        "name": "Mercado",
        "groupBy": "month",
        "createdAt": "2026-01-01T00:00:00Z",
        "filters": {"kinds": ["expense"], "categoryIds": ["c1"], "bankIds": []},
    }
    data = state(
        banks=[bank(isPrimary=True)],
        investments=[inv(type="cdb", asset="CDB Nu", dailyLiquidity=True, quantity=None)],
        reports=[report],
    )
    data["investments"][0].pop("quantity")
    data["investments"][0].pop("unitPrice")
    data["investments"][0].pop("fees")
    session = new_vault(data=data)
    loaded = service.load_data(session)["data"]
    assert loaded["banks"][0]["isPrimary"] is True
    assert loaded["investments"][0]["dailyLiquidity"] is True
    assert "quantity" not in loaded["investments"][0]
    assert "note" not in loaded["transactions"][0]
    assert loaded["reports"][0]["filters"]["kinds"] == ["expense"]


def test_abrir_cofre_com_100_mil_lancamentos():
    session = new_vault(data=state(transactions=[tx(f"t{i}") for i in range(100_000)]))
    best = float("inf")
    for _ in range(3):
        started = time.perf_counter()
        payload = service.load_data(session)
        best = min(best, time.perf_counter() - started)
    assert len(payload["data"]["transactions"]) == 100_000
    print(f"\n  abrir cofre com 100 mil lançamentos: {best * 1000:.0f} ms")
    assert best < limite(1.5)


NOW = "2026-01-01T00:00:00Z"


@pytest.fixture(autouse=True)
def _clean():
    market.reset_cache()
    news.reset_cache()
    SESSIONS.clear()
    LOGIN_THROTTLE._failures.clear()
    yield
    market.reset_cache()
    news.reset_cache()
    SESSIONS.clear()


# ---------------------------------------------------------------- servidor de mentira


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):  # silencioso
        pass

    def do_GET(self):  # noqa: N802 - nome da biblioteca
        if self.path == "/a/ok":
            body = b'{"ok": true}'
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.path == "/a/to-allowed":
            self.send_response(302)
            self.send_header("Location", "/a/ok")
            self.end_headers()
        elif self.path == "/a/to-outside":
            self.send_response(302)
            self.send_header("Location", f"http://127.0.0.1:{self.server.server_port}/segredo")
            self.end_headers()
        elif self.path == "/a/drip":
            # Um byte de cada vez: cada leitura chega antes do limite por leitura, mas o total não.
            self.send_response(200)
            self.end_headers()
            try:
                for _ in range(60):
                    self.wfile.write(b"x")
                    self.wfile.flush()
                    time.sleep(0.05)
            except OSError:
                pass
        elif self.path == "/a/big":
            body = b"y" * 5000
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(404)
            self.end_headers()


@pytest.fixture
def local_site(monkeypatch):
    """Um site "da lista" em 127.0.0.1: só o caminho /a/ é permitido."""
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    allowed = f"http://127.0.0.1:{server.server_port}/a/"
    monkeypatch.setattr(remote, "ALLOWED_PREFIXES", (allowed,))
    yield allowed
    server.shutdown()
    server.server_close()


def test_redirecionamento_dentro_da_lista_e_seguido(local_site):
    assert remote.fetch_bytes(local_site + "to-allowed") == b'{"ok": true}'


def test_redirecionamento_para_fora_da_lista_e_recusado(local_site):
    with pytest.raises(remote.RemoteError, match="redirecionamento recusado"):
        remote.fetch_bytes(local_site + "to-outside")


def test_servidor_que_manda_um_byte_de_cada_vez_para_no_tempo_total(local_site):
    began = time.monotonic()
    with pytest.raises(remote.RemoteError, match="demorou demais"):
        remote.fetch_bytes(local_site + "drip", timeout=2, total=0.4)
    assert time.monotonic() - began < 2  # e não os 3 s que o servidor levaria


def test_resposta_grande_demais_e_recusada_sem_ler_tudo(local_site):
    with pytest.raises(remote.RemoteError, match="grande demais"):
        remote.fetch_bytes(local_site + "big", max_bytes=1000)
    assert len(remote.fetch_bytes(local_site + "big", max_bytes=5000)) == 5000


# ---------------------------------------------------------------- busca em andamento


def _seed_stale_market(monkeypatch):
    """Cache com um valor antigo (vencido) e uma busca nova que leva 1,5 s."""
    market._cache.set(
        {
            "updated_at": "2026-01-01T00:00:00+00:00",
            "stale": False,
            "quotes": [{"id": "USD", "value": 5.0}],
            "indicators": [],
            "sources": [],
            "errors": [],
        }
    )
    market._cache._stored_at -= market.CACHE_TTL_SECONDS + 5

    def slow(_url):
        time.sleep(1.5)
        raise remote.RemoteError("lenta")

    monkeypatch.setattr(remote, "fetch_json", slow)


def test_com_dado_guardado_nao_espera_a_busca_de_outra_requisicao(monkeypatch):
    _seed_stale_market(monkeypatch)
    first = threading.Thread(target=market.get_market)
    first.start()
    time.sleep(0.2)  # a primeira está buscando, com a trava
    began = time.monotonic()
    answer = market.get_market()
    waited = time.monotonic() - began
    first.join(5)
    assert waited < 0.3
    assert answer["quotes"][0]["value"] == 5.0


def test_sem_nada_guardado_espera_a_busca_em_andamento(monkeypatch):
    calls: list[str] = []

    def slow_ok(url):
        calls.append(url)
        time.sleep(0.3)
        if "awesomeapi" in url:
            return {"USDBRL": {"bid": "5.5", "pctChange": "0", "timestamp": "1795200000"}}
        raise remote.RemoteError("sem indicador")

    monkeypatch.setattr(remote, "fetch_json", slow_ok)
    results: list[dict] = []
    threads = [
        threading.Thread(target=lambda: results.append(market.get_market())) for _ in range(4)
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join(5)
    assert [r["quotes"][0]["value"] for r in results] == [5.5] * 4
    assert sum("awesomeapi" in url for url in calls) == 1


def test_noticias_com_dado_guardado_nao_esperam(monkeypatch):
    news._cache.set(
        {
            "updated_at": "2026-01-01T00:00:00+00:00",
            "stale": False,
            "items": [
                {"title": "Velha", "link": "https://x/", "source": "X", "published_at": None}
            ],
            "errors": [],
        }
    )
    news._cache._stored_at -= news.CACHE_TTL_SECONDS + 5

    def slow(_url):
        time.sleep(1.5)
        raise remote.RemoteError("lenta")

    monkeypatch.setattr(remote, "fetch_bytes", slow)
    first = threading.Thread(target=news.get_news)
    first.start()
    time.sleep(0.2)
    began = time.monotonic()
    answer = news.get_news()
    assert time.monotonic() - began < 0.3
    first.join(5)
    assert answer["items"][0]["title"] == "Velha"


# ---------------------------------------------------------------- RSS


def test_doctype_depois_de_um_comentario_longo_tambem_e_recusado():
    padding = b"<!-- " + b"a" * 6000 + b" -->"
    xml = (
        b'<?xml version="1.0"?>'
        + padding
        + b'<!DOCTYPE rss SYSTEM "http://x/rss.dtd"><rss><channel></channel></rss>'
    )
    with pytest.raises(ValueError, match="DTD"):
        news.parse_rss(xml, "X")


# ---------------------------------------------------------------- Atualizar só pelo app


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app(), base_url="http://127.0.0.1:8765") as test_client:
        yield test_client


@pytest.mark.parametrize(
    "path, module, name", [("/api/market", market, "get_market"), ("/api/news", news, "get_news")]
)
def test_atualizar_so_vale_vindo_do_app(client, monkeypatch, path, module, name):
    seen: list[bool] = []
    monkeypatch.setattr(module, name, lambda *, force=False: seen.append(force) or {"ok": True})
    assert client.get(f"{path}?refresh=true").status_code == 200  # outro site (sem o cabeçalho)
    assert client.get(f"{path}?refresh=true", headers={"X-App-Request": "1"}).status_code == 200
    assert client.get(path, headers={"X-App-Request": "1"}).status_code == 200
    assert seen == [False, True, False]


# ---------------------------------------------------------------- veracidade dos números


def _random_state(today: date, n: int = 4000) -> dict:
    rng = random.Random(42)  # noqa: S311 - dados de teste, não segredo
    banks = [
        bank(f"b{i}", name=f"Banco {i}", initialBalance=rng.randint(-50_000, 900_000))
        for i in range(4)
    ]
    banks[0]["isPrimary"] = True
    categories = [category("ce", "expense"), category("ci", "income", nameKey="salary")]
    transactions, investments = [], []
    for i in range(n):
        day = today + timedelta(days=rng.randint(-400, 60))  # passado e futuro
        kind = rng.choice(("expense", "income"))
        transactions.append(
            {
                "id": f"t{i}",
                "kind": kind,
                "amount": rng.randint(1, 5_000_000),
                "date": day.isoformat(),
                "bankId": f"b{rng.randint(0, 3)}",
                "categoryId": "ce" if kind == "expense" else "ci",
                "counterparty": "Loja",
                **({"paymentMethod": "pix"} if kind == "expense" else {}),
                "createdAt": NOW,
                "updatedAt": NOW,
            }
        )
    for i in range(n // 4):
        day = today + timedelta(days=rng.randint(-400, 60))
        operation = rng.choice(("contribution", "redemption", "earning"))
        investments.append(
            {
                "id": f"i{i}",
                "operation": operation,
                "type": "cdb",
                "amount": rng.randint(1, 9_000_000),
                "date": day.isoformat(),
                "bankId": f"b{rng.randint(0, 3)}",
                "asset": "CDB Banco",
                "createdAt": NOW,
                "updatedAt": NOW,
                **({"earningKind": "interest"} if operation == "earning" else {}),
            }
        )
    return {
        "version": 1,
        "banks": banks,
        "categories": categories,
        "transactions": transactions,
        "investments": investments,
        "reports": [],
    }


def test_numeros_do_inicio_sao_os_do_arquivo():
    """Saldo de hoje por banco, previsto e resumo do mês: calculados sobre o que a API entrega e
    conferidos com SQL direto no arquivo. Os valores são inteiros (centavos) dos dois lados."""
    today = date(2026, 11, 29)
    month_start, month_end = today.replace(day=1).isoformat(), date(2026, 11, 30).isoformat()
    session, _ = service.create(
        name="Veracidade",
        first_name="Ana",
        last_name="",
        email="ana@example.com",
        password=PASSWORD,
        data=_random_state(today),
        settings=None,
    )
    data = service.load_data(session)["data"]
    iso = today.isoformat()

    # Como o Início calcula (selectors.ts), sobre o JSON da API.
    by_bank: dict[str, int] = {b["id"]: b["initialBalance"] for b in data["banks"]}
    future = 0
    for t in data["transactions"]:
        value = t["amount"] if t["kind"] == "income" else -t["amount"]
        if t["date"] > iso:
            future += value
        else:
            by_bank[t["bankId"]] += value
    for i in data["investments"]:
        value = -i["amount"] if i["operation"] == "contribution" else i["amount"]
        if i["date"] > iso:
            future += value
        else:
            by_bank[i["bankId"]] += value
    month = defaultdict(int)
    for t in data["transactions"]:
        if month_start <= t["date"] <= month_end:
            month[t["kind"]] += t["amount"]
    for i in data["investments"]:
        if month_start <= i["date"] <= month_end:
            month[i["operation"]] += i["amount"]

    # Direto no SQLite, sem passar pelo código do Lume (textos fixos montam as somas).
    tx_value = "CASE WHEN kind = 'income' THEN amount ELSE -amount END"
    inv_value = "CASE WHEN operation = 'contribution' THEN -amount ELSE amount END"
    conn = sqlite3.connect(registry.path_for(session.vault_id))
    try:
        sql_bank = dict(conn.execute("SELECT id, initial_balance FROM banks"))
        for bank_id, delta in conn.execute(
            f"SELECT bank_id, SUM({tx_value}) FROM transactions WHERE date <= ? GROUP BY bank_id",  # noqa: S608
            (iso,),
        ):
            sql_bank[bank_id] += delta
        for bank_id, delta in conn.execute(
            f"SELECT bank_id, SUM({inv_value}) FROM investments WHERE date <= ? GROUP BY bank_id",  # noqa: S608
            (iso,),
        ):
            sql_bank[bank_id] += delta
        sql_future = conn.execute(
            f"SELECT (SELECT COALESCE(SUM({tx_value}), 0) FROM transactions WHERE date > ?1)"  # noqa: S608
            f" + (SELECT COALESCE(SUM({inv_value}), 0) FROM investments WHERE date > ?1)",
            (iso,),
        ).fetchone()[0]
        sql_month = dict(
            conn.execute(
                "SELECT kind, SUM(amount) FROM transactions"
                " WHERE date BETWEEN ? AND ? GROUP BY kind",
                (month_start, month_end),
            )
        )
        sql_contrib = conn.execute(
            "SELECT COALESCE(SUM(amount), 0) FROM investments"
            " WHERE operation = 'contribution' AND date BETWEEN ? AND ?",
            (month_start, month_end),
        ).fetchone()[0]
        types = {
            row[0]
            for row in conn.execute(
                "SELECT DISTINCT typeof(amount) FROM transactions"
                " UNION SELECT DISTINCT typeof(amount) FROM investments"
            )
        }
    finally:
        conn.close()

    assert by_bank == sql_bank
    assert sum(by_bank.values()) + future == sum(sql_bank.values()) + sql_future
    assert future == sql_future and future != 0  # há lançamentos futuros de verdade no teste
    assert month["income"] == sql_month["income"] and month["expense"] == sql_month["expense"]
    assert month["contribution"] == sql_contrib
    assert types == {"integer"}
    assert all(isinstance(t["amount"], int) for t in data["transactions"])


def test_um_banco_principal_so_e_lancamento_sem_banco_e_recusado():
    """O Início soma por banco: o arquivo não aceita dois principais nem lançamento órfão."""
    session, _ = service.create(
        name="Regras",
        first_name="Ana",
        last_name="",
        email="ana@example.com",
        password=PASSWORD,
        data={
            "version": 1,
            "banks": [bank("b1", isPrimary=True), bank("b2", name="Inter")],
            "categories": [category()],
            "transactions": [],
            "investments": [],
            "reports": [],
        },
        settings=None,
    )
    path = registry.path_for(session.vault_id)
    insert = (
        "INSERT INTO transactions"
        " (id, kind, amount, date, bank_id, category_id, created_at, updated_at)"
        " VALUES (?, 'expense', ?, '2026-11-29', ?, 'c1', ?, ?)"
    )
    with store.connect(path) as conn:
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("UPDATE banks SET is_primary = 1 WHERE id = 'b2'")
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(insert, ("x", 100, "nao-existe", NOW, NOW))  # banco que não existe
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(insert, ("y", 0, "b1", NOW, NOW))  # valor zero
