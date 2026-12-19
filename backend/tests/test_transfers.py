"""Transferências entre contas (saque, depósito, entre bancos): formato, integridade com os bancos,
exclusões, tetos, backups antigos, o resumo do cofre e a migração do formato 4."""

import pytest
from test_vaults import PASSWORD, bank, new_vault, old_vault, state

from app.vaults import models, registry, service, store

NOW = "2026-01-01T00:00:00Z"


def wallet(id_="w1", **extra):
    """A Carteira: dinheiro em espécie, sem código."""
    return bank(
        id_, name="Carteira", code=None, kind="cash", color="#34C759", initialBalance=0, **extra
    )


def transfer(id_="r1", **extra):
    return {
        "id": id_,
        "amount": 20000,
        "date": "2026-01-15",
        "fromBankId": "b1",
        "toBankId": "w1",
        "note": "Caixa eletrônico",
        "createdAt": NOW,
        "updatedAt": NOW,
        **extra,
    }


def _send(session, upserts=None, deletes=None, restore=False):
    rev = service.load_data(session)["revision"]
    payload = {"baseRevision": rev, "upserts": upserts or {}, "deletes": deletes or {}}
    if restore:
        payload["restore"] = True
    return service.apply_changes(session, payload)


def _data(session):
    return service.load_data(session)["data"]


def _vault():
    data = state(banks=[bank(), wallet()])
    data["banks"][1].pop("code")
    return new_vault(data=data)


def test_cofre_novo_e_backup_antigo_comecam_sem_transferencias(isolated_settings):
    session = new_vault()
    assert _data(session)["transfers"] == []
    assert "transfers" not in state()  # backup de antes da v1.3.0


def test_saque_e_deposito_sao_gravados_e_editados(isolated_settings):
    session = _vault()
    _send(
        session,
        {
            "transfers": [
                transfer(),
                transfer("r2", fromBankId="w1", toBankId="b1", amount=5000, note=None),
            ]
        },
    )
    data = _data(session)
    saque = transfer()
    deposito = {
        k: v
        for k, v in transfer("r2", fromBankId="w1", toBankId="b1", amount=5000).items()
        if k != "note"
    }
    assert data["transfers"] == [saque, deposito]

    _send(session, {"transfers": [transfer(amount=25000, updatedAt="2026-01-02T00:00:00Z")]})
    assert _data(session)["transfers"][0]["amount"] == 25000
    _send(session, deletes={"transfers": ["r2"]})
    assert [r["id"] for r in _data(session)["transfers"]] == ["r1"]


@pytest.mark.parametrize(
    ("item", "motivo"),
    [
        (transfer(toBankId="b1"), "duas contas diferentes"),
        (transfer(amount=0), "amount"),
        (transfer(amount=-100), "amount"),
        (transfer(date="2026-02-30"), "date"),
        (transfer(date="2300-01-01"), "date"),
        (transfer(note="x" * 501), "note"),
        (transfer(fromBankId=""), "fromBankId"),
    ],
)
def test_formato_invalido_e_recusado(isolated_settings, item, motivo):
    session = _vault()
    with pytest.raises(service.ServiceError) as err:
        _send(session, {"transfers": [item]})
    assert err.value.code == "invalid"
    assert motivo in str(err.value)
    assert _data(session)["transfers"] == []


def test_banco_que_nao_existe_e_recusado(isolated_settings):
    session = _vault()
    with pytest.raises(service.ServiceError) as err:
        _send(session, {"transfers": [transfer(toBankId="nada")]})
    assert "banco que não existe" in str(err.value)


def test_banco_com_transferencias_so_sai_com_elas_movidas(isolated_settings):
    """Excluir a Carteira com um saque é recusado; com o saque fora (junção), sai no mesmo lote."""
    session = _vault()
    _send(session, {"transfers": [transfer()]})
    for gone in ("w1", "b1"):
        with pytest.raises(service.ServiceError) as err:
            _send(session, deletes={"banks": [gone]})
        assert "banco excluído ainda tem lançamentos" in str(err.value)
    # Junção da Carteira no b1: o saque ficaria do b1 para o b1 e sai junto
    _send(session, deletes={"transfers": ["r1"], "banks": ["w1"]})
    data = _data(session)
    assert [b["id"] for b in data["banks"]] == ["b1"] and data["transfers"] == []


def test_teto_de_transferencias(isolated_settings, monkeypatch):
    monkeypatch.setitem(models.MAX_ITEMS, "transfers", 2)
    session = _vault()
    _send(session, {"transfers": [transfer("r1"), transfer("r2")]})
    with pytest.raises(service.ServiceError) as err:
        _send(session, {"transfers": [transfer("r3")]})
    assert "passaria de 2" in str(err.value)


def test_backup_com_transferencias_e_restaurar_tudo(isolated_settings):
    full = state(banks=[bank(), wallet()], transfers=[transfer()])
    full["banks"][1].pop("code")
    session = new_vault(data=full)
    original = _data(session)
    assert original["transfers"] == [transfer()]
    # Backup com transferência para um banco que não está no arquivo: recusado inteiro
    broken = state(transfers=[transfer()])
    with pytest.raises(store.VaultError, match="registro que não existe"):
        new_vault(name="Quebrado", data=broken)

    # "Apagar tudo" e o "Desfazer" (restore) voltam cada linha
    everything = {k: [x["id"] for x in original[k]] for k in models.COLLECTIONS}
    keep = {"banks": ["b1", "w1"], "categories": ["c1", "c2"]}
    _send(
        session,
        deletes={k: [i for i in ids if i not in keep.get(k, [])] for k, ids in everything.items()},
    )
    assert _data(session)["transfers"] == []
    _send(session, {k: original[k] for k in models.COLLECTIONS if original[k]}, restore=True)
    assert _data(session) == original


def test_resumo_do_cofre_conta_as_transferencias(isolated_settings):
    session = _vault()
    _send(session, {"transfers": [transfer("r1"), transfer("r2")]})
    vault = next(v for v in registry.list_vaults() if v.name == "Pessoal")
    assert vault.entries == 1 + 1 + 2  # lançamento + operação + transferências
    assert session is not None


def test_migracao_do_formato_4_cria_transferencias_e_preserva_dados(isolated_settings, monkeypatch):
    """Cofre da v1.2 (formato 4) ganha a tabela de transferências ao entrar."""
    vault_id = old_vault(4, monkeypatch)
    path = registry.path_for(vault_id)
    with store.connect(path, readonly=True) as conn:
        assert store.schema_version(conn) == 4
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert {"cards", "purchases"} <= tables and "transfers" not in tables
    assert registry.status(path) == "needs-update"

    session = service.login(vault_id, "ana@example.com", PASSWORD)
    with store.connect(path, readonly=True) as conn:
        assert store.schema_version(conn) == store.SCHEMA_VERSION == 5
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    data = _data(session)
    assert data["transfers"] == [] and len(data["transactions"]) == 1
    _send(session, {"banks": [wallet()]})
    _send(session, {"transfers": [transfer()]})
    assert len(_data(session)["transfers"]) == 1
    with store.connect(path) as conn:
        assert store.migrate(conn) == 0
