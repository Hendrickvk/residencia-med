"""
Relatos no admin do app (`/admin/relatos`). Quem entra já é cobrado pela
varredura de test_admin_acesso.py; aqui se confere a lista e o "resolver".
"""

from fastapi.testclient import TestClient

from conduta import db
from api.main import app
from tests.test_admin_acesso import ORIGEM, _entrar_pelo_google, contas  # noqa: F401


def _auditoria(relato_id):
    with db.get_conn() as conn:
        return conn.execute(
            "SELECT email, depois FROM admin_acoes WHERE acao = 'resolver_relato' AND alvo = ?",
            (str(relato_id),),
        ).fetchall()


def test_lista_traz_a_questao_e_resolver_audita_uma_vez(contas, monkeypatch, usuario_teste, questao_teste):  # noqa: F811
    relato_id = db.relatar_erro_questao(usuario_teste, questao_teste, "Gabarito", "a certa é a B")
    email = contas(admin=True)
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, email)

        lista = client.get("/admin/relatos").json()
        relato = next(r for r in lista["relatos"] if r["id"] == relato_id)
        assert relato["alternativas"] == {"A": "certa", "B": "errada"}
        assert relato["resposta_correta"] == "A"
        assert relato["tem_imagem"] is False
        assert lista["total"] >= 1

        caminho = f"/admin/relatos/{relato_id}/resolver"
        assert client.post(caminho, headers={"Origin": ORIGEM}).status_code == 200
        assert client.post(caminho, headers={"Origin": ORIGEM}).status_code == 409
        assert all(r["id"] != relato_id for r in client.get("/admin/relatos").json()["relatos"])

    linhas = _auditoria(relato_id)
    assert [linha["email"] for linha in linhas] == [email]
    assert linhas[0]["depois"]["questao_id"] == questao_teste
    assert any(r["id"] == relato_id for r in db.relatos_resolvidos_a_avisar(usuario_teste))


def test_resolver_sem_origin_e_recusado(contas, monkeypatch, usuario_teste, questao_teste):  # noqa: F811
    relato_id = db.relatar_erro_questao(usuario_teste, questao_teste, "Imagem")
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        assert client.post(f"/admin/relatos/{relato_id}/resolver").status_code == 403
    assert any(r["id"] == relato_id for r in db.listar_relatos())
