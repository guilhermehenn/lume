"""Bancos, pelo serviço e por SQL direto.

Nome sem espaços sobrando e sem repetir, código COMPE (e dinheiro em espécie sem código),
limites do cofre, exclusão como junção numa gravação só e o "Desfazer" dela, um só banco
principal (também com duas janelas trocando ao mesmo tempo), os saldos por banco conferidos pelo
SQL contra a API e o tempo da junção com muitos lançamentos.
"""

from __future__ import annotations

import random
import sqlite3
import time

import pytest
from desempenho import limite
from test_vaults import NOW, bank, category, inv, new_vault, state, tx

from app.vaults import models, registry, service
from app.vaults.sessions import LOGIN_THROTTLE, SESSIONS


def _changes(base, upserts=None, deletes=None):
    return {"baseRevision": base, "upserts": upserts or {}, "deletes": deletes or {}}


def _fails(session, upserts=None, deletes=None, base=1) -> str:
    with pytest.raises(service.ServiceError) as err:
        service.apply_changes(session, _changes(base, upserts, deletes))
    assert err.value.code == "invalid"
    return str(err.value)


def _banks(session) -> dict[str, dict]:
    return {b["id"]: b for b in service.load_data(session)["data"]["banks"]}


# ---------------------------------------------------------------- nome e código


def test_nome_sem_espacos_sobrando_e_nome_vazio_recusado():
    session = new_vault()
    service.apply_changes(session, _changes(1, {"banks": [bank("b2", name="  Itaú  ")]}))
    assert _banks(session)["b2"]["name"] == "Itaú"
    assert "name" in _fails(session, {"banks": [bank("b3", name="   ")]}, base=2)


@pytest.mark.parametrize("code", ["1", "12", "1234", "abc", "0a1"])
def test_codigo_com_tamanho_errado_e_recusado(code):
    session = new_vault()
    assert "banks" in _fails(session, {"banks": [bank("b2", name="Itaú", code=code)]})


@pytest.mark.parametrize("code", ["001", "341", None])
def test_codigo_com_3_digitos_ou_sem_codigo_passa(code):
    session = new_vault()
    service.apply_changes(session, _changes(1, {"banks": [bank("b2", name="Itaú", code=code)]}))
    assert _banks(session)["b2"].get("code") == code


def test_cofre_antigo_com_codigo_curto_ainda_abre():
    session = new_vault(data=state(banks=[bank(code="1")]))
    assert _banks(session)["b1"]["code"] == "1"


# ---------------------------------------------------------------- nomes repetidos


@pytest.mark.parametrize("name", ["Nubank", "nubank", "NUBANK", "  Nubank ", "Nubánk"])
def test_nome_repetido_e_recusado(name):
    session = new_vault()
    assert "já existe" in _fails(session, {"banks": [bank("b2", name=name)]})


def test_espaco_no_meio_faz_outro_nome():
    session = new_vault()
    service.apply_changes(session, _changes(1, {"banks": [bank("b2", name="Nu bank")]}))
    assert _banks(session)["b2"]["name"] == "Nu bank"


def test_dois_bancos_novos_com_o_mesmo_nome_no_mesmo_lote():
    session = new_vault()
    upserts = {"banks": [bank("b2", name="Itaú"), bank("b3", name="ITAU")]}
    assert "já existe" in _fails(session, upserts)


def test_renomear_para_o_nome_de_outro_banco_e_recusado_mas_trocar_os_nomes_vale():
    session = new_vault(data=state(banks=[bank(), bank("b2", name="Itaú")]))
    assert "já existe" in _fails(session, {"banks": [bank("b2", name="nubank")]})
    # Trocar os nomes entre dois bancos numa gravação só não deixa nome repetido.
    swap = {"banks": [bank("b1", name="Itaú"), bank("b2", name="Nubank")]}
    service.apply_changes(session, _changes(1, swap))
    assert {b["id"]: b["name"] for b in _banks(session).values()} == {"b1": "Itaú", "b2": "Nubank"}


def test_excluir_um_e_criar_outro_com_o_mesmo_nome_no_mesmo_lote():
    session = new_vault(data=state(transactions=[], investments=[]))
    service.apply_changes(
        session, _changes(1, {"banks": [bank("b2", name="Nubank")]}, {"banks": ["b1"]})
    )
    assert list(_banks(session)) == ["b2"]


def test_cofre_antigo_com_nomes_repetidos_continua_editavel():
    """Repetição vinda de versões anteriores não trava a edição; só não deixa criar outra."""
    session = new_vault(data=state(banks=[bank(), bank("b2")]))
    service.apply_changes(session, _changes(1, {"banks": [bank("b2", color="#000000")]}))
    assert _banks(session)["b2"]["color"] == "#000000"
    assert "já existe" in _fails(session, {"banks": [bank("b3")]}, base=2)


