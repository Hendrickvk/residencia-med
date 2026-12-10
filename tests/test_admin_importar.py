"""
Importar planilha pelo admin: a prévia não grava, a gravação entra inteira com
uma linha de auditoria, e arquivo ruim é recusado.
"""

import csv
import io
import zipfile

import openpyxl
from fastapi.testclient import TestClient

from conduta import db, importador_questoes as imp
from api.main import app
from tests.test_admin_acesso import ORIGEM, _entrar_pelo_google, contas  # noqa: F401

CABECALHO = {"Origin": ORIGEM, "Content-Type": "application/octet-stream"}
COLUNAS = ["Área", "enunciado", "a", "b", "c", "d", "Gabarito", "tipo", "banca", "ano"]


def _linha(area, enunciado, **mudancas):
    linha = {"Área": area, "enunciado": enunciado, "a": "um", "b": "dois", "c": "três", "d": "quatro",
             "Gabarito": "b", "tipo": db.TIPOS_PERGUNTA[0], "banca": "PYTEST", "ano": 2025, **mudancas}
    return [linha[c] for c in COLUNAS]


def _xlsx(linhas):
    pasta = openpyxl.Workbook()
    for linha in [COLUNAS, *linhas]:
        pasta.active.append(linha)
    buffer = io.BytesIO()
    pasta.save(buffer)
    return buffer.getvalue()


def test_ler_arquivo_aceita_csv_do_excel():
    """Ponto e vírgula, cp1252 e linha vazia no meio, sem perder o número."""
    texto = io.StringIO()
    escritor = csv.writer(texto, delimiter=";")
    escritor.writerows([COLUNAS, [""] * len(COLUNAS), _linha("Cirurgia", "Questão, com vírgula")])
    (numero, linha), = imp.ler_arquivo(texto.getvalue().encode("cp1252"))
    assert (numero, linha["area"], linha["enunciado"]) == (3, "Cirurgia", "Questão, com vírgula")


def test_previa_nao_grava_e_importacao_grava_com_auditoria(contas, monkeypatch):  # noqa: F811
    marca = "[pytest importar]"
    planilha = _xlsx([
        _linha("Cirurgia", f"{marca} primeira"),
        _linha("Cirurgia", f"{marca} segunda"),
        _linha("Cirurgia", f"{marca} primeira"),                 # repetida no arquivo
        _linha("Astrologia", f"{marca} sem área"),
        _linha("Cirurgia", f"{marca} sem gabarito", Gabarito="E"),
        _linha("Cirurgia", f"{marca} ano ruim", ano="ontem"),
    ])

    def gravadas():
        with db.get_conn() as conn:
            return conn.execute("SELECT * FROM questoes WHERE enunciado LIKE ? ORDER BY id", (f"{marca}%",)).fetchall()

    def apagar():
        with db.get_conn() as conn:
            conn.execute("DELETE FROM questoes WHERE enunciado LIKE ?", (f"{marca}%",))

    apagar()
    try:
        with TestClient(app) as client:
            _entrar_pelo_google(client, monkeypatch, contas(admin=True))

            r = client.post("/admin/questoes/importar/previa", content=planilha, headers=CABECALHO)
            assert r.status_code == 200, r.text
            previa = r.json()
            assert (previa["total"], previa["novas"], previa["duplicadas"]) == (6, 2, [4])
            assert [e["linha"] for e in previa["erros"]] == [5, 6, 7]
            assert gravadas() == []

            r = client.post("/admin/questoes/importar", content=planilha, headers=CABECALHO)
            assert r.status_code == 200, r.text
            assert r.json()["novas"] == 2
            linhas = gravadas()
            assert [(q["resposta_correta"], q["ano"], q["banca"]) for q in linhas] == [("B", 2025, "PYTEST")] * 2

            # De novo o mesmo arquivo: não há o que gravar.
            assert client.post("/admin/questoes/importar", content=planilha, headers=CABECALHO).status_code == 409

            modelo = client.get("/admin/questoes/importar/modelo")
            assert modelo.status_code == 200 and imp.ler_arquivo(modelo.content)

        with db.get_conn() as conn:
            acao = conn.execute(
                "SELECT depois FROM admin_acoes WHERE acao = 'importar_questoes' ORDER BY id DESC LIMIT 1"
            ).fetchone()
        assert acao["depois"]["ids"] == [q["id"] for q in linhas]
    finally:
        apagar()


def test_arquivo_ruim_e_recusado(contas, monkeypatch):  # noqa: F811
    bomba = io.BytesIO()
    with zipfile.ZipFile(bomba, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("xl/worksheets/sheet1.xml", b"0" * (50 * 1024 * 1024))
    ruins = [
        (b"", 400),
        (b"isto,nao,e\n1,2,3\n", 400),
        (b"PK\x03\x04 zip quebrado", 400),
        (bomba.getvalue(), 400),
        (_xlsx([_linha("Cirurgia", f"q{i}") for i in range(imp.LINHAS_MAX + 1)]), 400),
        (b"0" * (imp.ARQUIVO_MAX_BYTES + 1), 413),
    ]
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        for dados, esperado in ruins:
            r = client.post("/admin/questoes/importar/previa", content=dados, headers=CABECALHO)
            assert r.status_code == esperado, (r.status_code, r.text[:200])
