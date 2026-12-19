"""Investimentos, pelo serviço e por SQL direto.

Regras de cada operação, CNPJ (também alfanumérico), precisão e quantidade mínima (8 casas),
cotas e frações que voltam exatamente como foram gravadas, lote com uma operação inválida que não
grava nenhuma, o "Desfazer" de uma exclusão, as somas por ativo conferidas pelo SQL contra a API
e o tempo de cada gravação num cofre com 100 mil operações.
"""

from __future__ import annotations

import random
import re
import sqlite3
import statistics
import time
from collections import defaultdict
from pathlib import Path

import pytest
from desempenho import limite
from test_vaults import NOW, bank, inv, new_vault, state

from app.vaults import models, registry, service
from app.vaults.sessions import LOGIN_THROTTLE, SESSIONS

FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "src"


def _changes(base, upserts=None, deletes=None):
    return {"baseRevision": base, "upserts": upserts or {}, "deletes": deletes or {}}


def _fails(session, item) -> str:
    with pytest.raises(service.ServiceError) as err:
        service.apply_changes(session, _changes(1, {"investments": [item]}))
    assert err.value.code == "invalid"
    return str(err.value)


# ---------------------------------------------------------------- CNPJ


@pytest.mark.parametrize(
    "cnpj",
    [
        "30.680.829/0001-43",
        "11.222.333/0001-81",
        "11222333000181",
        "12.ABC.345/01DE-35",  # alfanumérico, exemplo da Receita Federal
        "12abc34501de35",
    ],
)
def test_cnpj_valido(cnpj):
    assert models.valid_cnpj(cnpj)


@pytest.mark.parametrize(
    "cnpj",
    [
        "11.222.333/0001-82",
        "00.000.000/0000-00",
        "12.ABC.345/01DE-36",
        "12.ABC.345/01DE-3A",  # dígito verificador continua numérico
        "12.AB#.345/01DE-35",
        "123",
        "",
    ],
)
def test_cnpj_invalido(cnpj):
    assert not models.valid_cnpj(cnpj)


# ---------------------------------------------------------------- regras de cada operação


def test_operacao_valida_passa():
    session = new_vault(data=state(investments=[]))
    service.apply_changes(
        session,
        _changes(
            1,
            {
                "investments": [
                    inv("a"),
                    inv(
                        "b",
                        operation="earning",
                        type="fii",
                        asset="HGLG11",
                        quantity=None,
                        unitPrice=None,
                        fees=None,
                        earningKind="fii_income",
                        taxWithheld=100,
                        amount=1000,
                        issuerCnpj="12.ABC.345/01DE-35",
                    ),
                    inv(
                        "c",
                        type="cdb",
                        asset="CDB Banco X",
                        quantity=None,
                        unitPrice=None,
                        fees=None,
                    ),
                ]
            },
        ),
    )


@pytest.mark.parametrize(
    ("extra", "message"),
    [
        ({"quantity": None}, "quantidade obrigatória"),
        ({"operation": "earning", "earningKind": "dividend"}, "rendimento não tem quantidade"),
        ({"earningKind": "dividend"}, "só valem para rendimentos"),
        ({"taxWithheld": 10}, "só valem para rendimentos"),
        ({"fees": 999_999}, "taxas maiores"),
        ({"type": "treasury", "asset": "Tesouro IPCA+ 2035"}, "título do Tesouro"),
        ({"issuerCnpj": "11.222.333/0001-82"}, "CNPJ inválido"),
        ({"asset": "   "}, "asset"),
    ],
)
def test_operacao_inconsistente_e_recusada(extra, message):
    session = new_vault(data=state(investments=[]))
    text = _fails(session, inv("x", **extra))
    assert message in text
    with sqlite3.connect(registry.path_for(session.vault_id)) as conn:
        assert conn.execute("SELECT COUNT(*) FROM investments").fetchone() == (0,)


def test_ir_retido_maior_que_o_rendimento_e_recusado():
    session = new_vault(data=state(investments=[]))
    earning = inv(
        "e",
        operation="earning",
        quantity=None,
        unitPrice=None,
        fees=None,
        amount=1000,
        taxWithheld=1001,
    )
    assert "IR retido maior" in _fails(session, earning)


def test_cofre_antigo_importado_nao_e_barrado_pelas_regras_novas():
    """Dados de versões anteriores entram; as regras valem para gravações novas."""
    legacy = inv("velho", quantity=None, earningKind="dividend")
    session = new_vault(data=state(investments=[legacy]))
    loaded = service.load_data(session)["data"]["investments"]
    assert [i["id"] for i in loaded] == ["velho"]


