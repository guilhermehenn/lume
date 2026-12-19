"""Tela de entrada (escolher cofre, criar, entrar, esqueci a senha), do lado do servidor.

Tentativas em paralelo respeitam o limite, sessão nova não fica órfã se a leitura do cofre falhar,
criar o cofre com erro de disco, gravação da pasta depois do rename, entrar mesmo sem conseguir
marcar a abertura e o que a lista expõe sem login. Os fluxos básicos estão em test_vaults.py e
test_vault_api.py.
"""

from __future__ import annotations

import os
import re
import sqlite3
import threading
import time
from pathlib import Path

import pytest

from app.core import paths
from app.vaults import registry, service, store
from app.vaults.sessions import LOGIN_THROTTLE, MAIL_LIMIT, SESSIONS, Throttle

PASSWORD = "senha-forte-123"


@pytest.fixture(autouse=True)
def _clean_memory():
    SESSIONS.clear()
    LOGIN_THROTTLE._failures.clear()
    MAIL_LIMIT._events.clear()
    yield
    SESSIONS.clear()
    LOGIN_THROTTLE._failures.clear()


def _create(name="Pessoal", email="maria@example.com"):
    return service.create(
        name=name,
        first_name="Maria",
        last_name="Souza",
        email=email,
        password=PASSWORD,
        data=None,
        settings={"language": "pt"},
    )


# ---------------------------------------------------------------- limite de tentativas


def test_tentativas_em_paralelo_nao_passam_do_limite():
    """20 senhas erradas ao mesmo tempo: só 6 chegam a ser conferidas (5 livres + a que dispara a
    espera); as outras 14 voltam "throttled". Antes da trava por cofre, todas passavam pela
    verificação da espera antes de o primeiro erro ser contado."""
    session, _ = _create()
    service.logout(session.token)
    results: list[str] = []
    lock = threading.Lock()
    start = threading.Barrier(20)

    def guess(i: int) -> None:
        start.wait()
        try:
            service.login(session.vault_id, "maria@example.com", f"senha-errada-{i}")
            code = "ok"
        except service.ServiceError as exc:
            code = exc.code
        with lock:
            results.append(code)

    threads = [threading.Thread(target=guess, args=(i,)) for i in range(20)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=60)
    assert len(results) == 20
    assert results.count("bad-credentials") == 6
    assert results.count("throttled") == 14
    assert "ok" not in results


def test_a_vez_de_cada_cofre_e_separada():
    """A trava é por cofre: conferir a senha de um não segura a entrada em outro."""
    throttle = Throttle()
    inside = threading.Event()
    release = threading.Event()

    def hold() -> None:
        with throttle.attempt("a"):
            inside.set()
            release.wait(5)

    t = threading.Thread(target=hold)
    t.start()
    assert inside.wait(5)
    began = time.monotonic()
    with throttle.attempt("b"):  # outro cofre: não espera
        pass
    assert time.monotonic() - began < 0.5
    waited = threading.Event()

    def second() -> None:
        with throttle.attempt("a"):
            waited.set()

    t2 = threading.Thread(target=second)
    t2.start()
    time.sleep(0.2)
    assert not waited.is_set()  # mesmo cofre: espera a vez
    release.set()
    t.join(5)
    t2.join(5)
    assert waited.is_set()


def test_id_invalido_nao_reserva_vez_nem_memoria():
    before = len(LOGIN_THROTTLE._attempts)
    for bad in ("../../etc/passwd", "z" * 32, "0" * 32):
        with pytest.raises(store.VaultError) as err:
            service.login(bad, "a@b.com", "x" * 8)
        assert err.value.code == "not-found"
    assert len(LOGIN_THROTTLE._attempts) == before


def test_trocar_a_senha_com_o_codigo_tambem_respeita_o_limite():
    session, _code = _create()
    service.logout(session.token)
    for _ in range(6):
        with pytest.raises(service.ServiceError) as err:
            service.recover(session.vault_id, "maria@example.com", "0" * 20, "senha-nova-123")
        assert err.value.code == "bad-recovery"
    with pytest.raises(service.ServiceError) as err:
        service.recover(session.vault_id, "maria@example.com", "0" * 20, "senha-nova-123")
    assert err.value.code == "throttled"


