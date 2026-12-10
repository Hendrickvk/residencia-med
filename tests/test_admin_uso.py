"""
`GET /admin/uso`, a tela "Uso da plataforma" no app. Quem entra já é cobrado
pela varredura de test_admin_acesso.py; aqui se confere o que a rota entrega.
"""

import datetime

from fastapi.testclient import TestClient

from conduta import db
from api.main import app
from tests.test_admin_acesso import _entrar_pelo_google, contas  # noqa: F401


def test_uso_entrega_os_14_dias_e_as_listas(contas, monkeypatch):  # noqa: F811
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        r = client.get("/admin/uso")
    assert r.status_code == 200, r.text
    uso = r.json()
    hoje = db.hoje_br()
    assert [d["dia"] for d in uso["ativas_por_dia"]] == [
        (hoje - datetime.timedelta(days=n)).isoformat() for n in range(13, -1, -1)
    ]
    assert {"contas", "ativas", "semana", "por_conta", "suspeitas", "erros"} <= uso.keys()
    assert not [c for c in uso["por_conta"] if c["email"].startswith("pytest_")]


def test_o_primeiro_dos_14_dias_conta_desde_a_meia_noite(usuario_teste, questao_teste):
    primeiro = db.hoje_br() - datetime.timedelta(days=13)
    db.registrar_resposta(questao_teste, "A", True, usuario_id=usuario_teste)
    with db.get_conn() as conn:
        conn.execute(
            "UPDATE respostas SET respondida_em = ? WHERE usuario_id = ?",
            (f"{primeiro.isoformat()}T00:00:01", usuario_teste),
        )
    por_dia = {d["dia"]: d["ativas"] for d in db.metricas_uso(excluir_testes=False)["ativas_por_dia"]}
    assert por_dia.get(primeiro, 0) >= 1