def test_espacos_no_nome_do_ativo_saem():
    session = new_vault(data=state(investments=[]))
    service.apply_changes(session, _changes(1, {"investments": [inv("a", asset="  PETR4  ")]}))
    assert service.load_data(session)["data"]["investments"][0]["asset"] == "PETR4"


# ---------------------------------------------------------------- precisão e volume


@pytest.mark.parametrize("quantity", [0.00000001, 0.1, 0.3, 123456.12345678, 999_999_999.5])
def test_quantidade_volta_exatamente_como_foi(quantity):
    session = new_vault(
        data=state(investments=[inv("q", type="crypto", asset="BTC", quantity=quantity)])
    )
    assert service.load_data(session)["data"]["investments"][0]["quantity"] == quantity


def test_banco_com_investimentos_nao_pode_sair():
    session = new_vault(data=state(banks=[bank("b1"), bank("b2", name="XP", isPrimary=False)]))
    with pytest.raises(service.ServiceError, match="banco excluído ainda tem"):
        service.apply_changes(session, _changes(1, deletes={"banks": ["b1"]}))


def test_20_mil_operacoes_gravam_e_abrem_rapido():
    ops = [inv(f"i{i}", asset=f"ATV{i % 500}", createdAt=NOW) for i in range(20_000)]
    session = new_vault(data=state(investments=[]))
    started = time.perf_counter()
    service.apply_changes(session, _changes(1, {"investments": ops}))
    saved = time.perf_counter() - started
    started = time.perf_counter()
    loaded = service.load_data(session)["data"]["investments"]
    opened = time.perf_counter() - started
    print(f"\n  20 mil operações: gravar {saved * 1000:.0f} ms, abrir {opened * 1000:.0f} ms")
    assert len(loaded) == 20_000
    assert saved < limite(5) and opened < limite(1)


@pytest.fixture(autouse=True)
def _clean():
    SESSIONS.clear()
    LOGIN_THROTTLE._failures.clear()
    yield
    SESSIONS.clear()


def _vault(investments=()):
    return new_vault(
        data=state(
            banks=[bank("b1"), bank("b2", name="XP Investimentos", kind="broker")],
            transactions=[],
            investments=list(investments),
        )
    )


def _revision(session) -> int:
    return service.load_data(session)["revision"]


def _apply(session, **changes) -> int:
    return service.apply_changes(session, {"base_revision": _revision(session), **changes})


def _sql(session, query: str, *args) -> list[tuple]:
    conn = sqlite3.connect(registry.path_for(session.vault_id))
    try:
        return conn.execute(query, args).fetchall()
    finally:
        conn.close()


BAD_CNPJ = "11.111.111/1111-11"


def fund(id_, **over):
    """Aplicação num fundo, com a quantidade de cotas (opcional nesse tipo)."""
    base = {
        "operation": "contribution",
        "type": "fund",
        "amount": 1_000_000,
        "asset": "Fundo Multimercado X",
        "quantity": 10,
        "fundClass": "multi",
        "bankId": "b2",
    }
    base.update(over)
    item = inv(id_, **base)
    for key in ("unitPrice", "fees"):
        if key not in over:
            item.pop(key, None)
    return item


# ---------------------------------------------------------------- regras e precisão


def test_quantidade_menor_que_8_casas_e_recusada():
    session = _vault()
    with pytest.raises(service.ServiceError, match="quantidade menor"):
        tiny = inv("q", type="crypto", asset="BTC", quantity=1e-9)
        _apply(session, upserts={"investments": [tiny]})
    assert _sql(session, "SELECT COUNT(*) FROM investments") == [(0,)]
    # A menor que a tela registra passa.
    _apply(session, upserts={"investments": [inv("q", type="crypto", asset="BTC", quantity=1e-8)]})
    assert _sql(session, "SELECT quantity FROM investments") == [(1e-8,)]


def test_quantidade_de_1_quatrilhao_ou_mais_e_recusada():
    session = _vault()
    with pytest.raises(service.ServiceError):
        _apply(session, upserts={"investments": [fund("f", quantity=models.MAX_QUANTITY)]})
    _apply(session, upserts={"investments": [fund("f", quantity=999_999_999_999_999.0)]})
    assert _sql(session, "SELECT quantity FROM investments") == [(999_999_999_999_999.0,)]


