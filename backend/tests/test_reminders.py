"""Lembretes (contas a pagar e a receber): formato, regras, migração do cofre e backups antigos."""

import pytest
from test_vaults import PASSWORD, new_vault, old_vault, reminder, state

from app.vaults import models, registry, service, store


def _save(session, *items, restore=False):
    rev = service.load_data(session)["revision"]
    payload = {"baseRevision": rev, "upserts": {"reminders": list(items)}, "restore": restore}
    return service.apply_changes(session, payload)


def _reminders(session):
    return service.load_data(session)["data"]["reminders"]


def test_cofre_novo_comeca_sem_lembretes(isolated_settings):
    session = new_vault()
    assert _reminders(session) == []


def test_grava_le_edita_e_exclui_lembretes(isolated_settings):
    session = new_vault()
    mensal = reminder("mensal")
    parcelado = reminder(
        "parcelado",
        title="Celular em 10x",
        counterparty="Loja do Centro",
        amount=19990,
        repeat="installments",
        dueDate="2027-01-31",
        dueDay=31,
        installments=10,
        paid=3,
    )
    informal = reminder(
        "informal",
        kind="income",
        title="Ana me deve",
        counterparty=None,
        repeat="once",
        dueDate=None,
        dueDay=None,
        amount=20000,
        paidAmount=5000,
        note="Emprestei para o conserto do carro",
    )
    _save(session, mensal, parcelado, informal)
    saved = {r["id"]: r for r in _reminders(session)}
    assert saved["parcelado"] == parcelado
    # Campos vazios não voltam (como nos lançamentos)
    assert "counterparty" not in saved["informal"]
    assert "dueDate" not in saved["informal"]
    assert saved["informal"]["paidAmount"] == 5000

    concluido = {**parcelado, "paid": 10, "doneAt": "2027-10-31T12:00:00.000Z"}
    _save(session, concluido)
    assert {r["id"]: r for r in _reminders(session)}["parcelado"]["doneAt"] == concluido["doneAt"]

    rev = service.load_data(session)["revision"]
    service.apply_changes(session, {"baseRevision": rev, "deletes": {"reminders": ["mensal"]}})
    assert sorted(r["id"] for r in _reminders(session)) == ["informal", "parcelado"]


@pytest.mark.parametrize(
    ("extra", "motivo"),
    [
        ({"dueDate": None, "dueDay": None}, "vencimento"),
        ({"repeat": "installments"}, "número de parcelas"),
        ({"repeat": "installments", "installments": 5, "paid": 6}, "mais parcelas pagas"),
        ({"installments": 5}, "parcelas só valem"),
        ({"paid": 0}, "parcelas só valem"),
        ({"paidAmount": 100}, "valor já pago"),
        ({"repeat": "once", "amount": None, "paidAmount": 100}, "valor já pago"),
        ({"repeat": "once", "amount": 1000, "paidAmount": 1001}, "maior que o valor"),
        ({"title": "   "}, "title"),
        ({"title": "x" * 61}, "title"),
        ({"amount": 0}, "amount"),
        ({"repeat": "weekly"}, "repeat"),
        ({"kind": "investment"}, "kind"),
        ({"dueDay": 0}, "dueDay"),
        ({"dueDay": 32}, "dueDay"),
        ({"repeat": "installments", "installments": 421}, "installments"),
        ({"repeat": "installments", "installments": 1}, "installments"),
        ({"dueDate": "2026-02-30"}, "dueDate"),
        ({"note": "n" * 501}, "note"),
        ({"bankId": "b1"}, "bankId"),
    ],
)
def test_lembrete_invalido_e_recusado(isolated_settings, extra, motivo):
    session = new_vault()
    with pytest.raises(service.ServiceError) as err:
        _save(session, reminder(**extra))
    assert err.value.code == "invalid"
    assert motivo in str(err.value)
    assert _reminders(session) == []


@pytest.mark.parametrize(
    ("due", "day", "ok"),
    [
        ("2027-01-10", 10, True),
        ("2027-02-28", 31, True),  # fevereiro acaba antes do dia 31
        ("2028-02-29", 30, True),  # ano bissexto
        ("2027-04-30", 31, True),
        ("2027-02-27", 31, False),  # não é o último dia: o dia não bate
        ("2027-03-10", 12, False),
        ("2027-02-28", 29, True),
    ],
)
def test_dia_combinado_bate_com_o_vencimento(isolated_settings, due, day, ok):
    session = new_vault()
    item = reminder(dueDate=due, dueDay=day)
    if ok:
        _save(session, item)
        assert _reminders(session)[0]["dueDay"] == day
    else:
        with pytest.raises(service.ServiceError) as err:
            _save(session, item)
        assert "dia do vencimento" in str(err.value)
        # Regra de formulário: um backup antigo restaurado não é recusado por ela
        _save(session, item, restore=True)
        assert _reminders(session)[0]["dueDay"] == day


def test_teto_de_lembretes(isolated_settings, monkeypatch):
    monkeypatch.setitem(models.MAX_ITEMS, "reminders", 3)
    session = new_vault()
    _save(session, *(reminder(f"r{i}") for i in range(3)))
    with pytest.raises(service.ServiceError) as err:
        _save(session, reminder("r3"))
    assert "passaria de 3" in str(err.value)


def test_lembretes_nao_contam_como_lancamentos_na_lista_de_cofres(isolated_settings):
    session = new_vault()
    _save(session, reminder("a"), reminder("b"))
    summary = registry.summary(registry.path_for(session.vault_id))
    assert summary.entries == 2  # o lançamento e o investimento de state()


def test_backup_de_antes_dos_lembretes_cria_cofre(isolated_settings):
    old = state()
    assert "reminders" not in old
    session = new_vault(data=old)
    assert _reminders(session) == []
    # E um backup novo, com lembretes, também
    session2 = new_vault(name="Outro", data=state(reminders=[reminder()]))
    assert [r["id"] for r in _reminders(session2)] == ["r1"]


def test_backup_com_lembrete_invalido_nao_cria_cofre(isolated_settings):
    # A validação do modelo recusa (a API responde 422) antes de criar qualquer arquivo
    with pytest.raises(ValueError, match="número de parcelas"):
        new_vault(data=state(reminders=[reminder(repeat="installments")]))
    assert registry.list_vaults() == []


def test_migracao_do_formato_2_cria_lembretes_e_preserva_dados(isolated_settings, monkeypatch):
    """Cofre da v1.0 (formato 2) ganha a tabela de lembretes ao entrar, sem perder nada."""
    vault_id = old_vault(2, monkeypatch)
    path = registry.path_for(vault_id)
    with store.connect(path, readonly=True) as conn:
        assert store.schema_version(conn) == 2
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert "reminders" not in tables
    assert registry.status(path) == "needs-update"

    session = service.login(vault_id, "ana@example.com", PASSWORD)
    with store.connect(path, readonly=True) as conn:
        assert store.schema_version(conn) == store.SCHEMA_VERSION
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    data = service.load_data(session)["data"]
    assert data["reminders"] == []
    assert [t["id"] for t in data["transactions"]] == ["t1"]
    _save(session, reminder())
    assert [r["id"] for r in _reminders(session)] == ["r1"]
    # A migração roda uma vez só
    with store.connect(path) as conn:
        assert store.migrate(conn) == 0
