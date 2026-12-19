"""Minha conta, sair, trocar de cofre e ocultar valores, do lado do servidor.

Sessões vencidas saem da memória (com a chave do cofre), a troca de senha conta só sessões
valendo, a troca de e-mail com senha errada não grava nada, sair encerra a sessão e apaga o
cookie, a foto precisa ser do tipo declarado, o servidor SMTP só aceita um nome de servidor,
remover o e-mail de envio desliga a cópia por e-mail na mesma gravação, a espera depois de várias
senhas erradas vale para todas as ações (com o tempo na resposta), o perfil devolvido é o gravado
e a lista de cofres continua rápida com cofres grandes.
"""

import base64
import re
import shutil
import smtplib
import sqlite3
import time
from pathlib import Path

import pytest
from desempenho import limite
from fastapi.testclient import TestClient
from test_vault_api import LOCAL, H, create
from test_vault_api import PASSWORD as API_PASSWORD
from test_vaults import NOW, PASSWORD, new_vault, state, tx

from app.main import create_app
from app.services import mailer
from app.vaults import registry, service, store
from app.vaults.sessions import LOGIN_THROTTLE, SESSIONS, SessionStore

# ---------------------------------------------------------------- sessões


def test_sessoes_vencidas_saem_da_memoria_com_a_chave():
    clock = [0.0]
    sessions = SessionStore(idle=60, maximum=600, clock=lambda: clock[0])
    old = [sessions.create("v", "o", b"k" * 32) for _ in range(5)]
    assert len(sessions) == 5
    clock[0] = 61  # todas passaram de 1 minuto sem uso
    fresh = sessions.create("v", "o", b"n" * 32)
    # As vencidas saem da memória sem esperar o mesmo cookie voltar (abas fechadas).
    assert len(sessions) == 1
    assert all(sessions.get(s.token) is None for s in old)
    assert sessions.get(fresh.token) is fresh


def test_troca_de_senha_conta_so_as_sessoes_que_valiam():
    clock = [0.0]
    sessions = SessionStore(idle=60, maximum=600, clock=lambda: clock[0])
    sessions.create("v", "o", b"k")  # vai vencer
    clock[0] = 50
    alive = sessions.create("v", "o", b"k")
    other_vault = sessions.create("w", "o", b"k")
    mine = sessions.create("v", "o", b"k")
    clock[0] = 100
    # Só a sessão viva conta como "outra sessão encerrada".
    assert sessions.revoke_vault("v", keep=mine.token) == 1
    assert sessions.get(alive.token) is None
    assert sessions.get(mine.token) is mine
    assert sessions.get(other_vault.token) is other_vault


# ---------------------------------------------------------------- minha conta


def test_troca_de_email_com_senha_errada_nao_grava_nada():
    session = new_vault()
    with pytest.raises(service.ServiceError) as err:
        service.update_account(
            session,
            first_name="Outro",
            last_name="Nome",
            email="novo@example.com",
            current_password="senha errada",
        )
    assert err.value.code == "bad-password"
    acc = service.account(session)
    assert (acc["firstName"], acc["lastName"], acc["email"]) == (
        "Maria",
        "Souza",
        "maria@example.com",
    )
    LOGIN_THROTTLE.success(session.vault_id)


def test_mesmo_email_com_maiusculas_e_espacos_nao_pede_senha():
    session = new_vault()
    acc = service.update_account(
        session, first_name="Maria", last_name="H", email="  MARIA@Example.com "
    )
    assert acc["firstName"] == "Maria"
    assert (
        service.login(session.vault_id, "maria@example.com", PASSWORD).vault_id == session.vault_id
    )


def test_troca_de_email_entra_no_limite_de_tentativas():
    session = new_vault()
    LOGIN_THROTTLE.success(session.vault_id)
    for _ in range(6):  # 5 erros sem espera; do 6º em diante, espera
        with pytest.raises(service.ServiceError):
            service.update_account(
                session,
                first_name="G",
                last_name="",
                email="x@example.com",
                current_password="errada",
            )
    with pytest.raises(service.ServiceError) as err:
        service.update_account(
            session, first_name="G", last_name="", email="x@example.com", current_password=PASSWORD
        )
    assert err.value.code == "throttled"  # nem com a senha certa, até passar a espera
    LOGIN_THROTTLE.success(session.vault_id)


