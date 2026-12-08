"""
O caminho sem conta (api/routers/publico.py): o visitante responde alguns casos
por dia antes de criar conta. É o único caminho sem sessão que entrega gabarito
e explicação, então o que estes testes prendem é o teto: por visitante, global,
e que nada da conta de ninguém sai junto.
"""

import uuid

import pytest
from fastapi.testclient import TestClient

from conduta import db
from api.main import app
from api.routers import publico


def _entregues(chave):
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT entregues FROM cota_visitante WHERE chave = ? AND dia = ?", (chave, db.hoje_br())
        ).fetchone()
    return row["entregues"] if row else 0


@pytest.fixture()
def chave_visitante():
    """Chave própria do teste, e o total global do dia devolvido ao que era:
    a linha `__todos__` é compartilhada com quem mais usar o branch hoje."""
    db.init_db()
    chave = f"pytest_{uuid.uuid4().hex}"
    global_antes = _entregues(db.CHAVE_GLOBAL_VISITANTES)
    yield chave
    gasto = _entregues(chave)
    with db.get_conn() as conn:
        conn.execute("DELETE FROM cota_visitante WHERE chave LIKE 'pytest\\_%'")
        conn.execute(
            "UPDATE cota_visitante SET entregues = GREATEST(?, entregues - ?) WHERE chave = ? AND dia = ?",
            (global_antes, gasto, db.CHAVE_GLOBAL_VISITANTES, db.hoje_br()),
        )


def test_cota_do_visitante_acaba_no_teto(chave_visitante):
    assert [db.consumir_cota_visitante(chave_visitante, teto=3) for _ in range(4)] == [2, 1, 0, None]
    assert _entregues(chave_visitante) == 3


def test_teto_global_vale_para_visitante_novo(chave_visitante):
    atual = _entregues(db.CHAVE_GLOBAL_VISITANTES)
    assert db.consumir_cota_visitante(chave_visitante, teto=5, teto_global=atual + 1) == 4
    # Outro IP, a mesma soma do dia: quem troca de endereço não passa do global.
    assert db.consumir_cota_visitante(chave_visitante + "_b", teto=5, teto_global=atual + 1) is None


def test_sorteio_so_traz_prova_oficial_sem_figura(edicao_teste):
    banca, edicao, _ = edicao_teste
    ids = db.ids_questoes_da_edicao(banca, edicao)
    for _ in range(5):
        q = db.sortear_questao_visitante(excluir=ids[1:])
        assert q is not None
        assert q["id"] not in ids[1:]
        assert q["imagem"] is None
        assert db.provas_das_questoes([q["id"]]).get(q["id"])


def test_caso_entrega_gabarito_sem_dados_de_conta(edicao_teste, chave_visitante, monkeypatch):
    monkeypatch.setattr(publico, "_chave_visitante", lambda request: chave_visitante)
    monkeypatch.setattr(db, "TETO_DIARIO_VISITANTE", 2)
    with TestClient(app) as client:
        r = client.get("/publico/caso")
        assert r.status_code == 200, r.text
        corpo = r.json()
        assert corpo["restantes"] == 1 and corpo["teto"] == 2
        q = corpo["questao"]
        assert q["resposta_correta"] in q["alternativas"]
        assert "marcada" not in q and "imagem" not in q and "recompensa" not in q
        assert q["provas"]

        r = client.get("/publico/caso", params={"visto": f"{q['id']},abc,"})
        assert r.status_code == 200, r.text
        assert r.json()["restantes"] == 0

        r = client.get("/publico/caso")
        assert r.status_code == 429
        assert "2 casos grátis" in r.json()["detail"]


def test_caso_pedido_pela_pagina_publica(edicao_teste, chave_visitante, monkeypatch):
    """`?questao=` traz aquela questão (o link da página da prova); uma com
    figura não serve para visitante, e sai outra sorteada."""
    monkeypatch.setattr(publico, "_chave_visitante", lambda request: chave_visitante)
    banca, edicao, _ = edicao_teste
    ids = db.ids_questoes_da_edicao(banca, edicao)
    with db.get_conn() as conn:
        conn.execute("UPDATE questoes SET imagem = ? WHERE id = ?", (b"png", ids[0]))
    with TestClient(app) as client:
        r = client.get("/publico/caso", params={"questao": ids[1]})
        assert r.status_code == 200, r.text
        assert r.json()["questao"]["id"] == ids[1]

        r = client.get("/publico/caso", params={"questao": ids[0]})
        assert r.status_code == 200, r.text
        assert r.json()["questao"]["id"] != ids[0]

        assert client.get("/publico/caso", params={"questao": "x"}).status_code == 422


def test_resumo_conta_provas_e_questoes_comentadas(edicao_teste):
    publico._cache_resumo["valor"] = None
    with TestClient(app) as client:
        r = client.get("/publico/resumo")
    assert r.status_code == 200, r.text
    corpo = r.json()
    assert corpo["provas"] >= 1 and corpo["questoes"] >= 3
    assert corpo["casos_por_dia_sem_conta"] == db.TETO_DIARIO_VISITANTE
    # A página inicial lista os cadernos de cada banca a partir daqui.
    assert corpo["edicoes"], corpo
    assert {"banca", "edicao", "total"} <= set(corpo["edicoes"][0])
    assert len(corpo["edicoes"]) == corpo["provas"]
