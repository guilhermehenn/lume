"""Cartões de crédito e compras no cartão: formato, regras, integridade com as parcelas (que são
lançamentos), exclusões, tetos, nomes, backups antigos e a migração do formato 3."""

import pytest
from test_vaults import PASSWORD, bank, category, inv, new_vault, old_vault, reminder, state, tx

from app.vaults import models, registry, service, store


def card(id_="k1", **extra):
    return {
        "id": id_,
        "name": "Nubank Roxinho",
        "bankId": "b1",
        "closingDay": 3,
        "dueDay": 10,
        "creditLimit": 800000,
        "color": "#8A05BE",
        "createdAt": "2026-01-01T00:00:00Z",
        "updatedAt": "2026-01-01T00:00:00Z",
        **extra,
    }


def purchase(id_="p1", **extra):
    return {
        "id": id_,
        "cardId": "k1",
        "counterparty": "Magazine Luiza",
        "categoryId": "c1",
        "amount": 189900,
        "installments": 10,
        "firstInstallment": 1,
        "purchaseDate": "2026-12-07",
        "invoice": "2027-01",
        "note": "Celular",
        "createdAt": "2026-01-01T00:00:00Z",
        "updatedAt": "2026-01-01T00:00:00Z",
        **extra,
    }


def parcel(k: int, purchase_id="p1", **extra):
    """Parcela ``k`` da compra: um lançamento de despesa no crédito, na data do vencimento."""
    return tx(
        f"{purchase_id}-{k}",
        amount=18990,
        date=f"2027-{k:02d}-10" if k <= 12 else "2028-01-10",
        counterparty="Magazine Luiza",
        paymentMethod="credit",
        purchaseId=purchase_id,
        installment=k,
        **extra,
    )


def _send(session, upserts=None, deletes=None, restore=False):
    rev = service.load_data(session)["revision"]
    payload = {"baseRevision": rev, "upserts": upserts or {}, "deletes": deletes or {}}
    if restore:
        payload["restore"] = True
    return service.apply_changes(session, payload)


def _data(session):
    return service.load_data(session)["data"]


def _with_card(session):
    _send(session, {"cards": [card()]})


def _with_purchase(session, n=10):
    _send(
        session,
        {
            "cards": [card()],
            "purchases": [purchase(installments=n)],
            "transactions": [parcel(k) for k in range(1, n + 1)],
        },
    )


def test_cofre_novo_e_backup_antigo_comecam_sem_cartoes(isolated_settings):
    session = new_vault()
    data = _data(session)
    assert data["cards"] == [] and data["purchases"] == []
    assert "cards" not in state()  # backup de antes da v1.2.0


def test_compra_parcelada_grava_as_parcelas_juntas(isolated_settings):
    session = new_vault()
    _with_purchase(session)
    data = _data(session)
    assert data["cards"] == [card()]
    assert data["purchases"] == [purchase()]
    parcels = [t for t in data["transactions"] if t.get("purchaseId") == "p1"]
    assert [t["installment"] for t in parcels] == list(range(1, 11))
    assert parcels[0] == parcel(1)

    # Editar a compra: menos parcelas, as que sobram saem no mesmo lote
    _send(
        session,
        {"purchases": [purchase(installments=6, amount=113940)]},
        {"transactions": [f"p1-{k}" for k in range(7, 11)]},
    )
    assert len([t for t in _data(session)["transactions"] if t.get("purchaseId")]) == 6

    # Excluir a compra com as parcelas
    _send(session, deletes={"purchases": ["p1"], "transactions": [f"p1-{k}" for k in range(1, 7)]})
    data = _data(session)
    assert data["purchases"] == [] and [t["id"] for t in data["transactions"]] == ["t1"]


@pytest.mark.parametrize(
    ("collection", "item", "motivo"),
    [
        ("cards", card(name="  "), "name"),
        ("cards", card(closingDay=0), "closingDay"),
        ("cards", card(dueDay=32), "dueDay"),
        ("cards", card(creditLimit=0), "creditLimit"),
        ("cards", card(color="roxo"), "color"),
        ("purchases", purchase(installments=0), "installments"),
        ("purchases", purchase(installments=49), "installments"),
        ("purchases", purchase(firstInstallment=11), "primeira parcela"),
        ("purchases", purchase(amount=9, installments=10), "1 centavo"),
        ("purchases", purchase(invoice="2027-13"), "mês inválido"),
        ("purchases", purchase(invoice="2300-01"), "ano fora"),
        ("purchases", purchase(anticipated="2026-12"), "antecipação"),
        ("purchases", purchase(counterparty=" "), "counterparty"),
        ("purchases", purchase(purchaseDate="2026-02-30"), "purchaseDate"),
        ("transactions", tx("x", purchaseId="p1"), "número da parcela"),
        ("transactions", tx("x", installment=2), "número da parcela"),
        (
            "transactions",
            tx(
                "x",
                kind="income",
                paymentMethod=None,
                categoryId="c2",
                purchaseId="p1",
                installment=1,
            ),
            "sempre despesa",
        ),
        ("transactions", tx("x", purchaseId="p1", installment=49), "installment"),
    ],
)
def test_formato_invalido_e_recusado(isolated_settings, collection, item, motivo):
    session = new_vault()
    upserts = {"cards": [card()]} if collection == "purchases" else {}
    upserts[collection] = [*upserts.get(collection, []), item]
    with pytest.raises(service.ServiceError) as err:
        _send(session, upserts)
    assert err.value.code == "invalid"
    assert motivo in str(err.value)