def test_troca_de_email_sem_senha_nao_conta_como_tentativa():
    """Uma janela antiga salvando o nome mandava o e-mail de antes (trocado em outra janela), sem
    senha: contava como senha errada, e algumas vezes assim travavam a entrada no cofre."""
    session = new_vault()
    LOGIN_THROTTLE.success(session.vault_id)
    for _ in range(8):
        with pytest.raises(service.ServiceError) as err:
            service.update_account(session, first_name="G", last_name="", email="x@example.com")
        assert err.value.code == "bad-password"
    assert LOGIN_THROTTLE.wait_seconds(session.vault_id) == 0
    LOGIN_THROTTLE.success(session.vault_id)


def test_troca_de_email_vale_para_entrar_e_o_antigo_nao():
    session = new_vault()
    service.update_account(
        session, first_name="G", last_name="", email="novo@example.com", current_password=PASSWORD
    )
    assert service.login(session.vault_id, "novo@example.com", PASSWORD)
    with pytest.raises(service.ServiceError) as err:
        service.login(session.vault_id, "maria@example.com", PASSWORD)
    assert err.value.code == "bad-credentials"
    LOGIN_THROTTLE.success(session.vault_id)


@pytest.mark.parametrize("name", ["casa", "  CASA ", "Cása"])
def test_renomear_para_nome_de_outro_cofre_e_recusado(name):
    new_vault(name="Casa", email="a@example.com")
    other = new_vault(name="Pessoal", email="b@example.com")
    with pytest.raises(registry.RegistryError) as err:
        service.rename(other, name)
    assert err.value.code == "name-taken"
    assert service.rename(other, "  Viagens  ")["name"] == "Viagens"
    with pytest.raises(registry.RegistryError) as err:
        service.rename(other, "   ")
    assert err.value.code == "invalid-name"


def test_ocultar_valores_e_de_cada_cofre():
    a = new_vault(name="A", email="a@example.com")
    b = new_vault(name="B", email="b@example.com")
    service.update_settings(a, {"hideValues": True})
    assert service.session_info(a)["settings"]["hideValues"] is True
    assert service.session_info(b)["settings"]["hideValues"] is False


def test_excluir_encerra_as_sessoes_e_o_nome_fica_livre():
    session = new_vault(name="Casa")
    other_tab = service.login(session.vault_id, "maria@example.com", PASSWORD)
    service.delete_vault(session, PASSWORD)
    assert SESSIONS.get(session.token) is None and SESSIONS.get(other_tab.token) is None
    assert [v.name for v in registry.list_vaults()] == []
    backups = list(registry.vault_backups_dir(session.vault_id).glob("*before-delete*.db"))
    assert len(backups) == 1
    again = new_vault(name="Casa")
    assert again.vault_id != session.vault_id


# ---------------------------------------------------------------- lista de cofres


def test_lista_de_20_cofres_grandes_e_rapida():
    """A tela de escolha (ao sair e ao trocar de cofre) abre cada cofre e conta os lançamentos."""
    many = [
        tx(
            f"t{i:06d}",
            amount=100 + i,
            date=f"{2000 + i % 27}-{1 + i % 12:02d}-{1 + i % 28:02d}",
            createdAt=NOW,
        )
        for i in range(100_000)
    ]
    session = new_vault(data=state(transactions=many, investments=[]))
    source = registry.path_for(session.vault_id)
    with store.connect(source) as conn:
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    for i in range(19):
        copy = source.with_name(f"{i:032x}.db")
        shutil.copy(source, copy)
        conn = sqlite3.connect(copy)
        conn.execute("UPDATE meta SET value = ? WHERE key = 'name'", (f"Cofre {i}",))
        conn.commit()
        conn.close()
    registry.list_vaults()
    started = time.perf_counter()
    found = registry.list_vaults()
    elapsed = time.perf_counter() - started
    print(f"\n  lista de 20 cofres com 100 mil lançamentos cada: {elapsed * 1000:.0f} ms")
    assert len(found) == 20 and all(v.entries == 100_000 for v in found)
    assert elapsed < limite(1.5)


# ---------------------------------------------------------------- pela API


@pytest.fixture
def client():
    with TestClient(create_app(), base_url=LOCAL) as c:
        yield c


def test_sair_encerra_a_sessao_e_apaga_o_cookie(client):
    create(client)
    assert client.get("/api/session").status_code == 200
    assert client.delete("/api/session").status_code == 403  # sem o cabeçalho do app, nada feito
    assert client.get("/api/session").status_code == 200
    resp = client.delete("/api/session", headers=H)
    assert resp.status_code == 204
    cookie = resp.headers.get("set-cookie", "")
    assert cookie.startswith("lume_session=") and "Max-Age=0" in cookie
    assert client.get("/api/session").status_code == 401
    assert client.get("/api/vault/data").status_code == 401
    # Sair de novo (outra aba, clique duplo) não dá erro.
    assert client.delete("/api/session", headers=H).status_code == 204


