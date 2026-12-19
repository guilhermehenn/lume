"""Lançamentos, pelo serviço, pela API e por SQL direto.

O que a lista mostra é o que está no arquivo, e o arquivo não aceita ambiguidade. O que é gravado
volta igual (acentos, emojis, quebras de linha), os limites (com os mesmos tetos do navegador), um
lançamento inválido não grava nada, o "Desfazer" de uma exclusão, uma falha de disco no meio da
gravação não deixa nada pela metade (503) e o tempo de cada gravação num cofre grande.
"""

from __future__ import annotations

import re
import sqlite3
import statistics
import time
from pathlib import Path

import pytest
from desempenho import limite
from pydantic import ValidationError
from test_vaults import PASSWORD, bank, category, inv, new_vault, state, tx

from app.vaults import models, registry, service, store
from app.vaults.sessions import LOGIN_THROTTLE, SESSIONS


def _changes(base, upserts=None, deletes=None):
    return {"baseRevision": base, "upserts": upserts or {}, "deletes": deletes or {}}


def _sql(session, query, params=()):
    with sqlite3.connect(registry.path_for(session.vault_id)) as conn:
        return conn.execute(query, params).fetchall()


# ---------------------------------------------------------------- datas e meses


def test_totais_por_mes_no_arquivo_batem_com_as_datas_gravadas():
    """Datas são texto AAAA-MM-DD: nenhum fuso muda o dia, e as viradas de mês ficam no lugar."""
    rows = [
        ("a", "expense", 100, "2026-01-31"),
        ("b", "expense", 200, "2026-02-01"),
        ("c", "income", 300, "2028-02-29"),  # bissexto
        ("d", "expense", 400, "2026-12-31"),
        ("e", "income", 500, "2027-01-01"),
        ("f", "expense", 600, "1900-01-01"),
        ("g", "expense", 700, "2199-12-31"),
    ]
    data = state(
        categories=[category("c1"), category("c2", kind="income", name="Salário")],
        transactions=[
            tx(
                i,
                kind=k,
                amount=a,
                date=d,
                categoryId="c2" if k == "income" else "c1",
                paymentMethod=None if k == "income" else "pix",
            )
            for i, k, a, d in rows
        ],
    )
    session = new_vault(data=data)
    by_month = {
        (m, k): s
        for m, k, s in _sql(
            session,
            "SELECT substr(date, 1, 7), kind, SUM(amount) FROM transactions GROUP BY 1, 2",
        )
    }
    expected = {(d[:7], k): a for _, k, a, d in rows}
    assert by_month == expected
    loaded = {t["id"]: t["date"] for t in service.load_data(session)["data"]["transactions"]}
    assert loaded == {i: d for i, _, _, d in rows}


def test_editar_nao_muda_a_posicao_do_lancamento():
    """Empates de data e de criação ficam na ordem de gravação, antes e depois de editar."""
    data = state(transactions=[tx("t1"), tx("t2"), tx("t3")])
    session = new_vault(data=data)
    service.apply_changes(
        session, _changes(1, {"transactions": [tx("t1", amount=999, note="editado")]})
    )
    ids = [t["id"] for t in service.load_data(session)["data"]["transactions"]]
    assert ids == ["t1", "t2", "t3"]


# ---------------------------------------------------------------- data e hora de criação


@pytest.mark.parametrize(
    "stamp",
    [
        "2026-01-01T00:00:00Z",
        "2026-01-01T00:00:00.123Z",
        "2026-01-01T00:00:00.123456+00:00",
        "2026-01-01T10:00-03:00",
        "2026-01-01 10:00:00",
    ],
)
def test_data_e_hora_validas(stamp):
    session = new_vault(data=state())
    service.apply_changes(session, _changes(1, {"transactions": [tx("t2", createdAt=stamp)]}))


@pytest.mark.parametrize(
    "stamp",
    [
        "ontem",
        "",
        "2026-01-01",
        "2026-02-30T10:00:00Z",
        "2026-01-01T25:00:00Z",
        "2026-01-01T10:00:00.1234567Z",
        "2026-01-01T10:00:00Z; DROP TABLE transactions",
    ],
)
def test_data_e_hora_invalidas_sao_recusadas(stamp):
    session = new_vault(data=state())
    with pytest.raises(service.ServiceError) as err:
        service.apply_changes(session, _changes(1, {"transactions": [tx("t2", createdAt=stamp)]}))
    assert err.value.code == "invalid"
    assert "createdAt" in str(err.value)
    assert _sql(session, "SELECT COUNT(*) FROM transactions") == [(1,)]


# ---------------------------------------------------------------- lotes


