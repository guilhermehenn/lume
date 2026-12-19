"""Relatórios salvos, pelo serviço e por SQL direto.

Período relativo e em ordem, filtros sem repetição e só com bancos e categorias que existem, nome
sem repetir, tetos, ida e volta dos filtros e o lote de restauração. Banco ou categoria excluídos
que um relatório salvo ainda filtra (também com duas janelas), o "Desfazer" da exclusão de um
relatório, as somas por mês, tipo, banco e categoria conferidas pelo SQL contra a API e o tempo de
uma exclusão que ajusta 200 relatórios.
"""

from __future__ import annotations

import json
import random
import sqlite3
import time

import pytest
from desempenho import limite
from test_vaults import NOW, bank, category, new_vault, state, tx

from app.vaults import models, registry, service
from app.vaults.sessions import LOGIN_THROTTLE, SESSIONS


def _changes(base, upserts=None, deletes=None, **extra):
    return {"baseRevision": base, "upserts": upserts or {}, "deletes": deletes or {}, **extra}


def _fails(session, upserts=None, deletes=None, base=1, **extra) -> str:
    with pytest.raises(service.ServiceError) as err:
        service.apply_changes(session, _changes(base, upserts, deletes, **extra))
    assert err.value.code == "invalid"
    return str(err.value)


def report(id_="r1", name="Gastos do mês", **filters):
    return {
        "id": id_,
        "name": name,
        "filters": {"kinds": [], "categoryIds": [], "bankIds": [], **filters},
        "groupBy": "category",
        "createdAt": NOW,
    }


def _reports(session) -> dict[str, dict]:
    return {r["id"]: r for r in service.load_data(session)["data"]["reports"]}


# ---------------------------------------------------------------- período


@pytest.mark.parametrize(
    "preset", ["thisMonth", "lastMonth", "last3", "last12", "thisYear", "lastYear"]
)
def test_periodo_relativo_vai_e_volta(preset):
    session = new_vault()
    item = report(**{"from": "2026-11-01", "to": "2026-11-30", "preset": preset})
    service.apply_changes(session, _changes(1, {"reports": [item]}))
    assert _reports(session)["r1"]["filters"]["preset"] == preset


def test_periodo_relativo_desconhecido_e_recusado():
    session = new_vault()
    assert "preset" in _fails(session, {"reports": [report(preset="nextYear")]})


def test_periodo_que_comeca_depois_de_terminar_e_recusado():
    session = new_vault()
    item = report(**{"from": "2026-12-01", "to": "2026-11-01"})
    assert "começa depois" in _fails(session, {"reports": [item]})


def test_relatorio_antigo_sem_periodo_relativo_continua_valendo():
    session = new_vault()
    item = report(**{"from": "2026-03-01", "to": "2026-03-31"})
    service.apply_changes(session, _changes(1, {"reports": [item]}))
    assert "preset" not in _reports(session)["r1"]["filters"]


# ---------------------------------------------------------------- filtros


@pytest.mark.parametrize(
    "filters",
    [{"kinds": ["expense", "expense"]}, {"bankIds": ["b1", "b1"]}, {"categoryIds": ["c1", "c1"]}],
)
def test_filtro_com_repeticao_e_recusado(filters):
    session = new_vault()
    assert "repetidos" in _fails(session, {"reports": [report(**filters)]})


@pytest.mark.parametrize(
    ("filters", "what"),
    [({"bankIds": ["nada"]}, "banco"), ({"categoryIds": ["nada"]}, "categoria")],
)
def test_filtro_com_banco_ou_categoria_que_nao_existe_e_recusado(filters, what):
    session = new_vault()
    assert f"{what} que não existe" in _fails(session, {"reports": [report(**filters)]})


def test_excluir_banco_e_ajustar_o_relatorio_na_mesma_gravacao():
    """O que o app manda ao excluir um banco: o relatório passa a filtrar o destino."""
    banks = [bank(), bank("b2", name="Itaú")]
    session = new_vault(data={**_state(banks=banks), "transactions": [], "investments": []})
    service.apply_changes(session, _changes(1, {"reports": [report(bankIds=["b1"])]}))
    moved = report(bankIds=["b2"])
    service.apply_changes(session, _changes(2, {"reports": [moved]}, {"banks": ["b1"]}))
    assert _reports(session)["r1"]["filters"]["bankIds"] == ["b2"]
    # Sem ajustar o relatório, ele ficaria apontando para o banco que saiu: recusado.
    service.apply_changes(session, _changes(3, {"reports": [report(bankIds=["b2"])]}))
    stale = report(bankIds=["b2"])
    assert "banco que não existe" in _fails(
        session, {"reports": [stale]}, {"banks": ["b2"]}, base=4
    )