def _data_url(kind: str, raw: bytes) -> str:
    return f"data:image/{kind};base64," + base64.b64encode(raw).decode()


JPEG = b"\xff\xd8\xff\xe0" + b"\0" * 200
PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 200
WEBP = b"RIFF\x10\0\0\0WEBPVP8 " + b"\0" * 200


def _owner_row(session) -> dict:
    conn = sqlite3.connect(registry.path_for(session.vault_id))
    conn.row_factory = sqlite3.Row
    try:
        return dict(conn.execute("SELECT * FROM owner").fetchone())
    finally:
        conn.close()


# ---------------------------------------------------------------- foto


@pytest.mark.parametrize(("kind", "raw"), [("jpeg", JPEG), ("png", PNG), ("webp", WEBP)])
def test_foto_do_tipo_declarado_e_aceita(kind, raw):
    session = new_vault()
    photo = _data_url(kind, raw)
    acc = service.update_account(
        session, first_name="Maria", last_name="", email="maria@example.com", photo=photo
    )
    assert acc["photo"] == photo
    assert _owner_row(session)["photo"] == photo


@pytest.mark.parametrize(
    "photo",
    [
        _data_url("jpeg", b"<svg onload=alert(1)>" + b"\0" * 50),  # texto rotulado como imagem
        _data_url("jpeg", PNG),  # PNG dizendo ser JPEG
        _data_url("png", JPEG),
        _data_url("webp", b"RIFF\0\0\0\0AVI " + b"\0" * 50),
        _data_url("jpeg", b""),
    ],
)
def test_foto_com_conteudo_de_outro_tipo_e_recusada_sem_gravar(photo):
    session = new_vault()
    good = _data_url("jpeg", JPEG)
    service.update_account(
        session, first_name="Maria", last_name="", email="maria@example.com", photo=good
    )
    # Rotular como imagem não basta: o conteúdo tem de ser uma imagem.
    with pytest.raises(registry.RegistryError) as err:
        service.update_account(
            session, first_name="Outro", last_name="", email="maria@example.com", photo=photo
        )
    assert err.value.code == "invalid-photo"
    row = _owner_row(session)
    assert (row["photo"], row["first_name"]) == (good, "Maria")  # nada mudou, nem o nome


# ---------------------------------------------------------------- servidor SMTP


@pytest.mark.parametrize(
    "host",
    [
        "smtp://smtp.exemplo.com",
        "smtp.exemplo.com:587",
        "smtp exemplo.com",
        "smtp.x.com/",
        "-x.com",
    ],
)
def test_servidor_smtp_so_com_o_nome_do_servidor(host):
    session = new_vault()
    with pytest.raises(service.ServiceError) as err:
        service.set_mail(
            session,
            provider="custom",
            host=host,
            port=587,
            security="starttls",
            username="maria@example.com",
            from_name="",
            password="app-pass",
        )
    assert err.value.code == "mail-config"
    assert service.account(session)["mail"] is None  # nada gravado


@pytest.mark.parametrize("host", ["smtp.exemplo.com.br", "SMTP.Exemplo.com", "127.0.0.1", "::1"])
def test_servidor_smtp_valido_fica_em_minusculas(host):
    session = new_vault()
    info = service.set_mail(
        session,
        provider="custom",
        host=host,
        port=2525,
        security="starttls",
        username="apikey",  # usuário que não é e-mail: o remetente vira o e-mail do cofre
        from_name="",
        password="app-pass",
    )
    assert info["host"] == host.lower()
    config, _ = service._mail_config(session)
    assert config.from_address == "maria@example.com"


_ACCOUNT_TS = Path(__file__).resolve().parents[2] / "frontend/tests/unit/account.test.ts"


def _hosts_da_tela(name: str) -> list[str]:
    """Uma das listas de `account.test.ts`: a tela e o servidor conferem os mesmos casos."""
    source = _ACCOUNT_TS.read_text(encoding="utf-8")
    block = re.search(rf"^const {name} = \[(.*)\]$", source, re.M).group(1)
    found = re.findall(r"'([^']*)'", block)
    return [re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m.group(1), 16)), h) for h in found]


