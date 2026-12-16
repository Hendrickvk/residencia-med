"""
Conduta+ (conduta/plano.py): com a cobrança desligada nada muda; ligada, a
conta grátis tem os limites do plano e o assinante, não.
"""

import datetime
import uuid

import pytest
from fastapi.testclient import TestClient

from api.main import app
from conduta import db, plano
from tests.conftest import confirmar_email


@pytest.fixture(autouse=True, scope="module")
def _tabelas_existem():
    db.init_db()


@pytest.fixture()
def cobranca(monkeypatch):
    """Liga a cobrança só neste teste."""
    monkeypatch.setenv("COBRANCA_CONDUTA", "ligada")


@pytest.fixture()
def cliente():
    """Conta nova, confirmada e logada. Devolve (client, usuario_id)."""
    email = f"pytest_plano_{uuid.uuid4().hex[:10]}@teste.local"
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


def _tirar_teste(usuario_id):
    """Conta grátis de verdade: o teste de 7 dias já foi e acabou."""
    with db.get_conn() as conn:
        conn.execute(
            "UPDATE usuarios SET teste_plano_em = ?, plano_ate = NULL, plano_origem = NULL WHERE id = ?",
            (db.agora_br(), usuario_id),
        )


# --- cobrança desligada: tudo como antes --------------------------------------

def test_desligada_todo_mundo_e_assinante(cliente, monkeypatch):
    monkeypatch.delenv("COBRANCA_CONDUTA", raising=False)
    client, usuario_id = cliente
    me = client.get("/me").json()
    assert me["plano"]["cobranca"] is False
    assert me["plano"]["assinante"] is True
    assert me["plano"]["limites"]["casos_por_dia"] == db.TETO_DIARIO_PRATICA
    # E não gasta o teste: ele fica para quando a cobrança ligar.
    assert db.obter_usuario(usuario_id)["teste_plano_em"] is None


def test_desligada_filtros_livres(cliente, area_teste, quatro_questoes, monkeypatch):
    monkeypatch.delenv("COBRANCA_CONDUTA", raising=False)
    client, _ = cliente
    r = client.get("/praticar/sessao", params={"area_id": area_teste, "ano": 2024, "quantidade": 2})
    assert r.status_code == 200


# --- teste de 7 dias -------------------------------------------------------------

def test_teste_de_7_dias_na_primeira_visita_e_uma_vez_so(cliente, cobranca):
    client, usuario_id = cliente
    me = client.get("/me").json()["plano"]
    assert me["assinante"] is True
    assert me["origem"] == "teste"
    fim = datetime.datetime.fromisoformat(me["ate"])
    assert datetime.timedelta(days=6) < fim - db.agora_br() <= datetime.timedelta(days=7)

    # Acabou: a próxima visita não dá outro.
    with db.get_conn() as conn:
        conn.execute("UPDATE usuarios SET plano_ate = ? WHERE id = ?",
                     (db.agora_br() - datetime.timedelta(minutes=1), usuario_id))
    me = client.get("/me").json()["plano"]
    assert me["assinante"] is False
    assert me["ate"] is None
    with db.get_conn() as conn:
        testes = conn.execute(
            "SELECT COUNT(*) AS n FROM plano_eventos WHERE usuario_id = ? AND origem = 'teste'", (usuario_id,),
        ).fetchone()["n"]
    assert testes == 1


# --- conta grátis --------------------------------------------------------------

def test_gratis_tem_20_casos_por_dia(cliente, cobranca, area_teste, quatro_questoes):
    client, usuario_id = cliente
    _tirar_teste(usuario_id)
    assert client.get("/me").json()["plano"]["limites"]["casos_por_dia"] == plano.TETO_GRATIS_PRATICA

    db.consumir_cota_pratica(usuario_id=usuario_id, quantidade=plano.TETO_GRATIS_PRATICA - 1)
    r = client.get("/praticar/sessao", params={"area_id": area_teste, "quantidade": 4})
    assert r.status_code == 200
    assert len(r.json()["questoes"]) == 1

    r = client.get("/praticar/sessao", params={"area_id": area_teste, "quantidade": 4})
    assert r.status_code == 403
    assert r.json()["detail"]["codigo"] == plano.CODIGO


def test_gratis_nao_responde_caso_alem_da_cota(cliente, cobranca, questao_teste):
    client, usuario_id = cliente
    _tirar_teste(usuario_id)
    db.consumir_cota_pratica(usuario_id=usuario_id, quantidade=plano.TETO_GRATIS_PRATICA)
    r = client.post("/respostas", json={"questao_id": questao_teste, "alternativa": "A"})
    assert r.status_code == 403


def test_gratis_filtra_por_area_e_banca_mas_nao_por_ano(cliente, cobranca, area_teste, quatro_questoes):
    client, usuario_id = cliente
    _tirar_teste(usuario_id)
    assert client.get("/praticar/sessao", params={"area_id": area_teste, "banca": "PYTEST",
                                                  "quantidade": 1}).status_code == 200
    for filtro in ({"ano": 2024}, {"apenas_erros": True}, {"excluir_respondidas": True}):
        r = client.get("/praticar/sessao", params={"area_id": area_teste, "quantidade": 1, **filtro})
        assert r.status_code == 403, filtro
        assert r.json()["detail"]["codigo"] == plano.CODIGO


