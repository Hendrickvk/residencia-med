"""
Arquivar questão: ela some de todo caminho que oferece questão às alunas, o
histórico de quem respondeu fica, e dá para trazer de volta.
"""

from fastapi.testclient import TestClient

from conduta import db, repeticao_espacada as sr
from api.main import app
from tests.test_admin_acesso import ORIGEM, _entrar_pelo_google, contas  # noqa: F401

CABECALHO = {"Origin": ORIGEM}


def _onde_aparece(questao_id, *, usuario_id, area_id, banca, edicao):
    """Para cada caminho, se a questão está lá."""
    def tem(linhas, chave="id"):
        return questao_id in [linha[chave] for linha in linhas]

    return {
        "praticar": questao_id in db.ids_questoes_filtro_pratica(area_id=area_id, usuario_id=usuario_id),
        "por_id": tem(db.obter_questoes_por_ids([questao_id], usuario_id=usuario_id)),
        "simulado": tem(db.questoes_aleatorias(area_id, limite=50)),
        "prova_oficial": questao_id in db.ids_questoes_da_edicao(banca, edicao),
        "visitante": db.sortear_questao_visitante(questao_id=questao_id) is not None,
        "busca": tem(db.busca_global(edicao, limite=50)),
        "revisao": tem(sr.questoes_para_revisar_hoje(usuario_id=usuario_id)),
        "fila": tem(sr.fila_revisao(usuario_id=usuario_id)),
        "marcadas": tem(db.listar_questoes_marcadas(usuario_id=usuario_id)),
        "resumo_marcadas": tem(db.resumo_questoes_marcadas(usuario_id=usuario_id)),
        "lista_admin": tem(db.listar_questoes_admin(banca=banca, edicao=edicao)[1]),
    }


def _contagens(*, usuario_id, area_id, banca, edicao):
    caderno = [e for e in db.listar_edicoes_oficiais() if (e["banca"], e["edicao"]) == (banca, edicao)]
    return (
        db.contar_questoes_filtradas(area_id=area_id),
        db.contar_questoes_disponiveis(area_id),
        caderno[0]["total"],
        sr.contar_fila_revisao(usuario_id=usuario_id),
    )


def test_arquivar_tira_de_todos_os_caminhos_e_restaurar_devolve(
    contas, monkeypatch, area_teste, edicao_teste, usuario_teste  # noqa: F811
):
    db.init_db()  # a coluna nasce aqui; num branch novo nada a teria criado ainda
    banca, edicao, _ = edicao_teste
    questao_id = db.ids_questoes_da_edicao(banca, edicao)[0]
    onde = {"usuario_id": usuario_teste, "area_id": area_teste, "banca": banca, "edicao": edicao}

    db.registrar_resposta(questao_id, "B", False, usuario_id=usuario_teste)
    sr.registrar_revisao(questao_id, 1, usuario_id=usuario_teste)
    db.marcar_questao(usuario_teste, questao_id)
    with db.get_conn() as conn:
        conn.execute("UPDATE revisao SET proxima_revisao = ? WHERE usuario_id = ?",
                     (db.agora_br().replace(year=2000), usuario_teste))
    antes = _onde_aparece(questao_id, **onde)
    assert all(antes.values()), antes
    assert _contagens(**onde) == (3, 3, 3, 1)

    caminho = f"/admin/questoes/{questao_id}"
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))

        assert client.post(f"{caminho}/arquivar", headers=CABECALHO).status_code == 200
        assert client.post(f"{caminho}/arquivar", headers=CABECALHO).status_code == 409
        depois = _onde_aparece(questao_id, **onde)
        assert not any(depois.values()), depois
        assert _contagens(**onde) == (2, 2, 2, 0)
        assert client.get(caminho).json()["arquivada_em"]
        arquivadas = client.get("/admin/questoes", params={"arquivadas": True, "area_id": area_teste}).json()
        assert arquivadas["total"] == 1

        # O que ela já respondeu continua contando.
        assert db.desempenho_dashboard_combinado(usuario_id=usuario_teste)["por_area"][0]["total"] == 1

        assert client.post(f"{caminho}/restaurar", headers=CABECALHO).status_code == 200
        assert client.post(f"{caminho}/restaurar", headers=CABECALHO).status_code == 409

    voltou = _onde_aparece(questao_id, **onde)
    assert all(voltou.values()), voltou
    with db.get_conn() as conn:
        acoes = conn.execute(
            "SELECT acao, antes FROM admin_acoes WHERE alvo = ? ORDER BY id", (str(questao_id),)
        ).fetchall()
    assert [a["acao"] for a in acoes] == ["arquivar_questao", "restaurar_questao"]
    assert acoes[0]["antes"]["enunciado"] and acoes[0]["antes"]["alternativas"]
