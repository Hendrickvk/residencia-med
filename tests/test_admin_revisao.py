"""
Revisão das explicações no admin: a marca é uma por questão, a última vale, e
cada gravação fica na auditoria.
"""

from fastapi.testclient import TestClient

from conduta import db
from api.main import app
from tests.test_admin_acesso import ORIGEM, _entrar_pelo_google, contas  # noqa: F401

CABECALHO = {"Origin": ORIGEM}


def test_marcar_contar_e_auditar(contas, monkeypatch, edicao_teste):  # noqa: F811
    db.init_db()  # a tabela nasce aqui; num branch novo nada a teria criado ainda
    banca, edicao, _ = edicao_teste
    pedido = {"banca": banca, "edicao": edicao}

    def contagem(client):
        (linha,) = [e for e in client.get("/admin/revisao/edicoes").json()["edicoes"]
                    if (e["banca"], e["edicao"]) == (banca, edicao)]
        return linha["total"], linha["revisadas"], linha["ajustar"]

    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        questoes = client.get("/admin/revisao", params=pedido).json()["questoes"]
        assert [q["numero"] for q in questoes] == [5, 12, 30]
        assert contagem(client) == (3, 0, 0)

        caminho = f"/admin/revisao/{questoes[0]['id']}"
        r = client.put(caminho, json={"status": "ajustar", "nota": " motivo errado "}, headers=CABECALHO)
        assert r.status_code == 200, r.text
        assert contagem(client) == (3, 1, 1)
        assert client.get("/admin/revisao", params=pedido).json()["questoes"][0]["nota"] == "motivo errado"

        assert client.put(caminho, json={"status": "ok"}, headers=CABECALHO).status_code == 200
        assert contagem(client) == (3, 1, 0)

        assert client.put(caminho, json={"status": "talvez"}, headers=CABECALHO).status_code == 422
        assert client.put("/admin/revisao/999999999", json={"status": "ok"}, headers=CABECALHO).status_code == 410

    with db.get_conn() as conn:
        acoes = conn.execute(
            "SELECT antes, depois FROM admin_acoes WHERE acao = 'revisar_explicacao' AND alvo = ? ORDER BY id",
            (str(questoes[0]["id"]),),
        ).fetchall()
    assert [a["depois"]["status"] for a in acoes] == ["ajustar", "ok"]
    assert acoes[0]["antes"] is None and acoes[1]["antes"]["nota"] == "motivo errado"