def test_chave_do_nome_igual_a_do_navegador():
    assert models.text_key("  Itaú  Unibanco ") == "itau unibanco"
    assert models.text_key("ÇAIXA") == models.text_key("caixa")


# ---------------------------------------------------------------- limites


def test_limite_de_bancos_vale_ao_gravar():
    """Um cofre com mais bancos do que o backup aceita não poderia ser restaurado depois."""
    limit = models.MAX_ITEMS["banks"]
    many = [bank(f"b{i}", name=f"Banco {i}") for i in range(2, limit + 1)]
    session = new_vault()
    service.apply_changes(session, _changes(1, {"banks": many}))
    assert len(_banks(session)) == limit
    message = _fails(session, {"banks": [bank("extra", name="Banco extra")]}, base=2)
    assert f"passaria de {limit}" in message
    # Editar um dos que já existem continua valendo.
    service.apply_changes(session, _changes(2, {"banks": [bank("b2", name="Banco 2b")]}))


def test_limites_iguais_aos_do_backup():
    for name, limit in models.MAX_ITEMS.items():
        field = models.DataState.model_fields[name]
        assert any(getattr(m, "max_length", None) == limit for m in field.metadata), name


# ---------------------------------------------------------------- exclusão como junção


def _merge_state(count=3):
    banks = [
        bank(isPrimary=True, initialBalance=450000),
        bank("b2", name="Itaú", initialBalance=10000),
    ]
    txs = [tx(f"t{i}", bankId="b1" if i % 2 else "b2") for i in range(count)]
    return state(banks=banks, transactions=txs, investments=[inv(bankId="b1")])


def _total(path) -> int:
    """Saldo total calculado direto no arquivo (como o app calcula)."""
    with sqlite3.connect(path) as conn:
        return conn.execute(
            "SELECT (SELECT COALESCE(SUM(initial_balance), 0) FROM banks)"
            " + (SELECT COALESCE(SUM(CASE kind WHEN 'income' THEN amount ELSE -amount END), 0)"
            " FROM transactions)"
            " + (SELECT COALESCE(SUM(CASE operation WHEN 'contribution' THEN -amount"
            " ELSE amount END), 0) FROM investments)"
        ).fetchone()[0]


def _merge_payload(session, base=1):
    data = service.load_data(session)["data"]
    moved_tx = [
        {**t, "bankId": "b2", "updatedAt": NOW} for t in data["transactions"] if t["bankId"] == "b1"
    ]
    moved_inv = [{**i, "bankId": "b2"} for i in data["investments"] if i["bankId"] == "b1"]
    target = {**_banks(session)["b2"], "initialBalance": 460000, "isPrimary": True}
    return _changes(
        base,
        {"banks": [target], "transactions": moved_tx, "investments": moved_inv},
        {"banks": ["b1"]},
    )


def test_excluir_banco_principal_movendo_tudo_numa_gravacao_so():
    """O que o app manda ao excluir: banco sai, lançamentos e principal vão para o destino."""
    session = new_vault(data=_merge_state())
    path = registry.path_for(session.vault_id)
    before = _total(path)
    service.apply_changes(session, _merge_payload(session))
    banks = _banks(session)
    assert list(banks) == ["b2"]
    assert banks["b2"]["isPrimary"] is True
    assert _total(path) == before
    data = service.load_data(session)["data"]
    assert {t["bankId"] for t in data["transactions"]} == {"b2"}


def test_juncao_pela_metade_e_recusada_e_nada_muda():
    """Sem mover todos os lançamentos, a exclusão é recusada inteira (nem o destino muda)."""
    session = new_vault(data=_merge_state())
    payload = _merge_payload(session)
    payload["upserts"]["transactions"] = payload["upserts"]["transactions"][:-1]
    assert "ainda tem lançamentos" in _fails(session, payload["upserts"], payload["deletes"])
    assert _banks(session)["b2"]["initialBalance"] == 10000
    assert service.load_data(session)["revision"] == 1


def test_juncao_com_20_mil_lancamentos():
    session = new_vault(data=_merge_state(count=40_000))
    path = registry.path_for(session.vault_id)
    before = _total(path)
    payload = _merge_payload(session)
    assert len(payload["upserts"]["transactions"]) == 20_000
    started = time.perf_counter()
    service.apply_changes(session, payload)
    elapsed = time.perf_counter() - started
    print(f"\n  excluir banco movendo 20 mil lançamentos: {elapsed * 1000:.0f} ms")
    assert _total(path) == before
    assert elapsed < limite(5)


def test_categoria_do_lancamento_movido_continua_conferida():
    """Mover lançamentos não abre brecha: categoria de outro tipo continua recusada."""
    session = new_vault(data=_merge_state())
    payload = _merge_payload(session)
    payload["upserts"]["transactions"][0]["categoryId"] = "c2"
    assert "categoria de outro tipo" in _fails(session, payload["upserts"], payload["deletes"])


