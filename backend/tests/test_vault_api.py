"""API dos cofres de ponta a ponta (FastAPI + cookie de sessão + middleware de segurança)."""

import base64
import os
import threading

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.services import backup
from app.vaults import registry, service
from app.vaults.sessions import LOGIN_THROTTLE, MAIL_LIMIT, SESSIONS

LOCAL = "http://127.0.0.1:8765"
H = {"X-App-Request": "1"}
PASSWORD = "senha-forte-123"
NOW = "2026-01-01T00:00:00Z"

SEED = {
    "version": 1,
    "banks": [
        {
            "id": "b1",
            "name": "Nubank",
            "code": "260",
            "kind": "digital",
            "color": "#8A05BE",
            "initialBalance": 0,
            "isPrimary": True,
            "createdAt": NOW,
            "updatedAt": NOW,
        }
    ],
    "categories": [
        {
            "id": "c1",
            "kind": "expense",
            "nameKey": "groceries",
            "icon": "cart",
            "color": "#30D158",
            "createdAt": NOW,
            "updatedAt": NOW,
        }
    ],
    "transactions": [],
    "investments": [],
    "reports": [],
}


@pytest.fixture(autouse=True)
def _clean():
    SESSIONS.clear()
    LOGIN_THROTTLE._failures.clear()
    MAIL_LIMIT._events.clear()
    yield
    SESSIONS.clear()


@pytest.fixture
def client():
    with TestClient(create_app(), base_url=LOCAL) as test_client:
        yield test_client


def create(client, name="Pessoal", email="maria@example.com"):
    return client.post(
        "/api/vaults",
        headers=H,
        json={
            "name": name,
            "firstName": "Maria",
            "lastName": "Souza",
            "email": email,
            "password": PASSWORD,
            "data": SEED,
            "settings": {"language": "pt", "theme": "dark"},
        },
    )


def test_fluxo_completo(client):
    assert client.get("/api/vaults").json() == []
    assert client.get("/api/session").status_code == 401

    created = create(client)
    assert created.status_code == 201, created.text
    cookie = created.headers["set-cookie"]
    assert "lume_session=" in cookie
    assert "HttpOnly" in cookie
    assert "SameSite=strict" in cookie or "samesite=strict" in cookie.lower()
    info = created.json()
    vault_id = info["vault"]["id"]
    assert info["account"]["firstName"] == "Maria"
    assert info["revision"] == 1

    # dados e gravação por diferenças
    data = client.get("/api/vault/data").json()
    assert data["data"]["banks"][0]["name"] == "Nubank"
    tx = {
        "id": "t1",
        "kind": "expense",
        "amount": 4590,
        "date": "2026-01-10",
        "bankId": "b1",
        "categoryId": "c1",
        "counterparty": "Padaria",
        "createdAt": NOW,
        "updatedAt": NOW,
    }
    saved = client.post(
        "/api/vault/changes", headers=H, json={"baseRevision": 1, "upserts": {"transactions": [tx]}}
    )
    assert saved.json() == {"revision": 2}
    conflict = client.post(
        "/api/vault/changes",
        headers=H,
        json={"baseRevision": 1, "deletes": {"transactions": ["t1"]}},
    )
    assert conflict.status_code == 409
    assert conflict.json()["detail"] == {
        "code": "conflict",
        "message": "Os dados mudaram em outra janela.",
        "revision": 2,
    }
    bad = client.post(
        "/api/vault/changes",
        headers=H,
        json={"baseRevision": 2, "upserts": {"transactions": [{**tx, "amount": -1}]}},
    )
    assert bad.status_code == 422
    assert bad.json()["detail"]["code"] == "invalid"

    # configurações
    assert (
        client.put("/api/vault/settings", headers=H, json={"theme": "light"}).json()["theme"]
        == "light"
    )

    # sair e entrar de novo
    assert client.delete("/api/session", headers=H).status_code == 204
    assert client.get("/api/vault/data").status_code == 401
    wrong = client.post(
        f"/api/vaults/{vault_id}/session",
        headers=H,
        json={"email": "maria@example.com", "password": "x"},
    )
    assert wrong.status_code == 401
    assert wrong.json()["detail"]["code"] == "bad-credentials"
    ok = client.post(
        f"/api/vaults/{vault_id}/session",
        headers=H,
        json={"email": "MARIA@example.com", "password": PASSWORD},
    )
    assert ok.status_code == 200
    assert ok.json()["settings"]["theme"] == "light"
    assert len(client.get("/api/vault/data").json()["data"]["transactions"]) == 1

    listed = client.get("/api/vaults").json()
    assert listed[0]["name"] == "Pessoal"
    assert listed[0]["entries"] == 1
    assert "email" not in listed[0]