def test_filtros_vao_e_voltam_como_foram():
    session = new_vault()
    text = "Café com pão · ação 😀 " + "x" * 90
    item = report(
        text=text[:120], kinds=["expense", "income"], categoryIds=["c1", "c2"], bankIds=["b1"]
    )
    service.apply_changes(session, _changes(1, {"reports": [item]}))
    assert _reports(session)["r1"]["filters"] == {**item["filters"], "text": text[:120].strip()}


# ---------------------------------------------------------------- nome


def test_nome_sem_espacos_sobrando_e_sem_repetir():
    session = new_vault()
    service.apply_changes(session, _changes(1, {"reports": [report(name="  Carro  ")]}))
    assert _reports(session)["r1"]["name"] == "Carro"
    assert "já existe" in _fails(session, {"reports": [report("r2", name="CARRO")]}, base=2)


def test_relatorios_antigos_com_o_mesmo_nome_continuam_editaveis():
    session = new_vault(data=_state(reports=[report(name="Mês"), report("r2", name="mês")]))
    service.apply_changes(
        session, _changes(1, {"reports": [{**report("r2", name="mês"), "groupBy": "bank"}]})
    )
    assert _reports(session)["r2"]["groupBy"] == "bank"


def test_restauracao_volta_relatorios_como_eram():
    session = new_vault()
    legacy = [report(name="Mês", bankIds=["nada"]), report("r2", name="mês")]
    _fails(session, {"reports": legacy})
    service.apply_changes(session, _changes(1, {"reports": legacy}, restore=True))
    assert len(_reports(session)) == 2


# ---------------------------------------------------------------- tetos e volume


def test_limite_de_relatorios_e_200_de_uma_vez():
    limit = models.MAX_ITEMS["reports"]
    session = new_vault()
    many = [
        report(f"r{i}", name=f"Relatório {i}", categoryIds=["c1"], bankIds=["b1"])
        for i in range(limit)
    ]
    started = time.perf_counter()
    service.apply_changes(session, _changes(1, {"reports": many}))
    elapsed = time.perf_counter() - started
    print(f"\n  {limit} relatórios salvos de uma vez: {elapsed * 1000:.0f} ms")
    assert elapsed < limite(2)
    assert "passaria de" in _fails(session, {"reports": [report("extra", name="Extra")]}, base=2)


def _state(**overrides):
    base = {
        "version": 1,
        "banks": [bank()],
        "categories": [category(), category("c2", "income", nameKey="salary")],
        "transactions": [],
        "investments": [],
        "reports": [],
    }
    base.update(overrides)
    return base


CREATED_AT = "2026-11-01T00:00:00.000Z"
LATER = "2026-11-29T12:00:00.000Z"


@pytest.fixture(autouse=True)
def _clean():
    SESSIONS.clear()
    LOGIN_THROTTLE._failures.clear()
    yield
    SESSIONS.clear()


def _categories():
    return [
        category("mercado", nameKey="groceries", icon="cart"),
        category("bichos", nameKey="pets", icon="paw"),
        category("outras", nameKey="other_expense", icon="ellipsis"),
        category("salario", "income", nameKey="salary", icon="briefcase"),
    ]


def expense_report(id_="r1", name="Mercado", category_ids=(), bank_ids=(), **extra):
    return {
        "id": id_,
        "name": name,
        "filters": {
            "kinds": ["expense"],
            "categoryIds": list(category_ids),
            "bankIds": list(bank_ids),
            "preset": "thisMonth",
        },
        "groupBy": "category",
        "createdAt": CREATED_AT,
        **extra,
    }


def _vault(transactions=(), reports=()):
    return new_vault(
        data=state(
            banks=[bank("b1", isPrimary=True), bank("b2", name="Inter", code="077")],
            categories=_categories(),
            transactions=list(transactions),
            investments=[],
            reports=list(reports),
        )
    )