def test_servidor_de_email_com_a_regra_da_tela():
    """Com ":", só um IPv6 de verdade: ":" sozinho e "1.2.3:" passavam, e o erro só aparecia no
    envio, como "não foi possível conectar"."""
    aceitos, recusados = _hosts_da_tela("HOSTS_ACEITOS"), _hosts_da_tela("HOSTS_RECUSADOS")
    assert "fe80::1" in aceitos and ":" in recusados
    for host in aceitos:
        mailer.MailConfig(host, 587, "starttls", "u@x.com", "", "u@x.com", "").validate()
    for host in recusados:
        with pytest.raises(mailer.MailError):
            mailer.MailConfig(host, 587, "starttls", "u@x.com", "", "u@x.com", "").validate()
    # Ao salvar, o mesmo (o sinal de Kelvin virava "k" antes de ser conferido).
    session = new_vault()
    for host in ("smtp.\u212aemp.com", "ſmtp.example.com"):
        with pytest.raises(service.ServiceError):
            service.set_mail(
                session,
                provider="custom",
                host=host,
                port=587,
                security="starttls",
                username="u@x.com",
                from_name="",
                password="app-pass",
            )


@pytest.mark.parametrize(
    ("language", "subject"),
    [("pt", "Lume: e-mail de teste"), ("en", "Lume: test email"), ("es", "Lume: correo de prueba")],
)
def test_email_de_teste_no_idioma_do_cofre(client, monkeypatch, language, subject):
    create(client)
    assert (
        client.put("/api/vault/settings", headers=H, json={"language": language}).status_code == 200
    )
    client.put(
        "/api/account/mail",
        headers=H,
        json={"provider": "gmail", "username": "maria@gmail.com", "password": "app-pass"},
    )
    sent = []
    monkeypatch.setattr("app.services.mailer.send", lambda _config, out: sent.append(out))
    assert client.post("/api/account/mail/test", headers=H).status_code == 200
    assert sent[0].subject == subject
    assert ("Tudo certo" in sent[0].text) == (language == "pt")


class _SmtpSemRede(smtplib.SMTP):
    """O `smtplib` de verdade, sem conexão: o servidor anuncia AUTH PLAIN e não SMTPUTF8."""

    def __init__(self, *_args, **_kwargs):
        super().__init__()

    def ehlo(self, name=""):
        self.ehlo_resp = b"ok"
        self.does_esmtp = True
        self.esmtp_features = {"auth": "PLAIN"}
        return 250, b"ok"


def test_email_com_acento_diz_o_motivo_em_vez_de_erro_500():
    """Senha de app com acento: o `smtplib` não manda (só ASCII), e a resposta era 500 ("Não deu
    para enviar"). E-mail do dono com acento num servidor sem SMTPUTF8: dizia que a conexão segura
    falhou, num envio sem criptografia."""
    outgoing = mailer.Outgoing(to="maria@example.com", subject="Oi", text="Oi")
    config = mailer.MailConfig("localhost", 25, "none", "maria", "senhação", "maria@example.com")
    with pytest.raises(mailer.MailError) as err:
        mailer.send(config, outgoing, smtp=_SmtpSemRede)
    assert err.value.code == "auth"
    accented = mailer.Outgoing(to="joão@exemplo.com", subject="Oi", text="Oi")
    for sender in ("maria@example.com", "joão@exemplo.com"):
        config = mailer.MailConfig("localhost", 25, "none", "", "", sender)
        with pytest.raises(mailer.MailError) as err:
            mailer.send(config, accented, smtp=_SmtpSemRede)
        assert err.value.code == "rejected", sender


@pytest.mark.parametrize(
    ("provider", "username"),
    [("custom", "maria\nBcc: x@evil.com"), ("gmail", "apikey"), ("outlook", "maria")],
)
def test_usuario_do_email_de_envio_como_a_tela(provider, username):
    """Pela API: usuário com quebra de linha era salvo (e o envio dava 500); nos serviços prontos,
    a tela pede um e-mail, e o servidor aceitava qualquer coisa."""
    session = new_vault()
    with pytest.raises(service.ServiceError) as err:
        service.set_mail(
            session,
            provider=provider,
            host="smtp.exemplo.com",
            port=587,
            security="starttls",
            username=username,
            from_name="",
            password="app-pass",
        )
    assert err.value.code == "mail-config"
    assert service.account(session)["mail"] is None


def test_usuario_do_email_de_envio_sem_invisiveis():
    """Como a tela grava (`cleanEmail`): pela API, o usuário ficava com o invisível colado."""
    session = new_vault()
    info = service.set_mail(
        session,
        provider="gmail",
        host="",
        port=0,
        security="starttls",
        username="ma\u200bria\u3164@gmail.com",
        from_name="",
        password="app-pass",
    )
    assert info["username"] == "maria@gmail.com"