def test_faixa_da_quantidade_igual_no_navegador():
    """O navegador recusa a mesma faixa antes de dizer "salvo": senão a operação sumia depois."""
    model_ts = (FRONTEND / "data" / "model.ts").read_text(encoding="utf-8")
    assert re.search(r"minQuantity: ([\d.e+-]+),", model_ts).group(1) == "1e-8"
    assert float(re.search(r"maxQuantity: ([\d.e+-]+),", model_ts).group(1)) == models.MAX_QUANTITY
    assert models.MIN_QUANTITY == 1e-8
    backup_ts = (FRONTEND / "data" / "backup.ts").read_text(encoding="utf-8")
    assert float(
        re.search(r"quantity: z\.number\(\)\.positive\(\)\.lt\(([\d.e+]+)\)", backup_ts).group(1)
    ) == (models.MAX_QUANTITY)


@pytest.mark.parametrize("quantity", [1234.56789012, 0.12345678, 98_765_432.1])
def test_cotas_de_fundo_voltam_exatamente_como_foram(quantity):
    session = _vault()
    _apply(session, upserts={"investments": [fund("f", quantity=quantity)]})
    assert service.load_data(session)["data"]["investments"][0]["quantity"] == quantity
    assert _sql(session, "SELECT quantity FROM investments") == [(quantity,)]


def test_fundo_sem_cotas_continua_aceito():
    session = _vault()
    item = fund("f")
    del item["quantity"]
    _apply(session, upserts={"investments": [item]})
    assert _sql(session, "SELECT quantity FROM investments") == [(None,)]


def test_lote_com_uma_operacao_invalida_nao_grava_nenhuma():
    session = _vault([inv("antiga")])
    rev = _revision(session)
    with pytest.raises(service.ServiceError, match=r"investments\[1\].*CNPJ"):
        service.apply_changes(
            session,
            {
                "base_revision": rev,
                "upserts": {"investments": [fund("ok"), fund("ruim", issuerCnpj=BAD_CNPJ)]},
                "deletes": {"investments": ["antiga"]},
            },
        )
    assert _sql(session, "SELECT id FROM investments") == [("antiga",)]
    assert _revision(session) == rev


# ---------------------------------------------------------------- desfazer


def test_desfazer_a_exclusao_de_uma_operacao_poe_de_volta_o_mesmo_registro():
    original = fund(
        "f1",
        issuerCnpj="30.680.829/0001-43",
        note="aporte de março",
        createdAt="2025-03-04T05:06:07.000Z",
    )
    session = _vault([original, fund("f2", amount=500_000, quantity=5)])
    before = _sql(session, "SELECT * FROM investments WHERE id = 'f1'")
    _apply(session, deletes={"investments": ["f1"]})
    _apply(session, deletes={"investments": ["f2"]})  # outra exclusão no meio
    _apply(session, restore=True, upserts={"investments": [original]})
    assert _sql(session, "SELECT * FROM investments") == before


def test_operacao_antiga_sem_quantidade_so_volta_pelo_desfazer():
    # Cofres de antes da v0.3.5 podem ter ações sem quantidade. Gravar uma assim é recusado; pôr
    # de volta uma que foi excluída (restore) é aceito, como era.
    old = inv("velha")
    del old["quantity"], old["unitPrice"], old["fees"]
    session = _vault()
    with pytest.raises(service.ServiceError, match="quantidade obrigatória"):
        _apply(session, upserts={"investments": [old]})
    _apply(session, restore=True, upserts={"investments": [old]})
    assert _sql(session, "SELECT id, quantity FROM investments") == [("velha", None)]


# ---------------------------------------------------------------- veracidade


def _random_ops(n: int, seed: int) -> list[dict]:
    rnd = random.Random(seed)  # noqa: S311 (dados de teste, não segredo)
    ops = []
    for i in range(n):
        kind = rnd.choice(["stock", "fund", "cdb", "crypto"])
        operation = rnd.choice(["contribution", "contribution", "redemption", "earning"])
        asset = {"stock": "petr4", "fund": "Fundo X", "cdb": "CDB Banco Y", "crypto": "BTC"}[kind]
        # O mesmo ativo escrito de outro jeito: a tela junta pelo nome em maiúsculas.
        if rnd.random() < 0.3:
            asset = asset.upper()
        item = {
            "operation": operation,
            "type": kind,
            "amount": rnd.randint(1, 5_000_000),
            "date": f"2026-{rnd.randint(1, 12):02d}-{rnd.randint(1, 28):02d}",
            "bankId": rnd.choice(["b1", "b2"]),
            "asset": asset,
            "createdAt": f"2026-01-01T00:{i // 60 % 60:02d}:{i % 60:02d}.{i % 1000:03d}Z",
        }
        if operation == "earning":
            item["earningKind"] = "dividend"
            if rnd.random() < 0.5:
                item["taxWithheld"] = rnd.randint(0, item["amount"])
        elif kind in ("stock", "crypto") or (kind == "fund" and rnd.random() < 0.7):
            item["quantity"] = round(rnd.uniform(0.00000001, 500), 8)
        if kind == "crypto":
            item["cryptoClass"] = "bitcoin"
        base = inv(f"r{i}", **item)
        for key in ("unitPrice", "fees", "quantity"):
            if key not in item:
                base.pop(key, None)
        ops.append(base)
    return ops