def test_gravar_e_excluir_o_mesmo_lancamento_no_mesmo_lote_e_recusado():
    session = new_vault(data=state())
    with pytest.raises(ValidationError, match="gravado e excluído"):
        service.apply_changes(
            session,
            _changes(1, {"transactions": [tx("t1", amount=1)]}, {"transactions": ["t1"]}),
        )
    assert _sql(session, "SELECT amount FROM transactions") == [(4590,)]


def test_duas_versoes_do_mesmo_lancamento_no_lote_sao_recusadas():
    session = new_vault(data=state())
    with pytest.raises(ValidationError, match="duas vezes"):
        service.apply_changes(
            session, _changes(1, {"transactions": [tx("t9", amount=1), tx("t9", amount=2)]})
        )
    assert _sql(session, "SELECT COUNT(*) FROM transactions WHERE id = 't9'") == [(0,)]


def test_excluir_repetido_ou_que_nao_existe_nao_quebra():
    session = new_vault(data=state(transactions=[tx("t1"), tx("t2")]))
    changes = models.Changes.model_validate(
        _changes(1, deletes={"transactions": ["t1", "t1", "nao-existe"]})
    )
    assert changes.deletes["transactions"] == ["t1", "nao-existe"]
    assert service.apply_changes(session, _changes(1, deletes={"transactions": ["t1", "t1"]})) == 2
    assert _sql(session, "SELECT id FROM transactions") == [("t2",)]


def test_api_responde_422_para_lote_ambiguo(client_session):
    client = client_session
    response = client.post(
        "/api/vault/changes",
        json=_changes(1, {"transactions": [tx("t1")]}, {"transactions": ["t1"]}),
    )
    assert response.status_code == 422
    assert "excluído no mesmo lote" in response.json()["detail"]["message"]


# ---------------------------------------------------------------- volume


def test_excluir_20_mil_de_100_mil_de_uma_vez():
    transactions = [tx(f"t{i}") for i in range(100_000)]
    session = new_vault(data=state(banks=[bank()], investments=[inv()], transactions=transactions))
    started = time.perf_counter()
    service.apply_changes(
        session, _changes(1, deletes={"transactions": [f"t{i}" for i in range(0, 100_000, 5)]})
    )
    elapsed = time.perf_counter() - started
    print(f"\n  excluir 20 mil de 100 mil: {elapsed * 1000:.0f} ms")
    assert _sql(session, "SELECT COUNT(*) FROM transactions") == [(80_000,)]
    assert elapsed < limite(3)


@pytest.fixture
def client_session(isolated_settings):
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app(), base_url="http://127.0.0.1:8765") as client:
        client.headers["X-App-Request"] = "1"
        created = client.post(
            "/api/vaults",
            json={
                "name": "Lançamentos",
                "firstName": "Ana",
                "lastName": "Teste",
                "email": "ana@example.com",
                "password": "senha forte do lume",
                "data": state(),
            },
        )
        assert created.status_code == 201, created.text
        yield client


NOW = "2026-01-01T00:00:00.000Z"
H = {"X-App-Request": "1"}


@pytest.fixture(autouse=True)
def _clean():
    SESSIONS.clear()
    LOGIN_THROTTLE._failures.clear()
    yield
    SESSIONS.clear()


def _state(transactions=()):
    return {
        "version": 1,
        "banks": [bank("b1", isPrimary=True), bank("b2", name="Inter")],
        "categories": [category("c1", "expense"), category("c2", "income", nameKey="salary")],
        "transactions": list(transactions),
        "investments": [],
        "reports": [],
    }


def sample_tx(tid="t1", **over):
    base = {
        "id": tid,
        "kind": "expense",
        "amount": 2640,
        "date": "2026-11-27",
        "bankId": "b1",
        "categoryId": "c1",
        "counterparty": "Uber",
        "paymentMethod": "pix",
        "createdAt": NOW,
        "updatedAt": NOW,
    }
    base.update(over)
    return base


def _vault(transactions=()):
    session, _ = service.create(
        name="Lançamentos",
        first_name="Ana",
        last_name="",
        email="ana@example.com",
        password=PASSWORD,
        data=_state(transactions),
        settings=None,
    )
    return session


def _revision(session) -> int:
    return service.load_data(session)["revision"]


def _rows(session) -> list[tuple]:
    conn = sqlite3.connect(registry.path_for(session.vault_id))
    try:
        return conn.execute(
            "SELECT id, kind, amount, date, bank_id, category_id, counterparty, payment_method,"
            " note, created_at FROM transactions ORDER BY id"
        ).fetchall()
    finally:
        conn.close()


# ---------------------------------------------------------------- o que vai volta igual