def test_servicos_prontos_passam_na_regra_do_servidor():
    for host, port, security in mailer.PRESETS.values():
        mailer.MailConfig(host, port, security, "u@x.com", "", "u@x.com", "").validate()


# ---------------------------------------------------------------- remover o e-mail de envio


def test_remover_o_email_desliga_a_copia_na_mesma_gravacao():
    session = new_vault()
    service.update_settings(session, {"emailCopies": True})
    service.set_mail(
        session,
        provider="gmail",
        host="",
        port=0,
        security="starttls",
        username="maria@gmail.com",
        from_name="",
        password="app-pass",
    )
    # A cópia desliga na mesma transação, sem depender de uma segunda gravação da tela.
    service.delete_mail(session)
    with store.connect(registry.path_for(session.vault_id), readonly=True) as conn:
        assert store.read_mail(conn) is None
        assert store.read_settings(conn)["emailCopies"] is False


def test_remover_o_email_e_tudo_ou_nada(monkeypatch):
    session = new_vault()
    service.update_settings(session, {"emailCopies": True})
    service.set_mail(
        session,
        provider="gmail",
        host="",
        port=0,
        security="starttls",
        username="maria@gmail.com",
        from_name="",
        password="app-pass",
    )

    def broken(*_args, **_kwargs):
        raise sqlite3.OperationalError("disco cheio")

    monkeypatch.setattr(store, "write_settings", broken)
    with pytest.raises(sqlite3.OperationalError):
        service.delete_mail(session)
    monkeypatch.undo()
    # A gravação inteira volta: o e-mail continua lá, e a cópia também.
    with store.connect(registry.path_for(session.vault_id), readonly=True) as conn:
        assert store.read_mail(conn)["username"] == "maria@gmail.com"
        assert store.read_settings(conn)["emailCopies"] is True


# ---------------------------------------------------------------- perfil gravado


def test_o_que_a_api_devolve_do_perfil_e_o_que_esta_no_cofre():
    session = new_vault()
    acc = service.update_account(
        session,
        first_name="  Maria\u200b   Eduarda\u202e ",  # invisível, espaços repetidos, inversão
        last_name=" de  Albuquerque ",
        email=" Maria@Example.com ",
        current_password=PASSWORD,
    )
    row = _owner_row(session)
    assert (acc["firstName"], acc["lastName"], acc["email"]) == (
        row["first_name"],
        row["last_name"],
        row["email"],
    )
    assert (row["first_name"], row["last_name"], row["email"]) == (
        "Maria Eduarda",
        "de Albuquerque",
        "Maria@Example.com",
    )
    LOGIN_THROTTLE.success(session.vault_id)


# ---------------------------------------------------------------- espera depois de várias senhas


def test_espera_vale_para_todas_as_acoes_de_minha_conta_com_o_tempo(client):
    vault_id = create(client).json()["vault"]["id"]
    LOGIN_THROTTLE.success(vault_id)
    before = client.get("/api/account").json()
    for _ in range(6):  # do 6º erro em diante, o cofre pede uma espera
        resp = client.post(
            "/api/account/recovery-code", headers=H, json={"currentPassword": "errada"}
        )
        assert resp.status_code == 403
    attempts = [
        ("POST", "/api/account/recovery-code", {"currentPassword": API_PASSWORD}),
        (
            "POST",
            "/api/account/password",
            {"currentPassword": API_PASSWORD, "newPassword": "outra senha boa"},
        ),
        (
            "PUT",
            "/api/account",
            {"firstName": "G", "email": "novo@example.com", "currentPassword": API_PASSWORD},
        ),
        ("POST", "/api/vault/delete", {"password": API_PASSWORD}),
    ]
    for method, path, body in attempts:
        resp = client.request(method, path, headers=H, json=body)
        # A tela mostra "Muitas tentativas. Tente de novo em N s." com este tempo.
        assert resp.status_code == 429, path
        detail = resp.json()["detail"]
        assert detail["code"] == "throttled"
        assert detail["retryAfter"] > 0
        assert resp.headers["Retry-After"] == str(detail["retryAfter"])
    # Nada mudou: nem o código, nem a senha, nem o e-mail; o cofre continua lá.
    after = client.get("/api/account").json()
    assert after == before
    assert client.get("/api/vault/data").status_code == 200
    LOGIN_THROTTLE.success(vault_id)