LATER = "2026-11-29T12:00:00.000Z"


@pytest.fixture(autouse=True)
def _clean():
    SESSIONS.clear()
    LOGIN_THROTTLE._failures.clear()
    yield
    SESSIONS.clear()


def _seed_banks():
    return [
        bank("nu", name="Nubank", isPrimary=True, initialBalance=450_000),
        bank("itau", name="Itaú", code="341", kind="checking", initialBalance=20_000),
        bank("inter", name="Inter", code="077", initialBalance=0),
    ]


def _vault(transactions=(), investments=()):
    return new_vault(
        data=state(
            banks=_seed_banks(),
            categories=[category("c1"), category("c2", "income", nameKey="salary")],
            transactions=list(transactions),
            investments=list(investments),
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


#: Saldo de cada banco calculado no arquivo: inicial + entradas − saídas − aplicações + resgates.
BALANCES = """
SELECT b.id, b.initial_balance
  + COALESCE((SELECT SUM(CASE t.kind WHEN 'income' THEN t.amount ELSE -t.amount END)
                FROM transactions t WHERE t.bank_id = b.id AND t.date <= ?1), 0)
  + COALESCE((SELECT SUM(CASE i.operation WHEN 'contribution' THEN -i.amount ELSE i.amount END)
                FROM investments i WHERE i.bank_id = b.id AND i.date <= ?1), 0)
FROM banks b ORDER BY b.id
"""


def _sql_total(session, upto="2199-12-31") -> int:
    return sum(v for _, v in _sql(session, BALANCES, upto))


# ---------------------------------------------------------------- regras


def test_dinheiro_em_especie_nao_tem_codigo():
    session = _vault()
    with pytest.raises(service.ServiceError, match="espécie não tem código"):
        _apply(session, upserts={"banks": [bank("cash", name="Carteira", kind="cash", code="001")]})
    _apply(session, upserts={"banks": [bank("cash", name="Carteira", kind="cash", code=None)]})
    assert _sql(session, "SELECT kind, code FROM banks WHERE id = 'cash'") == [("cash", None)]


def test_dois_principais_no_mesmo_lote_sao_recusados_sem_gravar():
    session = _vault()
    rev = _revision(session)
    with pytest.raises(service.ServiceError, match="mais de um banco principal"):
        _apply(session, upserts={"banks": [bank("itau", name="Itaú", isPrimary=True, code="341")]})
    assert _sql(session, "SELECT id FROM banks WHERE is_primary") == [("nu",)]
    assert _revision(session) == rev


def test_duas_janelas_trocando_o_principal_o_lote_refeito_passa_com_um_so():
    session = _vault()
    rev = _revision(session)
    # Janela 2: o Itaú vira o principal.
    _apply(
        session,
        base=rev,
        upserts={
            "banks": [
                bank("nu", name="Nubank", isPrimary=False, initialBalance=450_000),
                bank("itau", name="Itaú", code="341", isPrimary=True, initialBalance=20_000),
            ]
        },
    )
    # Janela 1, ainda na revisão antiga, renomeia o Nubank (que ela vê como principal): conflito.
    renamed = bank("nu", name="Nubank PF", isPrimary=True, initialBalance=450_000, updatedAt=LATER)
    with pytest.raises(service.ServiceError) as err:
        _apply(session, base=rev, upserts={"banks": [renamed]})
    assert err.value.code == "conflict"
    # O lote como a tela refaz agora (o Itaú deixa de ser principal no mesmo lote) é aceito.
    unset = bank("itau", name="Itaú", code="341", isPrimary=False, initialBalance=20_000)
    _apply(session, upserts={"banks": [renamed, unset]})
    assert _sql(session, "SELECT name FROM banks WHERE is_primary") == [("Nubank PF",)]


# ---------------------------------------------------------------- junção e "Desfazer"


def test_juncao_e_desfazer_como_a_tela_grava_voltam_o_arquivo_ao_que_era():
    moved = [
        tx(f"t{i}", bankId="itau", amount=1000 + i, date="2026-11-0" + str(1 + i % 9))
        for i in range(30)
    ]
    session = _vault(
        [*moved, tx("fica", bankId="nu", amount=9_900)],
        [inv("i1", bankId="itau", date="2026-11-02")],
    )
    banks_before = _sql(session, "SELECT * FROM banks ORDER BY id")
    rows_before = _sql(session, "SELECT * FROM transactions ORDER BY id")
    invs_before = _sql(session, "SELECT * FROM investments ORDER BY id")
    total = _sql_total(session)

    # Junção: o Itaú sai, os lançamentos e a operação vão para o Nubank, e o saldo inicial também.
    _apply(
        session,
        deletes={"banks": ["itau"]},
        upserts={
            "banks": [
                bank("nu", name="Nubank", isPrimary=True, initialBalance=470_000, updatedAt=LATER)
            ],
            "transactions": [{**t, "bankId": "nu", "updatedAt": LATER} for t in moved],
            "investments": [inv("i1", bankId="nu", date="2026-11-02", updatedAt=LATER)],
        },
    )
    assert _sql_total(session) == total
    assert _sql(session, "SELECT COUNT(*) FROM transactions WHERE bank_id = 'nu'") == [(31,)]

    # "Desfazer" (restore): o banco e os registros como eram, e o saldo inicial sai do destino.
    _apply(
        session,
        restore=True,
        upserts={
            "banks": [
                _seed_banks()[1],
                bank("nu", name="Nubank", isPrimary=True, initialBalance=450_000, updatedAt=LATER),
            ],
            "transactions": moved,
            "investments": [inv("i1", bankId="itau", date="2026-11-02")],
        },
    )
    assert _sql(session, "SELECT * FROM transactions ORDER BY id") == rows_before
    assert _sql(session, "SELECT * FROM investments ORDER BY id") == invs_before
    banks_after = _sql(session, "SELECT * FROM banks ORDER BY id")
    # Só a data de alteração do destino muda (ele foi alterado e desalterado).
    strip = [tuple(v for i, v in enumerate(row) if i != len(row) - 1) for row in banks_before]
    assert [
        tuple(v for i, v in enumerate(row) if i != len(row) - 1) for row in banks_after
    ] == strip
    assert _sql_total(session) == total


# ---------------------------------------------------------------- veracidade


def test_saldos_por_banco_no_sqlite_iguais_as_somas_do_que_a_api_entrega():
    rnd = random.Random(1005)  # noqa: S311 (dados de teste, não segredo)
    ids = ["nu", "itau", "inter"]
    txs = [
        tx(
            f"t{i}",
            bankId=rnd.choice(ids),
            kind=(kind := rnd.choice(["income", "expense"])),
            categoryId="c2" if kind == "income" else "c1",
            paymentMethod=None if kind == "income" else "pix",
            amount=rnd.randint(1, 2_000_000),
            date=f"2026-{rnd.randint(1, 12):02d}-{rnd.randint(1, 28):02d}",
        )
        for i in range(2000)
    ]
    for t in txs:
        if t["paymentMethod"] is None:
            del t["paymentMethod"]
    invs = [
        inv(
            f"i{i}",
            bankId=rnd.choice(ids),
            operation=rnd.choice(["contribution", "redemption"]),
            amount=rnd.randint(1, 500_000),
            date=f"2026-{rnd.randint(1, 12):02d}-{rnd.randint(1, 28):02d}",
        )
        for i in range(300)
    ]
    session = _vault(txs, invs)
    upto = "2026-06-30"
    data = service.load_data(session)["data"]
    expected = {b["id"]: b["initialBalance"] for b in data["banks"]}
    for t in data["transactions"]:
        if t["date"] <= upto:
            expected[t["bankId"]] += t["amount"] if t["kind"] == "income" else -t["amount"]
    for i in data["investments"]:
        if i["date"] <= upto:
            expected[i["bankId"]] += (
                -i["amount"] if i["operation"] == "contribution" else i["amount"]
            )
    assert dict(_sql(session, BALANCES, upto)) == expected
    assert _sql(session, "SELECT COUNT(*) FROM banks WHERE is_primary") == [(1,)]


# ---------------------------------------------------------------- desempenho


def test_juncao_e_desfazer_com_50_mil_lancamentos():
    moved = [
        tx(
            f"t{i}",
            bankId="itau",
            amount=100 + i % 997,
            date=f"2025-{1 + i % 12:02d}-{1 + i % 28:02d}",
        )
        for i in range(50_000)
    ]
    session = _vault(moved)
    total = _sql_total(session)
    started = time.perf_counter()
    _apply(
        session,
        deletes={"banks": ["itau"]},
        upserts={
            "banks": [
                bank("nu", name="Nubank", isPrimary=True, initialBalance=470_000, updatedAt=LATER)
            ],
            "transactions": [{**t, "bankId": "nu", "updatedAt": LATER} for t in moved],
        },
    )
    merged = time.perf_counter() - started
    started = time.perf_counter()
    _apply(
        session,
        restore=True,
        upserts={
            "banks": [
                _seed_banks()[1],
                bank("nu", name="Nubank", isPrimary=True, initialBalance=450_000),
            ],
            "transactions": moved,
        },
    )
    restored = time.perf_counter() - started
    print(
        f"\n  50 mil lançamentos: junção {merged * 1000:.0f} ms, desfazer {restored * 1000:.0f} ms"
    )
    assert _sql_total(session) == total
    assert merged < limite(5) and restored < limite(5)