def test_escrita_exige_cabecalho_e_origem(client):
    assert create(client).status_code == 201
    no_header = client.post("/api/vault/changes", json={"baseRevision": 1})
    assert no_header.status_code == 403
    other_site = client.post(
        "/api/vault/changes",
        headers={**H, "Origin": "https://malicioso.example"},
        json={"baseRevision": 1},
    )
    assert other_site.status_code == 403
    assert client.post("/api/vaults", json={}).status_code == 403


def test_cookie_de_outro_cofre_nao_vale_e_troca_de_cofre(client):
    a = create(client, "A").json()["vault"]["id"]
    b = create(client, "B").json()["vault"]["id"]
    assert client.get("/api/session").json()["vault"]["id"] == b
    client.post(
        f"/api/vaults/{a}/session",
        headers=H,
        json={"email": "maria@example.com", "password": PASSWORD},
    )
    assert client.get("/api/session").json()["vault"]["id"] == a
    assert len(SESSIONS._sessions) == 1  # a sessão anterior foi encerrada
    # a aba que ainda mostra o cofre B não grava no A
    stale = client.post(
        "/api/vault/changes", headers={**H, "X-Vault-Id": b}, json={"baseRevision": 1}
    )
    assert stale.status_code == 409
    assert stale.json()["detail"]["code"] == "vault-changed"
    assert client.get("/api/vault/data", headers={"X-Vault-Id": a}).status_code == 200
    client.cookies.set("lume_session", "inventado")
    assert client.get("/api/vault/data").status_code == 401


def test_muitas_tentativas_devolve_429(client):
    vault_id = create(client).json()["vault"]["id"]
    client.delete("/api/session", headers=H)
    for _ in range(6):
        client.post(
            f"/api/vaults/{vault_id}/session",
            headers=H,
            json={"email": "maria@example.com", "password": "errada"},
        )
    blocked = client.post(
        f"/api/vaults/{vault_id}/session",
        headers=H,
        json={"email": "maria@example.com", "password": PASSWORD},
    )
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) > 0
    assert blocked.json()["detail"]["retryAfter"] > 0


def test_cofre_inexistente(client):
    resp = client.post(
        "/api/vaults/" + "a" * 32 + "/session",
        headers=H,
        json={"email": "a@b.co", "password": "x" * 8},
    )
    assert resp.status_code == 404
    assert client.post(
        "/api/vaults/../session", headers=H, json={"email": "a@b.co", "password": "x"}
    ).status_code in (404, 405)