def test_texto_com_acentos_emojis_e_quebras_volta_igual():
    session = _vault()
    counterparty = "a" * 119 + "😀"  # 120 caracteres (121 unidades UTF-16): cabe
    note = "Linha 1 — açúcar, pão\nLinha 2: 🧾💳 " + "é" * 400
    record = sample_tx(counterparty=counterparty, note=note)
    service.apply_changes(
        session, {"base_revision": _revision(session), "upserts": {"transactions": [record]}}
    )
    back = service.load_data(session)["data"]["transactions"][0]
    assert back["counterparty"] == counterparty
    assert back["note"] == note
    row = _rows(session)[0]
    assert row[6] == counterparty and row[8] == note and row[2] == 2640 and isinstance(row[2], int)


def test_limites_contam_caracteres_como_a_tela():
    session = _vault()
    rev = _revision(session)
    with pytest.raises(Exception, match="counterparty"):
        service.apply_changes(
            session,
            {
                "base_revision": rev,
                "upserts": {"transactions": [sample_tx(counterparty="a" * 120 + "😀")]},
            },
        )
    with pytest.raises(Exception, match="note"):
        service.apply_changes(
            session,
            {"base_revision": rev, "upserts": {"transactions": [sample_tx(note="😀" * 501)]}},
        )
    service.apply_changes(
        session, {"base_revision": rev, "upserts": {"transactions": [sample_tx(note="😀" * 500)]}}
    )
    assert len(_rows(session)) == 1


def test_tetos_do_cofre_no_navegador_iguais_aos_do_servidor():
    """A folha confere o teto antes de gravar (`LIMITS` em model.ts). Sem isso, dizia "salvo" e o
    lançamento sumia quando o servidor recusava: os números têm de ser os mesmos dos dois lados."""
    model_ts = (Path(__file__).resolve().parents[2] / "frontend/src/data/model.ts").read_text(
        encoding="utf-8"
    )
    block = re.search(r"export const LIMITS = \{(.*?)\} as const", model_ts, re.S).group(1)
    found = re.findall(r"^\s*(\w+): ([\d_]+),", block, re.M)
    browser = {name: int(value.replace("_", "")) for name, value in found}
    for name, limit in models.MAX_ITEMS.items():
        assert browser.get(name) == limit, name


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app(), base_url="http://127.0.0.1:8765") as test_client:
        yield test_client


def _api_vault(client, transactions=()):
    resp = client.post(
        "/api/vaults",
        headers=H,
        json={
            "name": "API",
            "firstName": "Ana",
            "lastName": "",
            "email": "a@example.com",
            "password": PASSWORD,
            "data": _state(transactions),
        },
    )
    assert resp.status_code == 201
    return client.get("/api/vault/data", headers=H).json()["revision"]


