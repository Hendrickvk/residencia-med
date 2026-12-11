"""
O POST /respostas e a avaliação da Revisão dizem se a alternativa está certa.
Para caso que nunca saiu para a conta, isso era o gabarito do banco inteiro
sem passar pela cota diária: bastava mandar uma resposta para cada id.
Agora o caso não entregue gasta um da cota, e sem cota não é corrigido.
"""

import uuid

import pytest
from fastapi.testclient import TestClient

from api.main import app

from conduta import db
from tests.conftest import confirmar_email


@pytest.fixture()
def cliente_logado():
    email = f"pytest_gabarito_{uuid.uuid4().hex[:10]}@teste.local"
    usuario_id = None
    try:
        with TestClient(app) as client:
            usuario_id = client.post("/auth/signup", json={"email": email, "senha": "senha123"}).json()["id"]
            confirmar_email(usuario_id)
            yield client, usuario_id
    finally:
        if usuario_id:
            with db.get_conn() as conn:
                conn.execute("DELETE FROM usuarios WHERE id = ?", (usuario_id,))


def _entregues_hoje(usuario_id):
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT entregues FROM cota_pratica WHERE usuario_id = ? AND dia = ?",
            (usuario_id, db.hoje_br()),
        ).fetchone()
    return row["entregues"] if row else 0


def test_caso_da_sessao_nao_gasta_cota_de_novo_ao_responder(cliente_logado, quatro_questoes, area_teste):
    client, usuario_id = cliente_logado
    r = client.get("/praticar/sessao", params={"area_id": area_teste, "quantidade": 2})
    assert r.status_code == 200
    entregue = r.json()["questoes"][0]["id"]
    assert _entregues_hoje(usuario_id) == 2

    r = client.post("/respostas", json={"questao_id": entregue, "alternativa": "A"})
    assert r.status_code == 200
    assert _entregues_hoje(usuario_id) == 2


def test_caso_nunca_entregue_gasta_um_da_cota(cliente_logado, questao_teste):
    client, usuario_id = cliente_logado
    r = client.post("/respostas", json={"questao_id": questao_teste, "alternativa": "B"})
    assert r.status_code == 200
    assert _entregues_hoje(usuario_id) == 1
    # Agora ele é dela: responder de novo não cobra outra vez.
    r = client.post("/respostas", json={"questao_id": questao_teste, "alternativa": "A"})
    assert r.status_code == 200
    assert _entregues_hoje(usuario_id) == 1


def test_sem_cota_o_caso_nao_entregue_nao_e_corrigido(cliente_logado, questao_teste):
    client, usuario_id = cliente_logado
    db.consumir_cota_pratica(usuario_id=usuario_id, quantidade=db.TETO_DIARIO_PRATICA)

    r = client.post("/respostas", json={"questao_id": questao_teste, "alternativa": "A"})
    assert r.status_code == 403
    assert "correta" not in r.json()

    r = client.post(f"/revisao/{questao_teste}/avaliar", json={"qualidade": 3, "alternativa": "A"})
    assert r.status_code == 403
    assert "correta" not in r.json()