def test_minha_conta_senha_e_email(client, monkeypatch):
    create(client)
    acc = client.get("/api/account").json()
    assert acc["email"] == "maria@example.com"
    assert acc["mail"] is None
    photo = "data:image/png;base64," + base64.b64encode(b"\x89PNG fake").decode()
    updated = client.put(
        "/api/account",
        headers=H,
        json={
            "firstName": "Maria",
            "lastName": "Souza",
            "email": "maria@example.com",
            "photo": photo,
        },
    )
    assert updated.status_code == 200
    assert updated.json()["photo"] == photo
    kept = client.put(
        "/api/account",
        headers=H,
        json={"firstName": "Maria", "lastName": "H.", "email": "maria@example.com"},
    )
    assert kept.json()["photo"] == photo  # sem "photo" no corpo, a foto fica
    need_password = client.put(
        "/api/account", headers=H, json={"firstName": "Maria", "email": "novo@example.com"}
    )
    assert need_password.status_code == 403
    weak = client.post(
        "/api/account/password", headers=H, json={"currentPassword": PASSWORD, "newPassword": "123"}
    )
    assert weak.status_code == 422
    assert weak.json()["detail"]["code"] == "weak-password-short"
    changed = client.post(
        "/api/account/password",
        headers=H,
        json={"currentPassword": PASSWORD, "newPassword": "nova-senha-456"},
    )
    assert changed.json() == {"closedSessions": 0}
    assert client.get("/api/account").status_code == 200  # esta sessão continua

    mail = client.put(
        "/api/account/mail",
        headers=H,
        json={"provider": "gmail", "username": "maria@gmail.com", "password": "app-pass"},
    )
    assert mail.status_code == 200
    assert mail.json()["host"] == "smtp.gmail.com"
    assert mail.json()["hasPassword"] is True
    assert "password" not in mail.json()

    sent = []
    monkeypatch.setattr(
        "app.services.mailer.send", lambda config, outgoing: sent.append((config, outgoing))
    )
    attachment = {
        "filename": "../../lume-ir-2026.xlsx",
        "contentType": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "data": base64.b64encode(b"PK\x03\x04").decode(),
    }
    resp = client.post(
        "/api/mail/send",
        headers=H,
        json={"subject": "Planilha", "text": "Segue", "attachments": [attachment]},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"to": "maria@example.com"}
    config, outgoing = sent[0]
    assert config.password == "app-pass"
    assert outgoing.attachments[0].filename == "_.._lume-ir-2026.xlsx"
    assert outgoing.attachments[0].data == b"PK\x03\x04"
    assert client.post("/api/account/mail/test", headers=H).json() == {"to": "maria@example.com"}

    def fail(config, outgoing):
        from app.services.mailer import MailError

        raise MailError("auth", "recusou")

    monkeypatch.setattr("app.services.mailer.send", fail)
    refused = client.post("/api/account/mail/test", headers=H)
    assert refused.status_code == 502
    assert refused.json()["detail"]["code"] == "mail-auth"
    assert client.delete("/api/account/mail", headers=H).status_code == 204
    assert (
        client.post("/api/account/mail/test", headers=H).json()["detail"]["code"]
        == "mail-not-configured"
    )


def test_renomear_e_excluir(client):
    create(client)
    assert client.patch("/api/vault", headers=H, json={"name": "Casa"}).json()["name"] == "Casa"
    assert (
        client.post("/api/vault/delete", headers=H, json={"password": "errada"}).status_code == 403
    )
    assert (
        client.post("/api/vault/delete", headers=H, json={"password": PASSWORD}).status_code == 204
    )
    assert client.get("/api/vaults").json() == []
    assert client.get("/api/session").status_code == 401


class _ArquivoPreso:
    """Um arquivo aberto por outro programa, como no Windows (o antivírus, por exemplo, lendo o
    cofre logo depois de uma gravação): enquanto preso, não troca de nome nem é apagado."""

    def __init__(self, monkeypatch):
        self._presos: set[str] = set()
        for name in ("rename", "replace", "unlink", "remove"):
            monkeypatch.setattr(os, name, self._guarda(getattr(os, name)))

    def _guarda(self, original):
        def chamada(path, *args, **kwargs):
            if os.path.abspath(os.fspath(path)) in self._presos:
                exc = PermissionError(13, "O arquivo já está sendo usado por outro processo")
                exc.winerror = 32
                raise exc
            return original(path, *args, **kwargs)

        return chamada

    def prender(self, path, segundos=None):
        key = os.path.abspath(os.fspath(path))
        self._presos.add(key)
        if segundos is not None:
            threading.Timer(segundos, self._presos.discard, (key,)).start()

    def soltar(self, path):
        self._presos.discard(os.path.abspath(os.fspath(path)))


def _id_do_cofre(client):
    return client.get("/api/vaults").json()[0]["id"]