@pytest.mark.parametrize(
    ("upserts", "deletes", "motivo"),
    [
        # Parcela de compra que não existe
        ({"transactions": [parcel(1, purchase_id="nada")]}, {}, "compra que não existe"),
        # Parcela fora da compra (11 de 10) e antes da primeira lançada
        ({"transactions": [parcel(11)]}, {}, "parcela fora"),
        (
            {"purchases": [purchase(firstInstallment=3)], "transactions": []},
            {},
            "parcela fora da compra",
        ),
        # A mesma parcela duas vezes
        ({"transactions": [parcel(2, id_override="dup")]}, {}, "duas vezes"),
        # Compra em categoria de receita ou num cartão que não existe
        ({"purchases": [purchase(categoryId="c2")]}, {}, "categoria de despesa"),
        ({"purchases": [purchase(cardId="nada")]}, {}, "cartão ou a uma categoria"),
        # Cartão num banco que não existe
        ({"cards": [card(bankId="nada")]}, {}, "banco que não existe"),
        # Excluir o que ainda está em uso
        ({}, {"purchases": ["p1"]}, "compra excluída ainda tem parcelas"),
        ({}, {"cards": ["k1"]}, "cartão excluído ainda tem compras"),
        ({}, {"banks": ["b1"]}, "banco excluído"),
        ({"categories": [category("c1", "income")]}, {}, "categoria de outro tipo"),
    ],
)
def test_integridade_entre_cartao_compra_e_parcelas(isolated_settings, upserts, deletes, motivo):
    session = new_vault()
    _with_purchase(session, n=10)
    before = _data(session)
    fixed = {}
    for name, items in upserts.items():
        fixed[name] = []
        for item in items:
            item = dict(item)
            if "id_override" in item:
                item["id"] = item.pop("id_override")
            fixed[name].append(item)
    with pytest.raises(service.ServiceError) as err:
        _send(session, fixed, deletes)
    assert motivo in str(err.value)
    assert _data(session) == before  # nada gravado pela metade


def test_backup_restaura_parcelas_mesmo_com_regras_novas(isolated_settings):
    """Um backup com cartão, compra e parcelas cria o cofre; com parcela solta, é recusado."""
    full = state(
        cards=[card()],
        purchases=[purchase(installments=3, amount=56970)],
        transactions=[tx(), *(parcel(k) for k in range(1, 4))],
    )
    session = new_vault(data=full)
    assert len(_data(session)["transactions"]) == 4
    broken = state(cards=[card()], transactions=[parcel(1)])
    with pytest.raises(store.VaultError, match="registro que não existe"):
        new_vault(name="Quebrado", data=broken)
    assert [v.name for v in registry.list_vaults()] == ["Pessoal"]


def test_compra_em_fatura_que_fechou_antes_dela_continua_aceita(isolated_settings):
    """A fatura que fechou antes da compra é recusada só pelo app (veja docs/dados.md): o cofre
    e o backup de quem gravou assim antes continuam abrindo, e a compra salva como está."""
    # Cartão que fecha dia 1 e vence dia 8: a fatura de dezembro fechou em 01/12, antes de 07/12
    legacy = purchase(installments=1, amount=540, purchaseDate="2026-12-07", invoice="2026-12")
    paid = {**parcel(1), "amount": 540, "date": "2026-12-08"}
    full = state(
        cards=[card(closingDay=1, dueDay=8)], purchases=[legacy], transactions=[tx(), paid]
    )
    session = new_vault(data=full)
    assert _data(session)["purchases"] == [legacy]
    # Salvar a compra sem trocar a fatura (lote comum, não "restore")
    edited = {**legacy, "note": "Serra", "updatedAt": "2026-12-08T12:00:00Z"}
    _send(session, {"purchases": [edited]})
    with store.connect(registry.path_for(session.vault_id), readonly=True) as conn:
        row = conn.execute("SELECT purchase_date, invoice, note FROM purchases WHERE id = 'p1'")
        assert tuple(row.fetchone()) == ("2026-12-07", "2026-12", "Serra")
        dates = conn.execute("SELECT date FROM transactions WHERE purchase_id = 'p1'").fetchall()
        assert [d[0] for d in dates] == ["2026-12-08"]