def test_somas_por_ativo_no_sqlite_iguais_as_que_a_api_entrega():
    ops = _random_ops(3000, seed=1004)
    session = _vault()
    _apply(session, upserts={"investments": ops})

    # Pela API, como a tela recebe, agrupado pela chave da carteira (tipo, ativo, instituição).
    api = defaultdict(lambda: [0, 0, 0, 0, 0.0, 0])
    for item in service.load_data(session)["data"]["investments"]:
        key = (item["type"], item["asset"].strip().upper(), item["bankId"])
        row = api[key]
        idx = {"contribution": 0, "redemption": 1, "earning": 2}[item["operation"]]
        row[idx] += item["amount"]
        row[3] += item.get("taxWithheld") or 0
        row[4] += item.get("quantity") or 0
        row[5] += 1

    # Por SQL direto no arquivo.
    sql = {
        (t, a, b): [c, r, e, tax, q, n]
        for t, a, b, c, r, e, tax, q, n in _sql(
            session,
            "SELECT type, UPPER(TRIM(asset)), bank_id,"
            " SUM(CASE operation WHEN 'contribution' THEN amount ELSE 0 END),"
            " SUM(CASE operation WHEN 'redemption' THEN amount ELSE 0 END),"
            " SUM(CASE operation WHEN 'earning' THEN amount ELSE 0 END),"
            " SUM(COALESCE(tax_withheld, 0)), SUM(COALESCE(quantity, 0)), COUNT(*)"
            " FROM investments GROUP BY 1, 2, 3",
        )
    }
    assert set(api) == set(sql)
    for key, row in api.items():
        assert row[:4] == sql[key][:4], key  # centavos: inteiros, iguais
        assert row[4] == pytest.approx(sql[key][4], rel=1e-12), key
        assert row[5] == sql[key][5], key
    # Valores em centavos são inteiros no arquivo, e o IR retido nunca passa do rendimento.
    not_integer = "SELECT COUNT(*) FROM investments WHERE typeof(amount) <> 'integer'"
    assert _sql(session, not_integer) == [(0,)]
    assert _sql(session, "SELECT COUNT(*) FROM investments WHERE tax_withheld > amount") == [(0,)]


# ---------------------------------------------------------------- desempenho


def test_gravar_editar_e_excluir_num_cofre_com_100_mil_operacoes():
    many = [
        inv(f"i{i}", asset=f"ATV{i % 2000}", date=f"2025-{1 + i % 12:02d}-{1 + i % 28:02d}")
        for i in range(models.MAX_ITEMS["investments"] - 10)
    ]
    session = _vault(many)
    rev = _revision(session)
    times: dict[str, list[float]] = {"criar": [], "editar": [], "excluir": []}
    for k in range(10):
        for label, payload in (
            ("criar", {"upserts": {"investments": [fund(f"n{k}")]}}),
            ("editar", {"upserts": {"investments": [inv("i5", amount=999 + k)]}}),
            ("excluir", {"deletes": {"investments": [f"n{k}"]}}),
        ):
            began = time.perf_counter()
            rev = service.apply_changes(session, {"base_revision": rev, **payload})
            times[label].append(time.perf_counter() - began)
    began = time.perf_counter()
    loaded = service.load_data(session)["data"]["investments"]
    opened = time.perf_counter() - began
    medians = {label: statistics.median(values) * 1000 for label, values in times.items()}
    print(f"\n  100 mil operações: {medians} ms; abrir {opened * 1000:.0f} ms")
    assert len(loaded) == models.MAX_ITEMS["investments"] - 10
    for label, ms in medians.items():
        # Medido em poucos ms; o limite folgado só pega uma volta a conferir o cofre inteiro.
        assert ms < limite(0.1) * 1000, f"{label}: {ms:.1f} ms"
    assert opened < limite(3)
