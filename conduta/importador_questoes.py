"""
Importação em massa de questões a partir de uma planilha (.xlsx ou .csv).

Formato esperado (nomes de coluna flexíveis — veja `COLUNAS_ACEITAS`):

area | especialidade | tema | enunciado | alternativa_a | alternativa_b
| alternativa_c | alternativa_d | alternativa_e | resposta_correta | tipo | explicacao
| banca | ano

- `area` é obrigatória e segue a taxonomia fixa (`db.TAXONOMIA`): pode ser a
  grande área ("Clínica Médica") ou já a especialidade ("Cardiologia"). Um
  nome que não corresponde a nada vira erro da linha — nunca uma área nova.
- `especialidade` e `tema` são opcionais. O tema segue a mesma regra: precisa
  ser um dos temas fixos da área (`db.TEMAS`), senão a linha vira erro.
- `tipo` é o tipo de pergunta (`db.TIPOS_PERGUNTA`), pelo que as alternativas
  pedem, e é obrigatório: sem ele a questão fica fora do filtro do Praticar e
  da seção "Por tipo de pergunta" do Painel.
- `alternativa_e` é opcional (questões com 4 ou 5 alternativas).
- `resposta_correta` deve ser a letra (A, B, C, D ou E).
"""

import csv
import io
import zipfile

import openpyxl

from conduta import db

# Tetos da importação pelo app: o servidor tem pouca memória.
ARQUIVO_MAX_BYTES = 5 * 1024 * 1024
LINHAS_MAX = 2000
# Um .xlsx é um zip: 5 MB podem abrir em centenas.
_XLSX_ABERTO_MAX_BYTES = 40 * 1024 * 1024
# Planilha com formatação sobrando traz milhares de linhas vazias.
_LINHAS_LIDAS_MAX = 20_000


class PlanilhaInvalida(ValueError):
    """A planilha inteira não serve; a mensagem vai para a tela."""

# Aceita variações comuns de nome de coluna / acentuação, para não travar
# a importação por causa de um cabeçalho digitado diferente.
COLUNAS_ACEITAS = {
    "area": "area",
    "área": "area",
    "especialidade": "especialidade",
    "tema": "subtopico",
    "subtopico": "subtopico",
    "subtópico": "subtopico",
    "assunto": "subtopico",
    "enunciado": "enunciado",
    "pergunta": "enunciado",
    "alternativa_a": "alternativa_a",
    "a": "alternativa_a",
    "alternativa_b": "alternativa_b",
    "b": "alternativa_b",
    "alternativa_c": "alternativa_c",
    "c": "alternativa_c",
    "alternativa_d": "alternativa_d",
    "d": "alternativa_d",
    "alternativa_e": "alternativa_e",
    "e": "alternativa_e",
    "tipo": "tipo_pergunta",
    "tipo_pergunta": "tipo_pergunta",
    "tipo_de_pergunta": "tipo_pergunta",
    "resposta_correta": "resposta_correta",
    "gabarito": "resposta_correta",
    "resposta": "resposta_correta",
    "explicacao": "explicacao",
    "explicação": "explicacao",
    "comentario": "explicacao",
    "comentário": "explicacao",
    "banca": "banca",
    "instituicao": "banca",
    "instituição": "banca",
    "ano": "ano",
}

COLUNAS_OBRIGATORIAS = [
    "area", "enunciado", "alternativa_a", "alternativa_b",
    "alternativa_c", "alternativa_d", "resposta_correta", "tipo_pergunta",
]


def _nome_da_coluna(cabecalho) -> str:
    chave = str(cabecalho if cabecalho is not None else "").strip().lower().replace(" ", "_")
    return COLUNAS_ACEITAS.get(chave, chave)


def _texto(valor) -> str:
    if valor is None:
        return ""
    if isinstance(valor, float) and valor.is_integer():
        valor = int(valor)  # o Excel guarda 2024 como 2024.0
    return str(valor).replace("\x00", "").strip()


def _linhas_do_csv(dados: bytes):
    try:
        texto = dados.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto = dados.decode("cp1252", errors="replace")  # CSV salvo pelo Excel no Windows
    cabecalho = texto.split("\n", 1)[0]
    separador = ";" if cabecalho.count(";") > cabecalho.count(",") else ","
    csv.field_size_limit(ARQUIVO_MAX_BYTES)
    return csv.reader(io.StringIO(texto, newline=""), delimiter=separador)