def test_nome_de_cartao_nao_se_repete(isolated_settings):
    session = new_vault()
    _with_card(session)
    with pytest.raises(service.ServiceError) as err:
        _send(session, {"cards": [card("k2", name="NUBANK roxinho")]})
    assert "já existe um cartão" in str(err.value)
    _send(session, {"cards": [card("k2", name="Inter Gold")]})
    assert len(_data(session)["cards"]) == 2


def test_excluir_cartao_tira_o_vinculo_das_parcelas_no_mesmo_lote(isolated_settings):
    """Como a tela faz: as parcelas continuam como despesas no crédito, sem a compra."""
    session = new_vault()
    _with_purchase(session, n=3)
    loose = [
        {k: v for k, v in parcel(k).items() if k not in ("purchaseId", "installment")}
        for k in range(1, 4)
    ]
    _send(session, {"transactions": loose}, {"purchases": ["p1"], "cards": ["k1"]})
    data = _data(session)
    assert data["cards"] == [] and data["purchases"] == []
    assert len(data["transactions"]) == 4
    assert all("purchaseId" not in t for t in data["transactions"])


def test_banco_que_paga_a_fatura_so_sai_com_o_cartao_movido(isolated_settings):
    session = new_vault(data=state(banks=[bank(), bank("b2", name="Inter", code="077")]))
    _with_purchase(session, n=2)
    moved = [{**parcel(k), "bankId": "b2"} for k in (1, 2)]
    # Só os lançamentos e as operações: o cartão ainda é pago pelo b1
    _send(session, {"transactions": [*moved, tx(bankId="b2")], "investments": [inv(bankId="b2")]})
    with pytest.raises(service.ServiceError) as err:
        _send(session, deletes={"banks": ["b1"]})
    assert "paga a fatura de um cartão" in str(err.value)
    _send(session, {"cards": [card(bankId="b2")]}, {"banks": ["b1"]})
    assert [b["id"] for b in _data(session)["banks"]] == ["b2"]


def test_tetos_de_cartoes_e_compras(isolated_settings, monkeypatch):
    monkeypatch.setitem(models.MAX_ITEMS, "cards", 2)
    session = new_vault()
    _send(session, {"cards": [card("k1"), card("k2", name="Outro")]})
    with pytest.raises(service.ServiceError) as err:
        _send(session, {"cards": [card("k3", name="Terceiro")]})
    assert "passaria de 2" in str(err.value)


def test_restaurar_tudo_com_cartoes_volta_cada_linha(isolated_settings):
    """O lote de "Desfazer" de apagar tudo (restore) volta cartões, compras e parcelas."""
    session = new_vault()
    _with_purchase(session, n=4)
    _send(session, {"reminders": [reminder()]})
    original = _data(session)
    everything = {k: [x["id"] for x in original[k]] for k in models.COLLECTIONS}
    keep = {"banks": ["b1"], "categories": ["c1", "c2"]}
    deletes = {k: [i for i in ids if i not in keep.get(k, [])] for k, ids in everything.items()}
    _send(session, deletes=deletes)
    assert _data(session)["cards"] == []
    upserts = {k: original[k] for k in models.COLLECTIONS if original[k]}
    _send(session, upserts, restore=True)
    assert _data(session) == original


def test_migracao_do_formato_3_cria_cartoes_e_preserva_dados(isolated_settings, monkeypatch):
    """Cofre da v1.1 (formato 3) ganha cartões, compras e as colunas da parcela ao entrar."""
    vault_id = old_vault(3, monkeypatch)
    path = registry.path_for(vault_id)
    with store.connect(path, readonly=True) as conn:
        assert store.schema_version(conn) == 3
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert {"reminders"} <= tables and "cards" not in tables
    assert registry.status(path) == "needs-update"

    session = service.login(vault_id, "ana@example.com", PASSWORD)
    with store.connect(path, readonly=True) as conn:
        assert store.schema_version(conn) == store.SCHEMA_VERSION
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    data = _data(session)
    assert data["cards"] == [] and data["purchases"] == []
    assert data["transactions"] == [
        {
            "id": "t1",
            "kind": "expense",
            "amount": 4590,
            "date": "2026-01-10",
            "bankId": "b1",
            "categoryId": "c1",
            "counterparty": "Mercado",
            "createdAt": "2026-01-01T00:00:00Z",
            "updatedAt": "2026-01-01T00:00:00Z",
        }
    ]
    _send(
        session,
        {
            "cards": [card()],
            "purchases": [purchase(installments=2, amount=37980)],
            "transactions": [parcel(1), parcel(2)],
        },
    )
    assert len(_data(session)["transactions"]) == 3
    with store.connect(path) as conn:
        assert store.migrate(conn) == 0
