"""
Banco de questões no admin do app (`/admin/questoes`), só leitura. Quem entra
já é cobrado pela varredura de test_admin_acesso.py; aqui se conferem os
filtros e a questão completa.
"""

from fastapi.testclient import TestClient

from conduta import db
from api.main import app
from tests.test_admin_acesso import _entrar_pelo_google, contas  # noqa: F401


def test_filtro_por_prova_busca_por_id_e_questao_completa(contas, monkeypatch, edicao_teste):  # noqa: F811
    banca, edicao, numeros = edicao_teste
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))

        da_prova = client.get("/admin/questoes", params={"banca": banca, "edicao": edicao}).json()
        assert da_prova["total"] == len(numeros)
        assert [q["numero_prova"] for q in da_prova["questoes"]] == sorted(numeros)

        alvo = da_prova["questoes"][0]["id"]
        por_id = client.get("/admin/questoes", params={"busca": str(alvo)}).json()
        assert alvo in [q["id"] for q in por_id["questoes"]]

        por_texto = client.get("/admin/questoes", params={"busca": f"{edicao}] Questão 12"}).json()
        assert por_texto["total"] == 1

        questao = client.get(f"/admin/questoes/{alvo}").json()
        assert questao["resposta_correta"] == "A"
        assert questao["alternativas"] == {"A": "certa", "B": "errada"}
        assert questao["provas"][0]["edicao"] == edicao
        assert "imagem" not in questao

        assert client.get("/admin/questoes/999999999").status_code == 410
        assert "areas" in client.get("/admin/questoes/filtros").json()


def test_segunda_pagina_nao_repete_a_primeira(edicao_teste):
    banca, edicao, _ = edicao_teste
    total, primeira = db.listar_questoes_admin(banca=banca, edicao=edicao, limite=2)
    _, segunda = db.listar_questoes_admin(banca=banca, edicao=edicao, limite=2, offset=2)
    assert total == 3 and len(primeira) == 2 and len(segunda) == 1
    assert segunda[0]["id"] not in [q["id"] for q in primeira]