def test_excluir_com_o_arquivo_preso_por_um_instante(client, monkeypatch):
    # No Windows, excluir logo depois de gravar dava erro 500 (WinError 32: outro programa lendo
    # o cofre), e ficava uma cópia solta na lixeira, com o cofre ainda na lista.
    create(client)
    vault_id = _id_do_cofre(client)
    _ArquivoPreso(monkeypatch).prender(registry.path_for(vault_id), segundos=0.3)
    resp = client.post("/api/vault/delete", headers=H, json={"password": PASSWORD})
    assert resp.status_code == 204
    assert client.get("/api/vaults").json() == []
    assert len(list(registry.trash_dir().glob(f"{vault_id}_*.db"))) == 1


def test_excluir_com_o_arquivo_preso_nao_muda_nada(client, monkeypatch):
    create(client)
    vault_id = _id_do_cofre(client)
    path = registry.path_for(vault_id)
    monkeypatch.setattr(registry, "BUSY_WAIT_SECONDS", 0.2, raising=False)
    preso = _ArquivoPreso(monkeypatch)
    preso.prender(path)
    resp = client.post("/api/vault/delete", headers=H, json={"password": PASSWORD})
    assert resp.status_code == 503
    assert resp.json()["detail"]["code"] == "storage"
    # O cofre continua na lista e aberto (a sessão volta), sem cópia solta na lixeira.
    assert [v["id"] for v in client.get("/api/vaults").json()] == [vault_id]
    assert client.get("/api/session").status_code == 200
    assert list(registry.trash_dir().glob(f"{vault_id}_*.db")) == []
    # Solto o arquivo, a mesma sessão exclui.
    preso.soltar(path)
    resp = client.post("/api/vault/delete", headers=H, json={"password": PASSWORD})
    assert resp.status_code == 204
    assert client.get("/api/vaults").json() == []
    assert client.get("/api/session").status_code == 401


def test_excluir_sem_conseguir_a_copia_de_seguranca(client, monkeypatch):
    # Disco cheio na cópia antes de excluir: era erro 500. Sem a cópia, nada é excluído.
    create(client)

    def sem_espaco(*_args, **_kwargs):
        raise backup.BackupError("database or disk is full")

    monkeypatch.setattr(service.backup, "create_backup", sem_espaco)
    resp = client.post("/api/vault/delete", headers=H, json={"password": PASSWORD})
    assert resp.status_code == 503
    assert resp.json()["detail"]["code"] == "storage"
    assert len(client.get("/api/vaults").json()) == 1
    assert client.get("/api/session").status_code == 200


def test_criar_com_dados_invalidos(client):
    resp = client.post(
        "/api/vaults",
        headers=H,
        json={
            "name": "X",
            "firstName": "A",
            "email": "a@b.co",
            "password": PASSWORD,
            "data": {**SEED, "transactions": [{"id": "t"}]},
        },
    )
    assert resp.status_code == 422
    assert client.get("/api/vaults").json() == []


def test_redefinir_senha_pelo_terminal(client, capsys):
    from app import cli

    vault_id = create(client).json()["vault"]["id"]
    client.put(
        "/api/account/mail",
        headers=H,
        json={"provider": "gmail", "username": "g@gmail.com", "password": "app"},
    )
    client.delete("/api/session", headers=H)
    assert cli.main(["cofres"]) == 0
    assert "Pessoal" in capsys.readouterr().out
    assert cli.main(["redefinir-senha", "--cofre", "Pessoal", "--senha", "curta"]) == 1
    assert "pelo menos 8 caracteres" in capsys.readouterr().err
    # Cada regra com a sua mensagem (antes, todas diziam "pelo menos 8 caracteres").
    assert cli.main(["redefinir-senha", "--cofre", "Pessoal", "--senha", " abcdefgh"]) == 1
    assert "não pode começar nem terminar com espaço" in capsys.readouterr().err
    assert cli.main(["redefinir-senha", "--cofre", "Pessoal", "--senha", "x" * 201]) == 1
    assert "longa demais" in capsys.readouterr().err
    assert cli.main(["redefinir-senha", "--cofre", vault_id[:8], "--senha", "nova-senha-789"]) == 0
    assert "código de recuperação antigo não vale mais" in capsys.readouterr().out
    session = service.login(vault_id, "maria@example.com", "nova-senha-789")
    assert service.account(session)["mail"]["hasPassword"] is False  # precisa digitar de novo
    assert cli.main(["backups", "--cofre", "Pessoal"]) == 0
    assert "before-reset" in capsys.readouterr().out