def _revision(session) -> int:
    return service.load_data(session)["revision"]


def _apply(session, base=None, **changes) -> int:
    rev = _revision(session) if base is None else base
    return service.apply_changes(session, {"base_revision": rev, **changes})


def _sql(session, query: str, *args) -> list[tuple]:
    conn = sqlite3.connect(registry.path_for(session.vault_id))
    try:
        return conn.execute(query, args).fetchall()
    finally:
        conn.close()


DANGLING = (
    "SELECT COUNT(*) FROM reports r, json_each(r.filters, '$.categoryIds') f"
    " WHERE f.value NOT IN (SELECT id FROM categories)"
)
DANGLING_BANKS = (
    "SELECT COUNT(*) FROM reports r, json_each(r.filters, '$.bankIds') f"
    " WHERE f.value NOT IN (SELECT id FROM banks)"
)


# ------------------------------------------------------- exclusão com relatório fora do lote


def test_excluir_categoria_ou_banco_que_um_relatorio_filtra_sem_ajustar_o_relatorio_e_recusado():
    session = _vault(
        reports=[expense_report(category_ids=["bichos", "mercado"], bank_ids=["b2", "b1"])]
    )
    rev = _revision(session)
    for deletes in ({"categories": ["bichos"]}, {"banks": ["b2"]}):
        with pytest.raises(service.ServiceError, match="filtro"):
            _apply(session, deletes=deletes)
    assert _revision(session) == rev
    assert _sql(session, "SELECT COUNT(*) FROM categories WHERE id = 'bichos'") == [(1,)]
    # Como a tela grava: o relatório ajustado no mesmo lote.
    _apply(
        session,
        deletes={"categories": ["bichos"], "banks": ["b2"]},
        upserts={"reports": [expense_report(category_ids=["mercado"], bank_ids=["b1"])]},
    )
    assert _sql(session, DANGLING) == [(0,)]
    assert _sql(session, DANGLING_BANKS) == [(0,)]


# ---------------------------------------------------------------- duas janelas


def test_relatorio_salvo_aqui_com_a_categoria_que_a_outra_janela_excluiu():
    session = _vault()
    rev = _revision(session)
    # Outra janela: Bichos sai (sem uso).
    _apply(session, base=rev, deletes={"categories": ["bichos"]})
    # Esta janela, ainda sem saber: um relatório com Bichos e Mercado, e um lançamento.
    batch = {
        "upserts": {
            "reports": [expense_report(category_ids=["bichos", "mercado"])],
            "transactions": [tx("pao", categoryId="mercado", counterparty="Pão")],
        }
    }
    with pytest.raises(service.ServiceError) as err:
        _apply(session, base=rev, **batch)
    assert err.value.code == "conflict"
    # Como era: na revisão nova, o lote inteiro é recusado (filtro com o que não existe), sem
    # gravar nada; a tela descartava tudo o que estava pendente, inclusive o lançamento.
    rev2 = _revision(session)
    with pytest.raises(service.ServiceError, match="não existe"):
        _apply(session, base=rev2, **batch)
    assert _sql(session, "SELECT COUNT(*) FROM transactions") == [(0,)]
    # Como a tela refaz agora: Bichos sai do filtro, o resto é gravado.
    fixed = {
        "upserts": {**batch["upserts"], "reports": [expense_report(category_ids=["mercado"])]},
    }
    _apply(session, base=rev2, **fixed)
    assert _sql(session, "SELECT counterparty FROM transactions") == [("Pão",)]
    assert json.loads(_sql(session, "SELECT filters FROM reports")[0][0])["categoryIds"] == [
        "mercado"
    ]


def test_categoria_excluida_aqui_que_um_relatorio_salvo_la_filtra():
    session = _vault()
    rev = _revision(session)
    # Outra janela: um relatório com Bichos.
    _apply(session, base=rev, upserts={"reports": [expense_report("la", "Lá", ["bichos"])]})
    # Esta janela, sem saber do relatório: exclui Bichos.
    rev2 = _revision(session)
    # Sem a conferência, o relatório "Lá" ficaria filtrando uma categoria que não existe.
    with pytest.raises(service.ServiceError, match="filtro"):
        _apply(session, base=rev2, deletes={"categories": ["bichos"]})
    assert _revision(session) == rev2
    # Como a tela refaz agora: o filtro do relatório de lá perde a categoria, no mesmo lote.
    _apply(
        session,
        base=rev2,
        deletes={"categories": ["bichos"]},
        upserts={"reports": [expense_report("la", "Lá", [])]},
    )
    assert _sql(session, DANGLING) == [(0,)]
    assert _sql(session, "SELECT name FROM reports") == [("Lá",)]


