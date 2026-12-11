"""
As páginas estáticas das provas (scripts/gerar_paginas_publicas.py), montadas
com dados de mentira: o que o Google vai ler, e o que não pode sair daqui.
"""

import importlib.util
import json
import re
from pathlib import Path

import pytest

_CAMINHO = Path(__file__).resolve().parent.parent / "scripts" / "gerar_paginas_publicas.py"
_spec = importlib.util.spec_from_file_location("gerar_paginas_publicas", _CAMINHO)
gp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gp)

DISCUSSAO = (
    "A paciente tem insuficiência cardíaca descompensada, com congestão evidente. "
    "O diurético de alça alivia a congestão e o ecocardiograma define a fração de ejeção, "
    "que separa a insuficiência com fração reduzida da preservada e muda o tratamento de longo prazo, "
    "do betabloqueador ao inibidor da neprilisina. "
    "Esta frase cruza o tamanho da prévia, então ainda entra inteira. "
    "Esta outra já não pode aparecer na página pública, de jeito nenhum.\n\n"
    "SEGUNDO PARÁGRAFO: a análise de cada alternativa, que fica só no app."
)


def _questao(id_, **extra):
    return {
        "id": id_,
        "enunciado": "Mulher de 58 anos com dispneia </script> e edema.\n| Exame | Resultado |\n| BNP | 980 |\nQual a conduta?",
        "alternativas": json.dumps({"A": "Betabloqueador", "B": "Cateterismo", "C": "Diurético de alça", "D": "Transplante"}),
        "resposta_correta": "C",
        "explicacao": DISCUSSAO,
        "area": "Clínica Médica",
        "especialidade": "Cardiologia",
        "subtopico": None,
        "tem_imagem": False,
        **extra,
    }


@pytest.fixture
def paginas():
    edicoes = [{"banca": "REVALIDA", "edicao": "2025/1", "total": 2, "gabarito_preliminar": False}]
    lista = [(1, _questao(10)), (2, _questao(11, tem_imagem=True, explicacao=""))]
    return gp.montar(edicoes, lambda banca, edicao: lista)


def test_enderecos_e_sitemap(paginas):
    html, mapa = paginas
    assert set(html) == {"/provas/", "/provas/revalida-2025-1/", "/provas/revalida-2025-1/1/", "/provas/revalida-2025-1/2/"}
    # Todo endereço termina em barra: é assim que o Caddy acha a pasta.
    locs = re.findall(r"<loc>https://qualaconduta\.com\.br(.*?)</loc>", mapa)
    assert locs == ["/", "/experimentar", *html]


def test_questao_mostra_so_o_comeco_da_discussao(paginas):
    pagina = paginas[0]["/provas/revalida-2025-1/1/"]
    assert "Revalida 2025/1, questão 1 comentada" in pagina
    assert '<link rel="canonical" href="https://qualaconduta.com.br/provas/revalida-2025-1/1/"' in pagina
    assert "Resposta: C" in pagina
    assert "O diurético de alça alivia a congestão" in pagina
    assert "de jeito nenhum" not in pagina
    assert "SEGUNDO PARÁGRAFO" not in pagina
    assert 'href="/experimentar?q=10"' in pagina
    assert '<a href="/provas/revalida-2025-1/2/">Questão 2 →</a>' in pagina


def test_texto_do_banco_nao_vira_html(paginas):
    pagina = paginas[0]["/provas/revalida-2025-1/1/"]
    # A tabela do enunciado vira tabela; o resto é texto escapado.
    assert "<th>Exame</th>" in pagina and "<td>980</td>" in pagina
    corpo = pagina.split("<body>", 1)[1]
    assert "</script>" not in corpo
    # No JSON-LD, `</` vem escapado para não fechar o <script>.
    ld = re.search(r'<script type="application/ld\+json">(.*?)</script>', pagina, re.S).group(1)
    assert "</" not in ld
    dados = json.loads(ld.replace("<\\/", "</"))
    assert dados["hasPart"]["acceptedAnswer"]["text"] == "Diurético de alça"
    assert len(dados["hasPart"]["suggestedAnswer"]) == 3


def test_questao_com_figura_leva_a_criar_conta(paginas):
    pagina = paginas[0]["/provas/revalida-2025-1/2/"]
    assert "/experimentar?q=11" not in pagina
    assert 'href="/login?criar"' in pagina
    assert "tem uma figura" in pagina


def test_previa_corta_no_fim_da_frase():
    assert gp.previa_discussao("Curta.") == "Curta."
    previa = gp.previa_discussao("a" * 330 + ". Depois. Mais.", tamanho=320)
    assert previa.endswith(".") and "Depois" not in previa


def test_slug_estavel():
    assert gp.slug_prova("REVALIDA", "2025/1") == "revalida-2025-1"
    assert gp.slug_prova("ENAMED", "2026") == "enamed-2026"


def test_fontes_vem_do_proprio_site(paginas):
    # Sem Google Fonts: nada de pedir a fonte a outro servidor (o IP de quem
    # lê ia para o Google). Todo arquivo de fonte citado existe na pasta que
    # o build copia para o dist/.
    raiz = Path(__file__).resolve().parents[1] / "frontend" / "public"
    for pagina in paginas[0].values():
        assert "fonts.googleapis.com" not in pagina and "fonts.gstatic.com" not in pagina
        arquivos = set(re.findall(r"/fonts/[\w.-]+\.woff2", pagina))
        assert "/fonts/archivo-latin-wdth-normal.woff2" in arquivos
        for arquivo in arquivos:
            assert (raiz / arquivo.lstrip("/")).is_file(), arquivo