@pytest.mark.parametrize("damage", ["inicio-zerado", "outro-conteudo", "cortado"])
def test_restaurar_cofre_danificado_pelo_terminal(client, capsys, damage):
    """A lista de cofres manda restaurar um cofre danificado pelo terminal, com o começo do id. O
    restore fazia antes a cópia "pre-restore" pelo SQLite, que falha num arquivo danificado, e
    não restaurava nada."""
    from app import cli

    vault_id = create(client).json()["vault"]["id"]
    client.delete("/api/session", headers=H)
    assert cli.main(["backup", "--cofre", vault_id[:8]]) == 0
    path = registry.path_for(vault_id)
    raw = path.read_bytes()
    damaged = {
        "inicio-zerado": b"\0" * 4096 + raw[4096:],
        "outro-conteudo": b"isto nao e um banco" * 300,
        "cortado": raw[: len(raw) // 2],
    }[damage]
    path.write_bytes(damaged)
    assert registry.summary(path).status == "error"
    capsys.readouterr()

    assert cli.main(["restore", "--latest", "--cofre", vault_id[:8], "--yes"]) == 0
    out = capsys.readouterr().out
    assert "Restauração concluída" in out
    assert "danificado" in out
    assert registry.summary(path).status == "ok"
    assert service.login(vault_id, "maria@example.com", PASSWORD).vault_id == vault_id
    # O arquivo como estava fica guardado, fora da lista de backups.
    kept = list(registry.vault_backups_dir(vault_id).glob("*.danificado"))
    assert [p.read_bytes() for p in kept] == [damaged]
    assert cli.main(["backups", "--cofre", vault_id[:8]]) == 0
    assert ".danificado" not in capsys.readouterr().out
    LOGIN_THROTTLE.success(vault_id)


def test_codigo_de_recuperacao_pela_api(client):
    created = create(client)
    code = created.json()["recoveryCode"]
    vault_id = created.json()["vault"]["id"]
    assert created.json()["account"]["recovery"]["confirmed"] is False
    assert client.post("/api/account/recovery-code/confirm", headers=H).json()["confirmed"]
    client.delete("/api/session", headers=H)

    body = {"email": "maria@example.com", "recoveryCode": "X" * 20, "newPassword": "nova-senha-1"}
    wrong = client.post(f"/api/vaults/{vault_id}/recover", headers=H, json=body)
    assert wrong.status_code == 401
    assert wrong.json()["detail"]["code"] == "bad-recovery"
    weak = client.post(
        f"/api/vaults/{vault_id}/recover", headers=H, json={**body, "newPassword": "curta"}
    )
    assert weak.json()["detail"]["code"] == "weak-password-short"
    ok = client.post(
        f"/api/vaults/{vault_id}/recover", headers=H, json={**body, "recoveryCode": code}
    )
    assert ok.status_code == 200
    assert "lume_session=" in ok.headers["set-cookie"]
    assert ok.json()["recoveryCode"] != code
    assert client.get("/api/vault/data").status_code == 200

    bad = client.post("/api/account/recovery-code", headers=H, json={"currentPassword": "x" * 9})
    assert bad.status_code == 403
    fresh = client.post(
        "/api/account/recovery-code", headers=H, json={"currentPassword": "nova-senha-1"}
    )
    assert len(fresh.json()["recoveryCode"]) == 23


def test_erro_de_disco_vira_mensagem_amigavel(client, monkeypatch):
    import sqlite3

    create(client)

    def full(*_args, **_kwargs):
        raise sqlite3.OperationalError("database or disk is full")

    monkeypatch.setattr(service, "apply_changes", full)
    resp = client.post("/api/vault/changes", headers=H, json={"baseRevision": 1})
    assert resp.status_code == 503
    assert resp.json()["detail"]["code"] == "storage"


def test_nome_repetido_pela_api(client):
    assert create(client, "Pessoal").status_code == 201
    again = create(client, "pessoal")
    assert again.status_code == 422
    assert again.json()["detail"]["code"] == "name-taken"