def test_meio_emoji_e_recusado_com_422_e_nao_derruba_o_servidor(client):
    rev = _api_vault(client)
    # Montado à mão: o json do Python escaparia o surrogate de outro jeito; o navegador manda assim.
    record = (
        '{"id": "t1", "kind": "expense", "amount": 100, "date": "2026-11-29", "bankId": "b1",'
        ' "categoryId": "c1", "counterparty": "abc\\ud83d",'
        f' "createdAt": "{NOW}", "updatedAt": "{NOW}"}}'
    )
    body = f'{{"base_revision": {rev}, "upserts": {{"transactions": [{record}]}}}}'
    resp = client.post(
        "/api/vault/changes", headers={**H, "Content-Type": "application/json"}, content=body
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["code"] == "invalid"
    assert client.get("/api/vault/data", headers=H).json()["data"]["transactions"] == []


@pytest.mark.parametrize(
    "over",
    [
        {"amount": 0},
        {"amount": -100},
        {"amount": 1.5},
        {"amount": 10_000_000_000_000},
        {"date": "2026-02-30"},
        {"date": "1899-12-31"},
        {"date": "29/11/2026"},
        {"kind": "income", "categoryId": "c2"},  # receita com forma de pagamento
        {"categoryId": "c2"},  # despesa com categoria de receita
        {"bankId": "nao-existe"},
        {"categoryId": "nao-existe"},
        {"counterparty": "   "},
        {"note": "x" * 501},
        {"paymentMethod": "cheque"},
    ],
)
def test_lancamento_invalido_nao_grava_nada(client, over):
    rev = _api_vault(client)
    resp = client.post(
        "/api/vault/changes",
        headers=H,
        json={"base_revision": rev, "upserts": {"transactions": [sample_tx(**over)]}},
    )
    assert resp.status_code == 422, resp.text
    data = client.get("/api/vault/data", headers=H).json()
    assert data["data"]["transactions"] == []
    assert data["revision"] == rev


def test_gravacao_com_revisao_antiga_e_recusada_sem_gravar(client):
    rev = _api_vault(client)
    assert (
        client.post(
            "/api/vault/changes",
            headers=H,
            json={"base_revision": rev, "upserts": {"transactions": [sample_tx("a")]}},
        ).status_code
        == 200
    )
    stale = client.post(
        "/api/vault/changes",
        headers=H,
        json={"base_revision": rev, "upserts": {"transactions": [sample_tx("b")]}},
    )
    assert stale.status_code == 409
    assert stale.json()["detail"]["code"] == "conflict"
    assert [
        t["id"] for t in client.get("/api/vault/data", headers=H).json()["data"]["transactions"]
    ] == ["a"]


# ---------------------------------------------------------------- desfazer a exclusão


def test_desfazer_a_exclusao_poe_de_volta_o_mesmo_registro():
    original = sample_tx("t1", note="guardar", createdAt="2025-03-04T05:06:07.000Z")
    session = _vault([original, sample_tx("t2", counterparty="Outro")])
    before = _rows(session)
    rev = _revision(session)
    rev = service.apply_changes(
        session, {"base_revision": rev, "deletes": {"transactions": ["t1"]}}
    )
    # Outra gravação no meio (o "Desfazer" antigo continua valendo só para o t1)
    rev = service.apply_changes(
        session, {"base_revision": rev, "deletes": {"transactions": ["t2"]}}
    )
    rev = service.apply_changes(
        session, {"base_revision": rev, "restore": True, "upserts": {"transactions": [original]}}
    )
    rows = _rows(session)
    assert rows == [r for r in before if r[0] == "t1"]  # o t1 voltou igual, inclusive a criação
    assert rev == _revision(session)


def test_excluir_e_regravar_o_mesmo_id_no_mesmo_lote_e_ambiguo():
    session = _vault([sample_tx("t1")])
    with pytest.raises(Exception, match="(?i)mesmo|ambíg|duas"):
        service.apply_changes(
            session,
            {
                "base_revision": _revision(session),
                "deletes": {"transactions": ["t1"]},
                "upserts": {"transactions": [sample_tx("t1")]},
            },
        )
    assert [r[0] for r in _rows(session)] == ["t1"]


# ---------------------------------------------------------------- falha de disco


def test_falha_de_disco_no_meio_da_gravacao_nao_deixa_nada_pela_metade(client, monkeypatch):
    rev = _api_vault(client, [sample_tx("velho")])

    def disk_full(*_args, **_kwargs):
        raise sqlite3.OperationalError("database or disk is full")

    # Depois de excluir e gravar (dentro da transação), antes do COMMIT.
    monkeypatch.setattr(store, "_check_limits", disk_full)
    resp = client.post(
        "/api/vault/changes",
        headers=H,
        json={
            "base_revision": rev,
            "deletes": {"transactions": ["velho"]},
            "upserts": {"transactions": [sample_tx("novo")]},
        },
    )
    assert resp.status_code == 503
    assert resp.json()["detail"]["code"] == "storage"
    data = client.get("/api/vault/data", headers=H).json()
    assert [t["id"] for t in data["data"]["transactions"]] == ["velho"]  # nada mudou
    assert data["revision"] == rev
    monkeypatch.undo()
    # O mesmo lote, de novo (o que a tela faz agora), grava normalmente.
    again = client.post(
        "/api/vault/changes",
        headers=H,
        json={
            "base_revision": rev,
            "deletes": {"transactions": ["velho"]},
            "upserts": {"transactions": [sample_tx("novo")]},
        },
    )
    assert again.status_code == 200
    assert [
        t["id"] for t in client.get("/api/vault/data", headers=H).json()["data"]["transactions"]
    ] == ["novo"]


# ---------------------------------------------------------------- desempenho


def test_gravar_editar_e_excluir_num_cofre_com_100_mil_lancamentos():
    session = _vault(
        [
            sample_tx(f"t{i}", date=f"2025-{1 + i % 12:02d}-{1 + i % 28:02d}", amount=100 + i)
            for i in range(100_000)
        ]
    )
    rev = _revision(session)
    times: dict[str, list[float]] = {"criar": [], "editar": [], "excluir": []}
    for k in range(10):
        for label, payload in (
            ("criar", {"upserts": {"transactions": [sample_tx(f"n{k}")]}}),
            ("editar", {"upserts": {"transactions": [sample_tx("t5", amount=999 + k)]}}),
            ("excluir", {"deletes": {"transactions": [f"n{k}"]}}),
        ):
            began = time.perf_counter()
            rev = service.apply_changes(session, {"base_revision": rev, **payload})
            times[label].append(time.perf_counter() - began)
    for label, values in times.items():
        # Medido em ~5 ms; o limite folgado só pega uma volta a conferir o cofre inteiro.
        assert statistics.median(values) < limite(0.1), (
            f"{label}: {statistics.median(values) * 1000:.1f} ms"
        )