def test_gratis_um_simulado_de_ate_25_por_semana(cliente, cobranca, area_teste, quatro_questoes):
    client, usuario_id = cliente
    _tirar_teste(usuario_id)
    corpo = {"area_id": area_teste, "banca": "PYTEST", "num_questoes": 4, "tempo_limite_min": 10}
    r = client.post("/simulados", json=corpo)
    assert r.status_code == 201
    # Não gastou os casos grátis do dia.
    assert db.consumir_cota_pratica(usuario_id=usuario_id, quantidade=plano.TETO_GRATIS_PRATICA,
                                    teto=plano.TETO_GRATIS_PRATICA) == plano.TETO_GRATIS_PRATICA

    r = client.post("/simulados", json=corpo)
    assert r.status_code == 403
    assert r.json()["detail"]["codigo"] == plano.CODIGO


def test_gratis_nao_faz_a_prova_oficial_inteira(cliente, cobranca, edicao_teste):
    client, usuario_id = cliente
    _tirar_teste(usuario_id)
    banca, edicao, _ = edicao_teste
    r = client.post("/simulados/oficial", json={"banca": banca, "edicao": edicao})
    assert r.status_code == 403
    assert r.json()["detail"]["codigo"] == plano.CODIGO
    # Um bloco, sim.
    r = client.post("/simulados/oficial", json={"banca": banca, "edicao": edicao, "bloco": 1})
    assert r.status_code == 201


def test_gratis_painel_sem_prioridades(cliente, cobranca):
    client, usuario_id = cliente
    _tirar_teste(usuario_id)
    painel = client.get("/painel").json()
    assert painel["conduta_mais"] is False
    assert painel["prioridades"] == []
    assert painel["nota_projetada"] is None
    assert painel["por_tipo"] == []


def test_gratis_nao_importa_cartoes(cliente, cobranca):
    client, usuario_id = cliente
    _tirar_teste(usuario_id)
    pasta = client.post("/cartoes/pastas", json={"nome": "pytest"}).json()["id"]
    baralho = client.post("/cartoes/baralhos", json={"pasta_id": pasta, "nome": "pytest"})
    assert baralho.status_code == 201
    r = client.post(f"/cartoes/baralhos/{baralho.json()['id']}/importar", content=b"frente\tverso\n")
    assert r.status_code == 403
    assert r.json()["detail"]["codigo"] == plano.CODIGO


# --- assinante -----------------------------------------------------------------

def test_assinante_nao_tem_os_limites(cliente, cobranca, area_teste, quatro_questoes, edicao_teste):
    client, usuario_id = cliente
    _tirar_teste(usuario_id)
    db.conceder_plano(usuario_id, dias=30, origem="cortesia", por="pytest")
    me = client.get("/me").json()["plano"]
    assert me["assinante"] is True and me["origem"] == "cortesia"

    db.consumir_cota_pratica(usuario_id=usuario_id, quantidade=plano.TETO_GRATIS_PRATICA)
    r = client.get("/praticar/sessao", params={"area_id": area_teste, "ano": 2024, "quantidade": 2})
    assert r.status_code == 200
    banca, edicao, _ = edicao_teste
    assert client.post("/simulados/oficial", json={"banca": banca, "edicao": edicao}).status_code == 201
    assert client.get("/painel").json()["conduta_mais"] is True


def test_conceder_soma_ao_que_ja_tem_e_remover_tira(usuario_teste):
    primeiro = db.conceder_plano(usuario_teste, dias=10, origem="cortesia")
    segundo = db.conceder_plano(usuario_teste, dias=5, origem="cortesia")
    assert segundo - primeiro == datetime.timedelta(days=5)
    assert any(a["id"] == usuario_teste for a in db.listar_assinantes())

    assert db.remover_plano(usuario_teste, por="pytest") is True
    assert db.obter_usuario(usuario_teste)["plano_ate"] is None
    assert db.remover_plano(-1) is False


def test_admin_cortesia_por_email_e_tirar(cliente, monkeypatch):
    """A rota do admin: 409 (e não 404, que ali quer dizer "não é admin")
    para e-mail sem conta."""
    from api.routers.admin import admin_da_requisicao, exigir_admin

    client, usuario_id = cliente
    email = db.obter_usuario(usuario_id)["email"]
    admin = {"id": 0, "email": "admin@teste.local"}
    app.dependency_overrides[exigir_admin] = lambda: admin
    app.dependency_overrides[admin_da_requisicao] = lambda: admin
    try:
        r = client.post("/admin/assinantes", json={"email": email, "dias": 30})
        assert r.status_code == 200, r.text
        assert any(a["id"] == usuario_id for a in client.get("/admin/assinantes").json()["assinantes"])
        assert client.post("/admin/assinantes", json={"email": "pytest_ninguem@teste.local", "dias": 3}).status_code == 409
        assert client.delete(f"/admin/assinantes/{usuario_id}").status_code == 204
        assert client.delete("/admin/assinantes/-1").status_code == 409
    finally:
        app.dependency_overrides.clear()