def _linhas_do_xlsx(dados: bytes):
    with zipfile.ZipFile(io.BytesIO(dados)) as z:
        if sum(parte.file_size for parte in z.infolist()) > _XLSX_ABERTO_MAX_BYTES:
            raise PlanilhaInvalida("A planilha é grande demais depois de descompactada.")
    pasta = openpyxl.load_workbook(io.BytesIO(dados), read_only=True, data_only=True)
    yield from pasta.worksheets[0].iter_rows(values_only=True)


def ler_arquivo(dados: bytes) -> list:
    """O arquivo enviado pelo app, como [(número da linha, {coluna: texto})].
    O formato sai do conteúdo (um .xlsx começa com a assinatura de zip)."""
    try:
        brutas = iter(_linhas_do_xlsx(dados) if dados[:4] == b"PK\x03\x04" else _linhas_do_csv(dados))
        colunas = [_nome_da_coluna(c) for c in next(brutas, [])]
        faltando = [c for c in COLUNAS_OBRIGATORIAS if c not in colunas]
        if faltando:
            raise PlanilhaInvalida("Faltam colunas obrigatórias na planilha: " + ", ".join(faltando))
        linhas = []
        for numero, bruta in enumerate(brutas, start=2):
            if numero > _LINHAS_LIDAS_MAX:
                raise PlanilhaInvalida("A planilha tem linhas demais. Apague as vazias do fim.")
            valores = [_texto(v) for v in bruta]
            if not any(valores):
                continue
            if len(linhas) >= LINHAS_MAX:
                raise PlanilhaInvalida(f"A planilha passa de {LINHAS_MAX} linhas. Divida em mais arquivos.")
            linhas.append((numero, dict(zip(colunas, valores))))
    except PlanilhaInvalida:
        raise
    except Exception:
        raise PlanilhaInvalida("Não consegui ler o arquivo. Envie um .xlsx ou um .csv.")
    if not linhas:
        raise PlanilhaInvalida("A planilha não tem nenhuma linha preenchida.")
    return linhas


def ler_planilha(arquivo, nome_arquivo: str):
    """Para o admin no Streamlit. `arquivo` pode ser um caminho ou um objeto
    tipo arquivo (o que vem do st.file_uploader)."""
    import pandas as pd

    if nome_arquivo.lower().endswith(".csv"):
        df = pd.read_csv(arquivo, dtype=str, keep_default_na=False)
    else:
        df = pd.read_excel(arquivo, dtype=str)
        df = df.fillna("")
    return df.rename(columns={col: _nome_da_coluna(col) for col in df.columns})


def validar_planilha(df):
    """Retorna lista de colunas obrigatórias que estão faltando."""
    faltando = [c for c in COLUNAS_OBRIGATORIAS if c not in df.columns]
    return faltando


