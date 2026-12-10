"""
Criar e editar questão pelo admin do app. Quem entra já é cobrado pela
varredura de test_admin_acesso.py; aqui se conferem a validação, a imagem e a
auditoria.
"""

import base64

from fastapi.testclient import TestClient

from conduta import db
from api.main import app
from api.schemas import IMAGEM_MAX_BYTES
from tests.test_admin_acesso import ORIGEM, _entrar_pelo_google, contas  # noqa: F401

PNG = b"\x89PNG\r\n\x1a\n" + b"conteudo de teste"
CABECALHO = {"Origin": ORIGEM}


def _corpo(area_id, **mudancas):
    return {
        "area_id": area_id, "enunciado": "[pytest] enunciado criado pelo admin",
        "alternativas": {"A": "um", "B": "dois", "C": "três", "D": "quatro", "E": ""},
        "resposta_correta": "B", "explicacao": "porque sim", "banca": "PYTEST", "ano": 2025,
        "tipo_pergunta": db.TIPOS_PERGUNTA[0], **mudancas,
    }


def _b64(dados):
    return base64.b64encode(dados).decode("ascii")


def _auditoria(questao_id):
    with db.get_conn() as conn:
        return conn.execute(
            "SELECT acao, antes, depois FROM admin_acoes WHERE alvo = ? AND acao LIKE ? ORDER BY id",
            (str(questao_id), "%questao"),
        ).fetchall()


def test_criar_editar_e_auditar(contas, monkeypatch, area_teste):  # noqa: F811
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))

        r = client.post("/admin/questoes", json=_corpo(area_teste, imagem_base64=_b64(PNG)), headers=CABECALHO)
        assert r.status_code == 201, r.text
        questao_id = r.json()["id"]
        criada = db.obter_questao(questao_id)
        assert bytes(criada["imagem"]) == PNG and criada["imagem_mime"] == "image/png"
        assert "E" not in criada["alternativas"]

        repetida = client.post("/admin/questoes", json=_corpo(area_teste), headers=CABECALHO)
        assert repetida.status_code == 409

        # Editar o texto não mexe na imagem nem a copia para a auditoria.
        caminho = f"/admin/questoes/{questao_id}"
        r = client.put(caminho, json=_corpo(area_teste, resposta_correta="C"), headers=CABECALHO)
        assert r.status_code == 200, r.text
        assert bytes(db.obter_questao(questao_id)["imagem"]) == PNG

        r = client.put(caminho, json=_corpo(area_teste, remover_imagem=True), headers=CABECALHO)
        assert r.status_code == 200, r.text
        assert db.obter_questao(questao_id)["imagem"] is None

    linhas = _auditoria(questao_id)
    assert [linha["acao"] for linha in linhas] == ["criar_questao", "editar_questao", "editar_questao"]
    assert linhas[1]["antes"]["resposta_correta"] == "B" and linhas[1]["depois"]["resposta_correta"] == "C"
    assert "imagem" not in linhas[1]["antes"]
    assert linhas[2]["antes"]["imagem"] == {"base64": _b64(PNG)}


def test_formulario_invalido_nao_grava(contas, monkeypatch, area_teste):  # noqa: F811
    ruins = [
        _corpo(area_teste, enunciado="   "),
        _corpo(area_teste, alternativas={"A": "um", "B": "dois"}),
        _corpo(area_teste, resposta_correta="E"),
        _corpo(area_teste, tipo_pergunta="Palpite"),
        _corpo(999_999_999),
        _corpo(area_teste, subtopico_id=999_999_999),
        _corpo(area_teste, imagem_base64=_b64(b"<svg onload=alert(1)>")),
        _corpo(area_teste, imagem_base64="isto não é base64"),
        _corpo(area_teste, imagem_base64=_b64(PNG + b"0" * IMAGEM_MAX_BYTES)),
    ]
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        for corpo in ruins:
            r = client.post("/admin/questoes", json=corpo, headers=CABECALHO)
            assert r.status_code == 422, (r.status_code, r.text[:200])
        assert client.put("/admin/questoes/999999999", json=_corpo(area_teste), headers=CABECALHO).status_code == 410
    assert db.contar_questoes_filtradas(area_id=area_teste) == 0


def test_questao_de_caderno_mantem_banca_e_ano(contas, monkeypatch, area_teste, edicao_teste):  # noqa: F811
    banca, edicao, _ = edicao_teste
    _, linhas = db.listar_questoes_admin(banca=banca, edicao=edicao)
    questao_id = linhas[0]["id"]
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        r = client.put(f"/admin/questoes/{questao_id}",
                       json=_corpo(area_teste, banca="OUTRA", ano=1999), headers=CABECALHO)
        assert r.status_code == 200, r.text
    questao = db.obter_questao(questao_id)
    assert (questao["banca"], questao["ano"]) == ("PYTEST", 2025)