# ---------------------------------------------------------------- criar o cofre


def test_erro_de_disco_ao_criar_vira_storage_e_nao_deixa_lixo(monkeypatch):
    def full(*_args, **_kwargs):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(registry.os, "replace", full)
    with pytest.raises(registry.RegistryError) as err:
        _create()
    assert err.value.code == "storage"
    leftovers = [p.name for p in registry.vaults_dir().iterdir() if p.is_file()]
    assert leftovers == []
    assert registry.list_vaults() == []
    assert len(SESSIONS) == 0


def test_pasta_dos_cofres_e_gravada_depois_do_rename(monkeypatch):
    calls: list = []
    monkeypatch.setattr(paths, "fsync_dir", lambda folder: calls.append(folder))
    session, _ = _create()
    assert calls == [registry.vaults_dir()]
    assert registry.path_for(session.vault_id).is_file()


@pytest.mark.skipif(os.name != "posix", reason="fsync de pasta só existe no POSIX")
def test_fsync_dir_de_verdade_e_pasta_inexistente(tmp_path):
    paths.fsync_dir(tmp_path)  # não levanta
    paths.fsync_dir(tmp_path / "nao-existe")  # melhor esforço: também não levanta


def test_criar_dois_ao_mesmo_tempo_com_o_mesmo_nome():
    """Clique duplo ou duas abas: só um cofre com o nome, o outro recebe name-taken."""
    results: list[str] = []
    lock = threading.Lock()
    start = threading.Barrier(4)

    def make() -> None:
        start.wait()
        try:
            _create("Casa")
            code = "ok"
        except store.VaultError as exc:
            code = exc.code
        with lock:
            results.append(code)

    threads = [threading.Thread(target=make) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert sorted(results) == ["name-taken", "name-taken", "name-taken", "ok"]
    assert [v.name for v in registry.list_vaults()] == ["Casa"]


def test_cofre_criado_esta_inteiro_no_disco_e_volta_ao_modo_seguro():
    """O temporário é gravado sem fsync a cada etapa; o arquivo final tem de sair íntegro, em WAL,
    sem -wal/-shm sobrando, e as conexões seguintes voltam a synchronous=FULL."""
    session, _ = _create()
    path = registry.path_for(session.vault_id)
    assert [p.name for p in path.parent.glob(f"{session.vault_id}*")] == [path.name]
    with store.connect(path) as conn:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert conn.execute("PRAGMA synchronous").fetchone()[0] == 2  # FULL
        assert store.read_owner(conn).email == "maria@example.com"


def test_trabalho_pesado_fica_fora_da_trava_dos_nomes():
    """Com a trava dos nomes presa, o cofre novo já é gravado por inteiro no temporário (scrypt e
    SQLite rodam fora dela); só a conferência final e a troca de nome esperam a trava."""
    registry.ensure_dirs()
    folder = registry.vaults_dir()
    results: list = []
    with registry._NAMES_LOCK:
        worker = threading.Thread(target=lambda: results.append(_create("Paralelo")))
        worker.start()
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            temps = list(folder.glob("*.creating"))
            leftovers = list(folder.glob("*.creating-*"))  # -wal/-shm: ainda gravando
            if temps and not leftovers:
                break
            time.sleep(0.02)
        assert temps and not leftovers  # temporário completo e fechado, com a trava presa
        assert registry.list_vaults() == []  # e ainda fora da lista
    worker.join(30)
    assert len(results) == 1
    assert [v.name for v in registry.list_vaults()] == ["Paralelo"]
    assert list(folder.glob("*.creating*")) == []


def test_nome_repetido_e_recusado_antes_do_trabalho_pesado(monkeypatch):
    _create("Casa")
    calls: list = []
    monkeypatch.setattr(registry.crypto, "hash_password", lambda p: calls.append(p) or "x")
    with pytest.raises(registry.RegistryError) as err:
        _create("casa")
    assert err.value.code == "name-taken"
    assert calls == []  # nem chegou ao scrypt


# ---------------------------------------------------------------- entrar


def test_entra_mesmo_sem_conseguir_marcar_a_abertura(monkeypatch):
    session, _ = _create()
    service.logout(session.token)
    original = store.set_meta

    def readonly_meta(conn, key, value):
        if key == "last_opened_at":
            raise sqlite3.OperationalError("attempt to write a readonly database")
        return original(conn, key, value)

    monkeypatch.setattr(store, "set_meta", readonly_meta)
    again = service.login(session.vault_id, "maria@example.com", PASSWORD)
    assert SESSIONS.get(again.token) is again
    assert registry.touch_opened(session.vault_id) is False


def test_marcar_a_abertura_atualiza_a_ordem_da_lista():
    first, _ = _create("Primeiro", "a@example.com")
    second, _ = _create("Segundo", "b@example.com")
    # Datas fixas no passado: as duas criações caem no mesmo segundo e empatariam.
    for vault, when in (
        (first, "2020-01-01T00:00:00+00:00"),
        (second, "2021-01-01T00:00:00+00:00"),
    ):
        with store.connect(registry.path_for(vault.vault_id)) as conn:
            store.set_meta(conn, "last_opened_at", when)
    assert [v.name for v in registry.list_vaults()] == ["Segundo", "Primeiro"]
    assert registry.touch_opened(first.vault_id) is True
    assert [v.name for v in registry.list_vaults()] == ["Primeiro", "Segundo"]


# ---------------------------------------------------------------- lista de cofres


def test_lista_nao_expoe_email_nem_segredos():
    session, code = _create()
    public = registry.list_vaults()[0].public()
    assert set(public) == {
        "id",
        "name",
        "ownerFirstName",
        "ownerLastName",
        "initials",
        "emailHint",
        "photo",
        "createdAt",
        "lastOpenedAt",
        "entries",
        "status",
    }
    text = str(public)
    for secret in ("maria@example.com", code, "scrypt$", "v2$", "hkdf$", "r1$"):
        assert secret not in text
    assert public["emailHint"] == "m••••@example.com"
    assert session.vault_id == public["id"]


def test_cofre_danificado_aparece_bloqueado_e_nao_abre():
    session, _ = _create()
    service.logout(session.token)
    path = registry.path_for(session.vault_id)
    path.write_bytes(b"isto nao e um banco sqlite" * 100)
    listed = registry.list_vaults()[0]
    assert listed.status == "error"
    with pytest.raises(service.ServiceError) as err:
        service.login(session.vault_id, "maria@example.com", PASSWORD)
    assert err.value.code == "unreadable"
    assert LOGIN_THROTTLE.wait_seconds(session.vault_id) == 0  # arquivo ruim não conta tentativa


# ---------------------------------------------------------------- e-mail e nome, como a tela

_GATE_TS = Path(__file__).resolve().parents[2] / "frontend/tests/unit/gate.test.ts"


def _escapes(text: str) -> str:
    """Os escapes do TypeScript (\\uFEFF, \\u{1F468}) como caracteres."""
    return re.sub(
        r"\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})",
        lambda m: chr(int(m.group(1) or m.group(2), 16)),
        text,
    )


def _conjunto(klass: str) -> set[int]:
    """Os caracteres de uma classe de expressão regular já sem escapes ("a-c" vira a, b e c)."""
    found: set[int] = set()
    chars = list(klass)
    i = 0
    while i < len(chars):
        if i + 2 < len(chars) and chars[i + 1] == "-":
            found.update(range(ord(chars[i]), ord(chars[i + 2]) + 1))
            i += 3
        else:
            found.add(ord(chars[i]))
            i += 1
    return found


def _lista_da_tela(name: str) -> list:
    """Uma das listas de `gate.test.ts`: os dois lados conferem os mesmos casos."""
    source = _GATE_TS.read_text(encoding="utf-8")
    block = re.search(rf"^const {name} = \[(.*?)\]$", source, re.M | re.S).group(1)
    pairs = re.findall(r"\['([^']*)', '([^']*)'\]", block)
    if pairs:
        return [(_escapes(a), _escapes(b)) for a, b in pairs]
    return [_escapes(item) for item in re.findall(r"'([^']*)'", block)]


def test_regra_do_email_igual_a_da_tela():
    """Ponto no começo, no fim ou dois seguidos ("ana@gmail..com", "ana@gmail.com.") passavam nos
    dois lados; o servidor e a tela usam a mesma expressão e as mesmas listas de casos."""
    password_ts = (Path(__file__).resolve().parents[2] / "frontend/src/lib/password.ts").read_text(
        encoding="utf-8"
    )
    browser = re.search(r"return /(.+?)/u\.test\(clean\)", password_ts).group(1)
    assert browser == registry._EMAIL_RE.pattern
    # Os invisíveis que saem: o mesmo conjunto dos dois lados.
    hidden = re.search(r"const INVISIBLE = /\[\\p\{Cc\}\\p\{Cf\}(.+?)\]/gu", password_ts)
    browser_set = _conjunto(_escapes(hidden.group(1)))
    server_set = {cp for cp in range(0x110000) if registry._INVISIBLE.fullmatch(chr(cp))}
    assert browser_set == server_set
    for raw, clean in _lista_da_tela("EMAILS_LIMPOS"):
        assert registry.validate_email(raw) == clean, raw
    assert registry.validate_email("\U0001f600" * 33 + "@exemplo.com")
    assert registry.validate_email("a" * 63 + "e\u0301@exemplo.com")
    aceitos, recusados = _lista_da_tela("EMAILS_ACEITOS"), _lista_da_tela("EMAILS_RECUSADOS")
    assert "ana@exemplo..com" in recusados and "ana@exemplo.com" in aceitos
    for email in aceitos:
        assert registry.validate_email(email) == email.strip()
    for email in recusados:
        with pytest.raises(registry.RegistryError):
            registry.validate_email(email)


def test_codigo_de_recuperacao_com_a_regra_da_tela():
    from app.vaults import crypto

    validos, invalidos = _lista_da_tela("CODIGOS_VALIDOS"), _lista_da_tela("CODIGOS_INVALIDOS")
    assert "7K2QF-9XBRT-M4WDA-H8C3U" in invalidos
    for code in validos:
        assert crypto.is_recovery_code(code), code
    for code in invalidos:
        assert not crypto.is_recovery_code(code), code


def test_nome_do_cofre_comparado_como_a_tela():
    iguais, diferentes = _lista_da_tela("NOMES_IGUAIS"), _lista_da_tela("NOMES_DIFERENTES")
    assert ("STRASSE", "Straße") in iguais
    for a, b in iguais:
        assert registry._fold(a) == registry._fold(b), (a, b)
    for a, b in diferentes:
        assert registry._fold(a) != registry._fold(b), (a, b)
    assert registry._fold("Ca\u200bsa") == registry._fold("Casa")
    assert registry._fold("\U0001f468\u200d\U0001f469") != registry._fold("\U0001f468\U0001f469")


def test_email_com_caractere_invisivel_entra_com_o_que_se_ve():
    """Um e-mail colado com um invisível (U+200B, U+2060) era gravado assim, e depois ninguém
    entrava digitando o que via na tela."""
    session, _ = _create(email="ma\u200bria@example.com\u2060")
    assert service.account(session)["email"] == "maria@example.com"
    service.logout(session.token)
    assert (
        service.login(session.vault_id, "maria@example.com", PASSWORD).vault_id == session.vault_id
    )


def test_cofre_antigo_com_invisivel_no_email_aceita_o_email_digitado():
    session, _ = _create()
    service.logout(session.token)
    with store.connect(registry.path_for(session.vault_id)) as conn:
        store.update_owner(conn, email="maria@example.com\u200b")
    assert (
        service.login(session.vault_id, "maria@example.com", PASSWORD).vault_id == session.vault_id
    )


# ---------------------------------------------------------------- pela API


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from app.main import create_app

    with TestClient(create_app(), base_url="http://127.0.0.1:8765") as test_client:
        yield test_client


H = {"X-App-Request": "1"}


def _api_create(client, name="Pessoal"):
    return client.post(
        "/api/vaults",
        headers=H,
        json={
            "name": name,
            "firstName": "Maria",
            "lastName": "Souza",
            "email": "maria@example.com",
            "password": PASSWORD,
        },
    )


def test_sessao_nova_e_encerrada_se_ler_o_cofre_falhar(client, monkeypatch):
    vault_id = _api_create(client).json()["vault"]["id"]
    client.delete("/api/session", headers=H)
    assert len(SESSIONS) == 0

    def broken(_session):
        raise sqlite3.DatabaseError("database disk image is malformed")

    monkeypatch.setattr(service, "session_info", broken)
    resp = client.post(
        f"/api/vaults/{vault_id}/session",
        headers=H,
        json={"email": "maria@example.com", "password": PASSWORD},
    )
    assert resp.status_code == 409
    assert resp.json()["detail"]["code"] == "unreadable"
    assert "set-cookie" not in resp.headers
    assert len(SESSIONS) == 0  # a sessão aberta pelo login foi encerrada


def test_cookie_da_sessao_e_httponly_e_samesite_strict(client):
    resp = _api_create(client)
    cookie = resp.headers["set-cookie"].lower()
    assert "lume_session=" in cookie
    assert "httponly" in cookie
    assert "samesite=strict" in cookie
    assert "path=/" in cookie


def test_entrar_por_outro_site_e_recusado(client):
    vault_id = _api_create(client).json()["vault"]["id"]
    body = {"email": "maria@example.com", "password": PASSWORD}
    evil = client.post(
        f"/api/vaults/{vault_id}/session",
        headers={**H, "Origin": "http://evil.example"},
        json=body,
    )
    assert evil.status_code == 403
    no_header = client.post(f"/api/vaults/{vault_id}/session", json=body)
    assert no_header.status_code == 403
    rebinding = client.get("/api/vaults", headers={"Host": "evil.example"})
    assert rebinding.status_code == 400


@pytest.mark.parametrize(
    ("body", "status"),
    [
        ({"email": "maria@example.com"}, 422),  # sem senha
        ({"email": "x" * 400, "password": "y"}, 422),  # e-mail acima do limite
        ({"email": "maria@example.com", "password": "y" * 600}, 422),  # senha acima do limite
        ({"email": "maria@example.com", "password": PASSWORD, "extra": 1}, 422),  # campo a mais
    ],
)
def test_entrada_com_corpo_invalido(client, body, status):
    vault_id = _api_create(client).json()["vault"]["id"]
    resp = client.post(f"/api/vaults/{vault_id}/session", headers=H, json=body)
    assert resp.status_code == status
    assert LOGIN_THROTTLE.wait_seconds(vault_id) == 0  # corpo inválido não conta tentativa
    # No formato de docs/api.md e sem devolver o que foi enviado (antes, até a senha voltava).
    detail = resp.json()["detail"]
    assert detail["code"] == "invalid"
    for value in body.values():
        if isinstance(value, str) and value != "maria@example.com":
            assert value not in resp.text


def test_json_quebrado_diz_dados_invalidos_sem_a_posicao(client):
    vault_id = _api_create(client).json()["vault"]["id"]
    resp = client.post(
        f"/api/vaults/{vault_id}/session",
        headers={**H, "Content-Type": "application/json"},
        content=b'{"email": "maria@example.com", "password": ',
    )
    assert resp.status_code == 422
    # Antes, "Dados inválidos: 41." (a posição do erro no texto, como se fosse um campo).
    assert resp.json()["detail"] == {"code": "invalid", "message": "Dados inválidos."}


def test_criar_com_erro_de_disco_pela_api(client, monkeypatch):
    def full(*_args, **_kwargs):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(registry.os, "replace", full)
    resp = _api_create(client)
    assert resp.status_code == 503
    assert resp.json()["detail"]["code"] == "storage"
    assert client.get("/api/vaults").json() == []
    assert len(SESSIONS) == 0