def analisar(linhas) -> dict:
    """Confere cada linha sem gravar nada. Devolve {"total", "prontas",
    "duplicadas": [número da linha], "erros": [(número, motivo)]}; cada item de
    `prontas` tem a `linha`, o nome da `area` e os campos da questão."""
    prontas, duplicadas, erros = [], [], []
    ids_da_classe, temas_da_area = {}, {}

    for linha_num, row in linhas:
        v = {chave: _texto(row.get(chave)) for chave in set(COLUNAS_ACEITAS.values())}
        alternativas = {letra: v[f"alternativa_{letra.lower()}"] for letra in "ABCDE"}
        if not alternativas["E"]:
            del alternativas["E"]
        resposta_correta = v["resposta_correta"].upper()
        ano = None
        if v["ano"]:
            try:
                ano = int(float(v["ano"]))
            except (ValueError, OverflowError):
                ano = 0

        motivo = None
        if not v["area"]:
            motivo = "Área em branco"
        elif not v["enunciado"]:
            motivo = "Enunciado em branco"
        elif not all(alternativas[letra] for letra in "ABCD"):
            motivo = "Faltam alternativas A a D"
        elif resposta_correta not in alternativas:
            motivo = (f"resposta_correta inválida: '{resposta_correta[:20]}' "
                      f"(use A-{'E' if 'E' in alternativas else 'D'})")
        elif v["tipo_pergunta"] not in db.TIPOS_PERGUNTA:
            motivo = "tipo inválido: '%s' (use %s)" % (v["tipo_pergunta"][:40], ", ".join(db.TIPOS_PERGUNTA))
        elif ano is not None and not 1990 <= ano <= 2100:
            motivo = f"ano inválido: '{v['ano'][:20]}'"
        elif len(v["enunciado"]) > 20_000 or len(v["explicacao"]) > 30_000 or len(v["banca"]) > 40:
            motivo = "Texto longo demais (enunciado 20.000, explicação 30.000, banca 40 caracteres)"
        elif any(len(texto) > 5_000 for texto in alternativas.values()):
            motivo = "Alternativa com mais de 5.000 caracteres"
        if motivo:
            erros.append((linha_num, motivo))
            continue

        classe = db.classificar_area_especialidade(v["area"], v["especialidade"] or None)
        if classe is None:
            erros.append((linha_num, f"Área '{v['area'][:60]}' não corresponde a nenhuma grande área ou especialidade"))
            continue
        if classe not in ids_da_classe:
            ids_da_classe[classe] = db.resolver_area_especialidade(v["area"], v["especialidade"] or None)
        area_id, especialidade_id = ids_da_classe[classe]
        subtopico_id = None
        if v["subtopico"]:
            if area_id not in temas_da_area:
                temas_da_area[area_id] = {db.normalizar_nome(t["nome"]): t for t in db.listar_temas(area_id)}
            tema = temas_da_area[area_id].get(db.normalizar_nome(v["subtopico"]))
            if tema is None:
                erros.append((linha_num, f"Tema '{v['subtopico'][:60]}' não é um dos temas da área"))
                continue
            subtopico_id = tema["id"]
            especialidade_id = especialidade_id or tema["especialidade_id"]

        prontas.append({
            "linha": linha_num, "area": classe[0], "area_id": area_id, "especialidade_id": especialidade_id,
            "subtopico_id": subtopico_id, "enunciado": v["enunciado"], "alternativas": alternativas,
            "resposta_correta": resposta_correta, "explicacao": v["explicacao"], "banca": v["banca"],
            "ano": ano, "tipo_pergunta": v["tipo_pergunta"],
        })

    # Duplicada: mesmo enunciado na mesma área, no banco ou antes no arquivo.
    vistas = db.enunciados_existentes([q["enunciado"] for q in prontas])
    novas = []
    for q in prontas:
        chave = (q["area_id"], q["enunciado"])
        if chave in vistas:
            duplicadas.append(q["linha"])
        else:
            vistas.add(chave)
            novas.append(q)

    return {"total": len(linhas), "prontas": novas, "duplicadas": duplicadas, "erros": erros}


def importar(df):
    """Grava as linhas válidas (admin no Streamlit). Retorna
    {"total", "importadas", "duplicadas", "erros": [(linha, motivo)]}."""
    # +2 = cabeçalho (linha 1) + índice 0-based
    analise = analisar([(i + 2, row) for i, row in enumerate(df.to_dict("records"))])
    for q in analise["prontas"]:
        db.criar_questao(
            q["area_id"], q["subtopico_id"], q["enunciado"], q["alternativas"], q["resposta_correta"],
            q["explicacao"], q["banca"], q["ano"], especialidade_id=q["especialidade_id"],
            tipo_pergunta=q["tipo_pergunta"],
        )
    return {"total": analise["total"], "importadas": len(analise["prontas"]),
            "duplicadas": len(analise["duplicadas"]), "erros": analise["erros"]}


def gerar_template_bytes() -> bytes:
    """Gera um .xlsx modelo (com um exemplo preenchido) para o usuário
    baixar, preencher e reimportar."""
    exemplo = {
        "area": "Clínica Médica",
        "especialidade": "Cardiologia",
        "tema": "Arritmias",
        "enunciado": "Paciente com fibrilação atrial de início há 6 horas, hemodinamicamente "
                      "instável. Qual a conduta imediata?",
        "alternativa_a": "Cardioversão elétrica imediata",
        "alternativa_b": "Anticoagulação plena e reavaliação em 48h",
        "alternativa_c": "Betabloqueador oral e alta",
        "alternativa_d": "Observação clínica sem intervenção",
        "alternativa_e": "",
        "resposta_correta": "A",
        "tipo": "Conduta",
        "explicacao": "Instabilidade hemodinâmica é indicação de cardioversão elétrica imediata, "
                       "independentemente do tempo de anticoagulação.",
        "banca": "ENAMED",
        "ano": 2024,
    }
    pasta = openpyxl.Workbook()
    aba = pasta.active
    aba.title = "questoes"
    aba.append(list(exemplo))
    aba.append(list(exemplo.values()))
    buffer = io.BytesIO()
    pasta.save(buffer)
    return buffer.getvalue()