# ---------------------------------------------------------------- "Desfazer"


def test_desfazer_a_exclusao_de_um_relatorio_volta_a_linha_igual():
    saved = expense_report("r9", "Gastos do mês ☕", ["mercado"], ["b1"], groupBy="counterparty")
    saved["filters"]["text"] = "café"
    session = _vault(reports=[expense_report(), saved])
    columns = "id, name, filters, group_by, created_at"
    before = _sql(session, f"SELECT {columns} FROM reports WHERE id = 'r9'")  # noqa: S608
    _apply(session, deletes={"reports": ["r9"]})
    assert _sql(session, "SELECT COUNT(*) FROM reports") == [(1,)]
    _apply(session, restore=True, upserts={"reports": [saved]})
    assert _sql(session, f"SELECT {columns} FROM reports WHERE id = 'r9'") == before  # noqa: S608
    assert [r["id"] for r in service.load_data(session)["data"]["reports"]] == ["r1", "r9"]


# ---------------------------------------------------------------- veracidade


def test_somas_por_mes_tipo_banco_e_categoria_no_sqlite_iguais_as_da_api():
    rnd = random.Random(1007)  # noqa: S311 (dados de teste, não segredo)
    txs = []
    for i in range(3000):
        income = rnd.random() < 0.2
        item = tx(
            f"t{i}",
            kind="income" if income else "expense",
            categoryId="salario" if income else rnd.choice(["mercado", "bichos", "outras"]),
            bankId=rnd.choice(["b1", "b2"]),
            amount=rnd.randint(1, 3_000_000),
            date=f"{rnd.choice([2025, 2026])}-{rnd.randint(1, 12):02d}-{rnd.randint(1, 28):02d}",
            counterparty=rnd.choice(["Padaria do Zé", "padaria do ze", "Café", "CAFE", "Uber"]),
        )
        if income:
            del item["paymentMethod"]
        txs.append(item)
    session = _vault(txs)
    api = service.load_data(session)["data"]["transactions"]
    by_month: dict[tuple[str, str], tuple[int, int]] = {}
    by_group: dict[tuple[str, str, str], int] = {}
    for t in api:
        key = (t["date"][:7], t["kind"])
        total, count = by_month.get(key, (0, 0))
        by_month[key] = (total + t["amount"], count + 1)
        group = (t["bankId"], t["categoryId"], t["kind"])
        by_group[group] = by_group.get(group, 0) + t["amount"]
    month_sql = _sql(
        session,
        "SELECT substr(date, 1, 7), kind, SUM(amount), COUNT(*) FROM transactions GROUP BY 1, 2",
    )
    assert {(m, k): (s, c) for m, k, s, c in month_sql} == by_month
    group_sql = _sql(
        session,
        "SELECT bank_id, category_id, kind, SUM(amount) FROM transactions GROUP BY 1, 2, 3",
    )
    assert {(b, c, k): s for b, c, k, s in group_sql} == by_group
    assert len(api) == 3000


# ---------------------------------------------------------------- desempenho


def test_excluir_categoria_ajustando_200_relatorios_salvos():
    reports = [expense_report(f"r{i}", f"Relatório {i}", ["bichos", "mercado"]) for i in range(200)]
    session = _vault(reports=reports)
    started = time.perf_counter()
    _apply(
        session,
        deletes={"categories": ["bichos"]},
        upserts={
            "reports": [expense_report(f"r{i}", f"Relatório {i}", ["mercado"]) for i in range(200)]
        },
    )
    elapsed = time.perf_counter() - started
    print(f"\n  excluir uma categoria e ajustar 200 relatórios: {elapsed * 1000:.0f} ms")
    assert _sql(session, DANGLING) == [(0,)]
    assert elapsed < limite(2)
