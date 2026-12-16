"""
Camada de acesso ao banco de dados (Postgres) da plataforma de preparação
para residência médica.

Todas as tabelas e funções de CRUD/consulta usadas pelo app Streamlit
ficam centralizadas aqui, para manter a interface (app.py) enxuta.
"""

import csv
import hashlib
import html as html_lib
import io
import os
import random
import re
import json
import math
import datetime
import threading
import time
import sqlite3
import unicodedata
import zipfile
from contextlib import contextmanager
from zoneinfo import ZoneInfo

import psycopg2
import psycopg2.errors
import psycopg2.extensions
import psycopg2.pool
from psycopg2.extras import RealDictCursor
import zstandard

# Postgres retorna colunas NUMERIC/DECIMAL (ex: resultado de ROUND()) como
# Decimal por padrão no psycopg2 — o SQLite sempre devolvia float aqui.
# Isso quebra silenciosamente gráficos do Streamlit (Altair não reconhece
# Decimal como tipo numérico, e desenha eixo categórico em vez de
# quantitativo). Registrar esse conversor global faz NUMERIC/DECIMAL virar
# float sempre, restaurando o comportamento que o resto do código já espera.
_DEC2FLOAT = psycopg2.extensions.new_type(
    psycopg2.extensions.DECIMAL.values, "DEC2FLOAT",
    lambda value, curs: float(value) if value is not None else None,
)
psycopg2.extensions.register_type(_DEC2FLOAT)

# O relógio da plataforma é o de Brasília, para todo mundo (decisão de 25/09).
# O servidor e o banco rodam em UTC, e com eles o "dia" virava às 21h daqui: a
# ofensiva ficava laranja de noite e quem estudava às 22h caía no dia seguinte.
# As colunas guardam hora sem fuso, então isto devolve Brasília sem fuso. Toda
# hora gravada e todo "hoje" saem destas duas funções — nunca de
# `datetime.now()`/`date.today()` (UTC no servidor, Brasília nesta máquina) nem
# de `NOW()`/`CURRENT_DATE` no SQL (a conexão passa pelo pooler do Neon, então
# um `SET TIME ZONE` de sessão não se sustenta): o SQL recebe a hora como
# parâmetro. O que já estava gravado em UTC foi deslocado uma vez por
# `scripts/fuso_brasilia.py`.
FUSO_PLATAFORMA = ZoneInfo("America/Sao_Paulo")


def agora_br() -> datetime.datetime:
    return datetime.datetime.now(FUSO_PLATAFORMA).replace(tzinfo=None)


def hoje_br() -> datetime.date:
    return agora_br().date()


def emails_admin():
    """E-mails com poder administrativo, lidos da configuração.

    Ficavam escritos no código — `api/deps.py` e `admin/app.py` —, e o repositório é
    público: além do spam, isso dizia a qualquer pessoa qual conta atacar para
    conseguir acesso administrativo. Sem configuração ninguém é admin, que é o
    lado seguro do erro. Mesma ordem de leitura do `_database_url`: st.secrets
    quando rodando por `streamlit run`, senão a variável de ambiente.
    """
    bruto = ""
    try:
        import streamlit as st
        if "ADMIN_EMAILS" in st.secrets:
            bruto = st.secrets["ADMIN_EMAILS"]
    except Exception:
        pass
    bruto = bruto or os.environ.get("ADMIN_EMAILS", "")
    return {e.strip().lower() for e in bruto.split(",") if e.strip()}


def _database_url():
    """Lê a connection string do Postgres. Prioriza st.secrets (rodando
    via `streamlit run`); cai para a variável de ambiente DATABASE_URL
    quando não há contexto Streamlit (ex: scripts standalone). Nunca
    hardcoded no repo.

    Nos testes (`CONDUTA_TESTES`, que o `tests/conftest.py` liga) vale
    `DATABASE_URL_TESTES` quando existe: um branch do Neon, para os testes não
    escreverem no banco das alunas. Sem ela, os testes caem no banco de
    produção como sempre foi, e o conftest avisa."""
    if os.environ.get("CONDUTA_TESTES"):
        url = _url_testes()
        if url:
            return url
    try:
        import streamlit as st
        if "DATABASE_URL" in st.secrets:
            return st.secrets["DATABASE_URL"]
    except Exception:
        pass
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError(
            "DATABASE_URL não configurada. Defina em .streamlit/secrets.toml "
            "(rodando via `streamlit run`) ou na variável de ambiente "
            "DATABASE_URL (para scripts standalone)."
        )
    return url


def _url_testes():
    """A connection string do branch de testes, se configurada (secrets.toml
    ou ambiente), ou None."""
    try:
        import streamlit as st
        if "DATABASE_URL_TESTES" in st.secrets:
            return st.secrets["DATABASE_URL_TESTES"]
    except Exception:
        pass
    return os.environ.get("DATABASE_URL_TESTES") or None


class _PGCursor:
    """Envolve um cursor real do psycopg2 pra imitar a API do
    sqlite3.Cursor usada neste arquivo: .execute() encadeável (retorna
    self, permitindo `conn.execute(...).fetchall()`), .fetchall()/
    .fetchone(), .rowcount, e .lastrowid.

    Postgres não tem `lastrowid` nativo — é calculado rodando
    `SELECT LASTVAL()` (último valor de sequence gerado nesta sessão)
    logo após um INSERT simples (sem ON CONFLICT ... DO NOTHING, que
    ainda consome um valor de sequence mesmo quando a linha é
    descartada — nenhum dos usos reais de .lastrowid neste arquivo
    segue esse padrão)."""

    def __init__(self, raw_cursor, raw_conn):
        self._cursor = raw_cursor
        self._conn = raw_conn
        self._was_insert = False
        self._lastrowid_fetched = False
        self._lastrowid_cache = None

    def execute(self, query, params=()):
        query = query.replace("?", "%s")
        # params=None faz o psycopg2 executar a query como está, sem tentar
        # interpretar '%' como marcador de substituição — necessário pra
        # queries sem parâmetros que tenham um '%' literal no texto (ex:
        # scripts administrativos com LIKE 'algo%' embutido na query).
        self._cursor.execute(query, params or None)
        self._was_insert = query.strip().upper().startswith("INSERT")
        self._lastrowid_fetched = False
        return self

    def fetchall(self):
        return self._cursor.fetchall()

    def fetchone(self):
        return self._cursor.fetchone()

    @property
    def rowcount(self):
        return self._cursor.rowcount

    @property
    def lastrowid(self):
        if not self._was_insert:
            return None
        if not self._lastrowid_fetched:
            self._lastrowid_fetched = True
            with self._conn.cursor() as tmp:
                tmp.execute("SELECT LASTVAL()")
                self._lastrowid_cache = tmp.fetchone()[0]
        return self._lastrowid_cache


class _PGConnection:
    """Envolve uma conexão real do psycopg2 pra imitar a API do
    sqlite3.Connection usada neste arquivo: tanto `conn.execute(...)`
    direto quanto `c = conn.cursor(); c.execute(...)` funcionam, e as
    linhas retornadas são dict-like (`row["coluna"]`), igual
    sqlite3.Row."""

    def __init__(self, raw_conn):
        self._conn = raw_conn

    def execute(self, query, params=()):
        return self.cursor().execute(query, params)

    def cursor(self):
        return _PGCursor(self._conn.cursor(cursor_factory=RealDictCursor), self._conn)

    def commit(self):
        self._conn.commit()

    def close(self):
        self._conn.close()


# Pool de conexões: abrir uma conexão nova ao Postgres custa ~200-250ms
# (handshake TCP+TLS+autenticação, mais ainda se o Neon tiver "dormido"
# por inatividade), contra ~20ms pra reaproveitar uma conexão já aberta —
# medido contra o banco de produção. Como quase toda função deste arquivo
# abre sua própria conexão via `with get_conn()`, e uma única página pode
# chamar várias dessas funções, sem pool cada clique no menu abria de 2 a
# 10 conexões novas do zero — é isso que fazia a navegação parecer lenta.
# O pool é um único objeto por processo (módulo), compartilhado entre
# todas as sessões/usuários que essa instância do Streamlit atender.
_pool = None
_pool_lock = threading.Lock()


def _get_pool():
    global _pool
    if _pool is None:
        with _pool_lock:
            if _pool is None:
                _pool = psycopg2.pool.ThreadedConnectionPool(1, 10, _database_url())
    return _pool


# Conexão parada no pool por mais que isso é testada antes de ser reusada. O
# Neon fecha as conexões quando suspende o compute por inatividade, e o
# psycopg2 só descobre na próxima query: sem o teste, a primeira requisição
# depois de um tempo parado falhava com "connection already closed" (e o app
# do aluno mandava a pessoa para o login).
_OCIOSIDADE_MAX_SEG = 30
_ultimo_uso = {}  # id(conexão) -> time.monotonic() de quando voltou ao pool


def _obter_conexao_viva(pool):
    for _ in range(3):
        raw_conn = pool.getconn()
        if raw_conn.closed:
            pool.putconn(raw_conn, close=True)
            continue
        ultimo = _ultimo_uso.get(id(raw_conn))
        # Sem registro = conexão recém-aberta pelo pool, não precisa de teste.
        if ultimo is None or time.monotonic() - ultimo < _OCIOSIDADE_MAX_SEG:
            return raw_conn
        try:
            with raw_conn.cursor() as cur:
                cur.execute("SELECT 1")
            raw_conn.rollback()
            return raw_conn
        except psycopg2.Error:
            # Qualquer erro no SELECT 1 = conexão inutilizável. Não só
            # OperationalError: socket SSL cortado chega como DatabaseError
            # ("SSL SYSCALL error").
            _ultimo_uso.pop(id(raw_conn), None)
            pool.putconn(raw_conn, close=True)
    return pool.getconn()


@contextmanager
def get_conn():
    # Importante: código que precisa capturar uma exceção de SQL e
    # continuar (ex: criar_usuario, para tratar e-mail duplicado) tem
    # que deixar a exceção propagar para FORA deste `with` inteiro — se
    # for capturada por dentro do `with`, a função segue normalmente e o
    # conn.commit() abaixo roda em cima de uma transação já abortada
    # pelo Postgres (InFailedSqlTransaction).
    pool = _get_pool()
    raw_conn = _obter_conexao_viva(pool)
    conn = _PGConnection(raw_conn)
    try:
        yield conn
        conn.commit()
    except Exception:
        # limpa o estado de transação abortada antes de devolver a conexão
        # pro pool — senão o próximo a pegar essa conexão emperra em
        # InFailedSqlTransaction logo na primeira query. Se a conexão caiu no
        # meio, o rollback também falha: ignora, para não esconder o erro
        # original, e o pool descarta a conexão fechada.
        if not raw_conn.closed:
            try:
                raw_conn.rollback()
            except psycopg2.Error:
                pass
        raise
    finally:
        _ultimo_uso[id(raw_conn)] = time.monotonic()
        pool.putconn(raw_conn, close=bool(raw_conn.closed))


# ---------------------------------------------------------------------------
# Taxonomia: grande área > especialidade
# ---------------------------------------------------------------------------
# As cinco grandes áreas das provas (ENAMED/Revalida) e as especialidades de
# cada uma. É a fonte única dessa lista: init_db semeia a partir daqui e o
# importador de planilha resolve nomes livres contra ela em vez de criar áreas
# novas — era assim que pastas do MediaFire como "Aprenda Nefro" viravam
# "áreas" no filtro, quando a plataforma ainda tinha materiais.
TAXONOMIA = {
    "Clínica Médica": [
        "Cardiologia", "Dermatologia", "Emergências clínicas", "Endocrinologia",
        "Gastroenterologia", "Geriatria", "Hematologia", "Hepatologia", "Infectologia",
        "Nefrologia", "Neurologia", "Oncologia e cuidados paliativos", "Pneumologia",
        "Psiquiatria", "Reumatologia",
    ],
    "Cirurgia": [
        "Cirurgia geral", "Cirurgia pediátrica", "Cirurgia vascular", "Coloproctologia",
        "Oftalmologia", "Ortopedia", "Otorrinolaringologia", "Trauma", "Urologia",
    ],
    "Ginecologia e Obstetrícia": ["Ginecologia", "Mastologia", "Obstetrícia"],
    "Pediatria": ["Infectologia pediátrica", "Neonatologia", "Pediatria clínica", "Puericultura"],
    "Medicina Preventiva e Social": [
        "Atenção primária e saúde da família", "Epidemiologia", "Ética e medicina legal",
        "Políticas de saúde e SUS", "Saúde do trabalhador", "Vigilância em saúde",
    ],
}

_CM, _CIR, _GO, _PED, _MPS = TAXONOMIA

# Terceiro nível: temas de cada especialidade, para o aluno saber exatamente o
# que a questão cobra. Agrupados a partir dos conteúdos por área da matriz do
# Revalida (Portaria Inep nº 540/2020, art. 7º) — a Matriz Comum de 2025
# (Portaria Inep nº 478/2025) só define áreas, competências e cenários, de onde
# vieram "Rede de atenção psicossocial" e "Medicina baseada em evidências".
# Viram linhas de `subtopicos`, que é UNIQUE(area_id, nome): um nome não pode se
# repetir dentro da mesma grande área.
TEMAS = {
    # Clínica Médica
    "Cardiologia": [
        "Síndrome coronariana aguda e doença isquêmica", "Insuficiência cardíaca e miocardiopatias",
        "Hipertensão arterial e emergências hipertensivas", "Arritmias",
        "Febre reumática, valvopatias e endocardite", "Doenças do pericárdio",
        "Prevenção cardiovascular e dislipidemias", "Cardiopatias congênitas no adulto",
    ],
    "Dermatologia": [
        "Hanseníase", "Infecções e infestações de pele", "Dermatoses alérgicas e farmacodermias",
        "Câncer de pele e dermatoses ocupacionais",
    ],
    "Emergências clínicas": [
        "Parada cardiorrespiratória e reanimação", "Choque e sepse",
        "Insuficiência respiratória aguda e ventilação mecânica", "Edema agudo de pulmão",
        "Distúrbios hidroeletrolíticos e ácido-base", "Intoxicações exógenas", "Via aérea e acesso venoso central",
    ],
    "Endocrinologia": [
        "Diabetes mellitus", "Doenças da tireoide e paratireoides", "Doenças da hipófise e das adrenais",
        "Obesidade",
    ],
    "Gastroenterologia": [
        "Doença do refluxo e doenças do esôfago", "Dispepsia, gastrite e doença péptica",
        "Doenças inflamatórias intestinais e diarreias", "Hemorragia digestiva", "Pancreatites",
    ],
    "Geriatria": ["Envelhecimento e avaliação geriátrica", "Grandes síndromes geriátricas", "Demências"],
    "Hematologia": [
        "Anemias carenciais e hemolíticas", "Leucemias, linfomas e mieloma",
        "Hemostasia, coagulação e trombofilias", "Hemoterapia e transfusão",
    ],
    "Hepatologia": ["Hepatites", "Cirrose e hipertensão portal", "Tumores e outras doenças do fígado"],
    "Infectologia": [
        "HIV/aids e infecções oportunistas", "Tuberculose", "Arboviroses", "Meningites e meningoencefalites",
        "Doenças parasitárias endêmicas", "Leptospirose, tétano e raiva", "Influenza e COVID-19",
        "Antimicrobianos e infecção hospitalar", "Sífilis e outras IST", "Mononucleose, febre maculosa e outras infecções",
    ],
    "Nefrologia": [
        "Lesão renal aguda", "Doença renal crônica e diálise", "Glomerulopatias", "Infecção urinária e litíase",
    ],
    "Neurologia": [
        "Doença cerebrovascular", "Epilepsias e síncope", "Cefaleias",
        "Distúrbios do movimento e doenças desmielinizantes", "Neuropatias periféricas e doenças neuromusculares",
        "Coma, estados confusionais e morte encefálica",
    ],
    "Oncologia e cuidados paliativos": [
        "Prevenção e rastreamento do câncer", "Princípios do tratamento oncológico",
        "Cuidados paliativos e terminalidade", "Complicações e emergências oncológicas",
    ],
    "Pneumologia": [
        "Asma e DPOC", "Pneumonias", "Câncer de pulmão e nódulo pulmonar", "Derrame pleural",
        "Doenças intersticiais e ocupacionais", "Tromboembolismo pulmonar",
    ],
    "Psiquiatria": [
        "Depressão e transtorno bipolar", "Transtornos de ansiedade", "Esquizofrenia e outras psicoses",
        "Uso de álcool e outras drogas", "Emergências psiquiátricas e suicídio",
        "Transtornos alimentares, somatoformes e de personalidade", "Rede de atenção psicossocial",
        "Transtornos mentais na infância e adolescência",
    ],
    "Reumatologia": [
        "Artrite reumatoide e osteoartrite", "Lúpus e outras doenças do colágeno",
        "Espondiloartrites, gota e artrites infecciosas", "Osteoporose",
        "Síndromes dolorosas da coluna e de partes moles",
    ],
    # Cirurgia
    "Cirurgia geral": [
        "Abdome agudo", "Doenças das vias biliares", "Hérnias e parede abdominal",
        "Neoplasias do aparelho digestivo", "Pré e pós-operatório e complicações cirúrgicas",
        "Cirurgia ambulatorial e feridas", "Cirurgia de cabeça e pescoço", "Cirurgia torácica", "Cirurgia bariátrica",
    ],
    "Cirurgia pediátrica": [
        "Abdome agudo na criança", "Malformações congênitas cirúrgicas", "Hérnias e afecções inguinoescrotais",
    ],
    "Cirurgia vascular": [
        "Doença arterial obstrutiva e aneurismas", "Insuficiência venosa e úlceras de membros inferiores",
        "Trombose venosa profunda e tromboembolismo",
    ],
    "Coloproctologia": ["Doenças anorretais benignas", "Câncer colorretal", "Doença diverticular e ostomias"],
    "Oftalmologia": [
        "Olho vermelho e infecções oculares", "Retinopatias", "Glaucoma e catarata", "Ametropias e estrabismo",
        "Trauma ocular e queimaduras químicas",
    ],
    "Ortopedia": [
        "Fraturas e luxações", "Infecções osteoarticulares", "Ortopedia pediátrica", "Tumores ósseos",
        "Lesões por esforço repetitivo", "Doenças da coluna vertebral",
    ],
    "Otorrinolaringologia": [
        "Otites e infecções das vias aéreas superiores", "Perda auditiva", "Rinites, obstrução nasal e disfonias",
    ],
    "Trauma": [
        "Atendimento inicial ao politraumatizado", "Traumatismo cranioencefálico e raquimedular",
        "Trauma torácico", "Trauma abdominal", "Queimaduras", "Trauma na criança, na gestante e no idoso",
        "Trauma de pelve, extremidades e partes moles",
    ],
    "Urologia": [
        "Doenças da próstata", "Tumores de rim, bexiga, testículo e pênis", "Trauma e urgências urológicas",
        "Disfunção erétil, infertilidade e bexiga neurogênica",
    ],
    # Ginecologia e Obstetrícia
    "Ginecologia": [
        "Distúrbios menstruais e sangramento uterino anormal", "Amenorreia, anovulação e hiperandrogenismo",
        "Contracepção e planejamento familiar", "Infecções genitais e IST", "Rastreamento e câncer do colo do útero",
        "Endometriose, dor pélvica e massas anexiais", "Cânceres de endométrio, ovário e vulva", "Climatério",
        "Infertilidade", "Violência sexual e contra a mulher", "Prolapso genital e incontinência urinária",
    ],
    "Mastologia": [
        "Doenças benignas da mama", "Rastreamento do câncer de mama", "Diagnóstico e tratamento do câncer de mama",
    ],
    "Obstetrícia": [
        "Pré-natal e risco gestacional", "Abortamento e gravidez ectópica",
        "Placenta prévia e descolamento prematuro", "Síndromes hipertensivas da gestação",
        "Diabetes e outras doenças clínicas na gestação", "Infecções na gestação",
        "Assistência ao parto e partograma", "Prematuridade e rotura prematura de membranas",
        "Vitalidade fetal e isoimunização", "Puerpério, hemorragia pós-parto e lactação",
    ],
    # Pediatria
    "Infectologia pediátrica": [
        "Doenças exantemáticas", "Meningites e infecções graves na criança", "Tuberculose e parasitoses na infância",
        "Infecções respiratórias agudas na criança", "Infecções gastrointestinais e urinárias na criança",
    ],
    "Neonatologia": [
        "Reanimação e cuidados ao recém-nascido", "Prematuridade e baixo peso", "Icterícia neonatal",
        "Distúrbios respiratórios do recém-nascido", "Infecções congênitas e neonatais",
        "Triagem neonatal e erros inatos do metabolismo", "Malformações e síndromes genéticas no recém-nascido",
    ],
    "Pediatria clínica": [
        "Doenças respiratórias e asma", "Diarreia e desidratação", "Distúrbios nutricionais",
        "Anemias e doenças hematológicas na infância", "Doenças renais e do trato urinário",
        "Cardiopatias congênitas e febre reumática", "Convulsões e distúrbios neurológicos",
        "Neoplasias na infância", "Saúde do adolescente", "Intoxicações e urgências pediátricas",
        "Diabetes e distúrbios endócrinos na infância", "Vasculites e doenças reumáticas na infância",
        "Desenvolvimento, comportamento e aprendizagem", "Síndromes genéticas e malformações",
        "Constipação, refluxo e outras doenças digestivas",
    ],
    "Puericultura": [
        "Crescimento e desenvolvimento", "Aleitamento materno e alimentação", "Imunização",
        "Prevenção de acidentes e maus-tratos",
    ],
    # Medicina Preventiva e Social
    "Atenção primária e saúde da família": [
        "Princípios da APS e Estratégia Saúde da Família", "Territorialização e diagnóstico da comunidade",
        "Visita domiciliar e abordagem familiar", "Condições crônicas na atenção primária",
        "Promoção da saúde e níveis de prevenção",
    ],
    "Epidemiologia": [
        "Indicadores de saúde e medidas de frequência", "Desenhos de estudo e medidas de associação",
        "Testes diagnósticos", "Transição demográfica e epidemiológica", "Sistemas de informação em saúde",
        "Medicina baseada em evidências", "História natural e determinantes do processo saúde-doença",
    ],
    "Ética e medicina legal": [
        "Código de ética médica e sigilo", "Documentos médicos e declaração de óbito",
        "Bioética, terminalidade e transplantes", "Tanatologia e traumatologia forense",
        "Direitos do paciente e comunicação de más notícias",
    ],
    "Políticas de saúde e SUS": [
        "Princípios e diretrizes do SUS", "Legislação e pactos do SUS", "Gestão, financiamento e controle social",
        "Redes de atenção, referência e contrarreferência", "Saúde suplementar e políticas específicas",
    ],
    "Saúde do trabalhador": [
        "Doenças relacionadas ao trabalho", "Acidente de trabalho e direitos do trabalhador",
        "Vigilância em saúde do trabalhador",
    ],
    "Vigilância em saúde": [
        "Vigilância epidemiológica e notificação compulsória", "Surtos, epidemias e investigação",
        "Vigilância sanitária e farmacovigilância", "Vigilância ambiental", "Imunização e profilaxia pós-exposição",
    ],
}

# Tipo de pergunta: o que a questão pede, pelo que as alternativas são — um
# diagnóstico (Diagnóstico); um exame, achado ou resultado (Exames); uma ação,
# como tratar, prescrever, encaminhar, orientar ou prevenir (Conduta); uma
# afirmação, mecanismo, número ou lei (Conceitos). Pedindo mais de uma coisa ("o
# diagnóstico e a conduta"), vale a etapa mais adiante: Conduta > Exames >
# Diagnóstico. Segundo eixo do desempenho, ao lado do tema.
TIPOS_PERGUNTA = ("Diagnóstico", "Exames", "Conduta", "Conceitos")

# Casos que uma conta pode receber do /praticar/sessao por dia. 500 é muito
# mais do que um dia de estudo real (a meta padrão de revisão é 30) e menos
# do que metade do banco, então atrapalha quem raspa e não quem estuda.
TETO_DIARIO_PRATICA = 500

# Casos que um visitante sem conta recebe por dia (`/publico/caso`, pedido do
# usuário em 2026-12-07: quem chega pela página pública responde antes de criar
# conta, como nos concorrentes, que dão de 15 a 30). O teto é por IP; o teto
# global soma todos os visitantes do dia, porque quem raspa troca de IP e o
# conteúdo entregue sem conta é o mesmo que o /praticar/sessao protege.
TETO_DIARIO_VISITANTE = 10
TETO_GLOBAL_VISITANTES = 2000
CHAVE_GLOBAL_VISITANTES = "__todos__"

# Padrões procurados no nome normalizado (minúsculo, sem acento), do mais
# específico para o mais geral: "cirurgia vascular" precisa vencer "cirurg",
# e "ginecologia e obstetricia" precisa vencer "gineco". Especialidade None =
# o nome só identifica a grande área.
_PADROES_TAXONOMIA = [
    (r"\bginecologia e obstetricia\b", _GO, None),
    (r"\bmedicina preventiva\b|\bsaude coletiva\b", _MPS, None),
    (r"\bclinica medica\b", _CM, None),
    (r"\bcirurgia pediatrica\b", _CIR, "Cirurgia pediátrica"),
    (r"\bcirurgia vascular\b", _CIR, "Cirurgia vascular"),
    (r"\bcirurgia geral\b", _CIR, "Cirurgia geral"),
    (r"\binfectologia pediatrica\b", _PED, "Infectologia pediátrica"),
    (r"\bneonat", _PED, "Neonatologia"),
    (r"\bpuericult", _PED, "Puericultura"),
    (r"\bcardio", _CM, "Cardiologia"),
    (r"\bdermato", _CM, "Dermatologia"),
    (r"\bemergencias? clinicas?\b", _CM, "Emergências clínicas"),
    (r"\bendocrino", _CM, "Endocrinologia"),
    (r"\bgastro", _CM, "Gastroenterologia"),
    (r"\bgeriatr", _CM, "Geriatria"),
    (r"\bhemato", _CM, "Hematologia"),
    (r"\bhepato", _CM, "Hepatologia"),
    (r"\binfecto", _CM, "Infectologia"),
    (r"\bnefro", _CM, "Nefrologia"),
    (r"\bneuro(?!cirurg)", _CM, "Neurologia"),
    (r"\boncolog|\bcuidados paliativos\b", _CM, "Oncologia e cuidados paliativos"),
    (r"\bpneumo", _CM, "Pneumologia"),
    (r"\bpsiquiatr", _CM, "Psiquiatria"),
    (r"\breumato", _CM, "Reumatologia"),
    (r"\bcoloproct|\bproctolog", _CIR, "Coloproctologia"),
    (r"\boftalmo", _CIR, "Oftalmologia"),
    (r"\bortoped", _CIR, "Ortopedia"),
    (r"\botorrino", _CIR, "Otorrinolaringologia"),
    (r"\btrauma", _CIR, "Trauma"),
    (r"\burolog", _CIR, "Urologia"),
    (r"\bcirurg", _CIR, None),
    (r"\bmastolog", _GO, "Mastologia"),
    (r"\bobstetr", _GO, "Obstetrícia"),
    (r"\bgineco", _GO, "Ginecologia"),
    (r"\bpediatr", _PED, None),
    (r"\bepidemio", _MPS, "Epidemiologia"),
    (r"\bvigilancia", _MPS, "Vigilância em saúde"),
    (r"\bsaude do trabalhador\b|\bmedicina do trabalho\b", _MPS, "Saúde do trabalhador"),
    (r"\betica\b|\bmedicina legal\b", _MPS, "Ética e medicina legal"),
    (r"\batencao primaria\b|\bsaude da familia\b", _MPS, "Atenção primária e saúde da família"),
    (r"\bpoliticas? de saude\b|\bsus\b", _MPS, "Políticas de saúde e SUS"),
    (r"\bpreventiva\b", _MPS, None),
]


def normalizar_nome(texto):
    """Minúsculo, sem acento, só letras/dígitos separados por um espaço —
    'MEDCURSO - Obstetrícia_2' -> 'medcurso obstetricia 2'."""
    texto = unicodedata.normalize("NFKD", str(texto or "")).lower()
    texto = "".join(ch for ch in texto if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]+", " ", texto).strip()


def classificar_nome_area(nome):
    """Traduz um nome livre (coluna de planilha, por exemplo) para
    (grande área, especialidade ou None). Devolve None quando o nome não
    corresponde a nada da TAXONOMIA — quem chama decide se isso é erro."""
    texto = normalizar_nome(nome)
    if not texto:
        return None
    for area_nome, especialidades in TAXONOMIA.items():
        if texto == normalizar_nome(area_nome):
            return area_nome, None
        for esp in especialidades:
            if texto == normalizar_nome(esp):
                return area_nome, esp
    for padrao, area_nome, esp in _PADROES_TAXONOMIA:
        if re.search(padrao, texto):
            return area_nome, esp
    return None


def _ids_taxonomia(c, area_nome, especialidade_nome):
    area_id = c.execute("SELECT id FROM areas WHERE nome = ?", (area_nome,)).fetchone()["id"]
    especialidade_id = None
    if especialidade_nome:
        especialidade_id = c.execute(
            "SELECT id FROM especialidades WHERE area_id = ? AND nome = ?", (area_id, especialidade_nome)
        ).fetchone()["id"]
    return area_id, especialidade_id


def classificar_area_especialidade(nome, especialidade=None):
    """(grande área, especialidade ou None) para um nome livre de área e,
    opcional, de especialidade. `nome` pode já ser uma especialidade
    ("Cardiologia" -> Clínica Médica/Cardiologia). Uma especialidade que não
    pertence à área de `nome` é ignorada. None se `nome` não for reconhecido."""
    classe = classificar_nome_area(nome)
    if classe is None:
        return None
    area_nome, esp_nome = classe
    if especialidade:
        classe_esp = classificar_nome_area(especialidade)
        if classe_esp and classe_esp[0] == area_nome and classe_esp[1]:
            esp_nome = classe_esp[1]
    return area_nome, esp_nome


def resolver_area_especialidade(nome, especialidade=None):
    """Mesmo que classificar_area_especialidade, mas devolve os ids
    (area_id, especialidade_id)."""
    classe = classificar_area_especialidade(nome, especialidade)
    if classe is None:
        return None
    with get_conn() as conn:
        return _ids_taxonomia(conn.cursor(), *classe)


_ja_inicializado = False


def init_db(forcar=False):
    """Cria as tabelas caso ainda não existam e semeia a TAXONOMIA.

    **Roda uma vez por processo.** Cada `TestClient(app)` dispara o lifespan e
    chamava isto de novo, e o DDL (`CREATE TABLE`, `ALTER`, `CREATE INDEX`)
    pede `AccessExclusiveLock`: com a suíte inteira criando e apagando contas
    ao mesmo tempo, uma conexão do pool travava contra a outra e o teardown
    morria em `deadlock detected` — num teste diferente a cada rodada. Um
    banco só precisa ser criado uma vez; repetir era desperdício que virou
    corrida.
    """
    global _ja_inicializado
    if _ja_inicializado and not forcar:
        return
    with get_conn() as conn:
        c = conn.cursor()

        c.execute("""
        CREATE TABLE IF NOT EXISTS areas (
            id SERIAL PRIMARY KEY,
            nome TEXT NOT NULL UNIQUE
        )
        """)

        c.execute("""
        CREATE TABLE IF NOT EXISTS subtopicos (
            id SERIAL PRIMARY KEY,
            area_id INTEGER NOT NULL,
            nome TEXT NOT NULL,
            FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE CASCADE,
            UNIQUE(area_id, nome)
        )
        """)

        c.execute("""
        CREATE TABLE IF NOT EXISTS questoes (
            id SERIAL PRIMARY KEY,
            area_id INTEGER NOT NULL,
            subtopico_id INTEGER,
            enunciado TEXT NOT NULL,
            alternativas TEXT NOT NULL,   -- JSON: {"A": "...", "B": "...", ...}
            resposta_correta TEXT NOT NULL,  -- ex: "A"
            explicacao TEXT,
            banca TEXT,                  -- ex: ENAMED, USP-SP, UNIFESP, SCMSP...
            ano INTEGER,
            criada_em TEXT NOT NULL,
            FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE CASCADE,
            FOREIGN KEY (subtopico_id) REFERENCES subtopicos(id) ON DELETE SET NULL
        )
        """)

        # Usuários da plataforma (autenticação por e-mail/senha). Precisa
        # existir antes de respostas/revisao/simulados, que referenciam
        # usuarios(id) — o Postgres valida FK na hora do DDL.
        c.execute("""
        CREATE TABLE IF NOT EXISTS usuarios (
            id SERIAL PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            senha_hash TEXT NOT NULL,
            criado_em TEXT NOT NULL
        )
        """)

        c.execute("""
        CREATE TABLE IF NOT EXISTS respostas (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL,
            questao_id INTEGER NOT NULL,
            resposta_dada TEXT NOT NULL,
            correta INTEGER NOT NULL,   -- 0 ou 1
            respondida_em TEXT NOT NULL,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
            FOREIGN KEY (questao_id) REFERENCES questoes(id) ON DELETE CASCADE
        )
        """)

        # Repetição espaçada (SM-2 simplificado) — estado é por usuário
        # por questão, por isso a chave primária composta.
        c.execute("""
        CREATE TABLE IF NOT EXISTS revisao (
            usuario_id INTEGER NOT NULL,
            questao_id INTEGER NOT NULL,
            facilidade REAL NOT NULL DEFAULT 2.5,
            intervalo_dias INTEGER NOT NULL DEFAULT 1,
            repeticoes INTEGER NOT NULL DEFAULT 0,
            proxima_revisao TIMESTAMP NOT NULL,
            PRIMARY KEY (usuario_id, questao_id),
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
            FOREIGN KEY (questao_id) REFERENCES questoes(id) ON DELETE CASCADE
        )
        """)

        # Histórico do SM-2: uma linha por avaliação (Praticar, Simulado ou
        # Revisão), só de acréscimo. `revisao` guarda apenas o estado atual e
        # cada avaliação sobrescreve a anterior — sem este log não há como
        # acompanhar a retenção do aluno ao longo do tempo. Gravado por
        # `repeticao_espacada.registrar_revisao`, na mesma transação.
        c.execute("""
        CREATE TABLE IF NOT EXISTS revisao_eventos (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL,
            questao_id INTEGER NOT NULL,
            origem TEXT,                  -- pratica / simulado / revisao (NULL: telas antigas do Streamlit)
            qualidade INTEGER NOT NULL,   -- nota 0–5 aplicada no SM-2
            correta INTEGER,              -- 0/1 quando houve resposta; NULL em autoavaliação
            alternativa TEXT,
            tempo_ms INTEGER,
            facilidade_antes REAL,        -- *_antes NULL na primeira avaliação da questão
            intervalo_antes INTEGER,
            repeticoes_antes INTEGER,
            atraso_dias REAL,             -- quanto já tinha vencido; negativo = revisada antes do prazo
            facilidade_depois REAL NOT NULL,
            intervalo_depois INTEGER NOT NULL,
            repeticoes_depois INTEGER NOT NULL,
            proxima_revisao TIMESTAMP NOT NULL,
            registrado_em TIMESTAMP NOT NULL,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
            FOREIGN KEY (questao_id) REFERENCES questoes(id) ON DELETE CASCADE
        )
        """)

        # Erros de conteúdo relatados pelos alunos. As explicações são escritas
        # do zero e a revisão de 2026-09-16 mostrou que varrer o banco inteiro
        # lendo questão por questão é caro e fraco; o relato do aluno diz onde
        # olhar. `parte` é o que ele aponta (enunciado, alternativas, gabarito,
        # Redefinição de senha: o token nunca é guardado em claro, só o seu
        # SHA-256. Quem tiver acesso de leitura ao banco não consegue usar um
        # token pendente, e o e-mail enviado é o único lugar onde ele existe.
        c.execute("""
        CREATE TABLE IF NOT EXISTS senha_tokens (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL,
            token_hash TEXT NOT NULL UNIQUE,
            criado_em TIMESTAMP NOT NULL,
            expira_em TIMESTAMP NOT NULL,
            usado_em TIMESTAMP,            -- NULL enquanto não foi usado
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_senha_tokens_usuario ON senha_tokens(usuario_id)")

        # Tabela separada da `senha_tokens`, e não uma coluna `tipo` nela: com
        # uma coluna só, esquecer o filtro em UMA consulta faria um token de
        # confirmação valer como token de redefinição de senha. Duas tabelas
        # tornam essa confusão impossível em vez de improvável, ao preço de
        # três funções parecidas. Mesmas regras da outra: guarda só o SHA-256,
        # uso único, e a confirmação queima todos os pendentes da conta.
        c.execute("""
        CREATE TABLE IF NOT EXISTS confirmacao_tokens (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL,
            token_hash TEXT NOT NULL UNIQUE,
            criado_em TIMESTAMP NOT NULL,
            expira_em TIMESTAMP NOT NULL,
            usado_em TIMESTAMP,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_confirmacao_tokens_usuario ON confirmacao_tokens(usuario_id)")

        # Teto diário de casos entregues pelo /praticar/sessao (HISTORICO.md,
        # item 2 do plano de endurecimento). Conta no banco, não em memória:
        # em memória o contador zera a cada `systemctl restart` da API, que é
        # exatamente o que alguém faria para continuar baixando o banco.
        c.execute("""
        CREATE TABLE IF NOT EXISTS cota_pratica (
            usuario_id INTEGER NOT NULL,
            dia DATE NOT NULL,
            entregues INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (usuario_id, dia),
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
        )
        """)

        # Quais casos o /praticar/sessao já entregou a cada conta. O POST
        # /respostas e a avaliação da Revisão devolvem se a alternativa está
        # certa; sem saber o que foi entregue, qualquer conta mandava respostas
        # para ids que nunca recebeu e lia o gabarito do banco inteiro, sem
        # passar pela cota (caso_entregue_ou_cobrar).
        c.execute("""
        CREATE TABLE IF NOT EXISTS casos_entregues (
            usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            questao_id INTEGER NOT NULL REFERENCES questoes(id) ON DELETE CASCADE,
            entregue_em TIMESTAMP NOT NULL,
            PRIMARY KEY (usuario_id, questao_id)
        )
        """)

        # Cota diária do visitante sem conta (consumir_cota_visitante). A chave é
        # um hash do dia com o IP, nunca o IP: não guarda quem visitou, só conta.
        # A linha `__todos__` é o teto global do dia.
        c.execute("""
        CREATE TABLE IF NOT EXISTS cota_visitante (
            chave TEXT NOT NULL,
            dia DATE NOT NULL,
            entregues INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (chave, dia)
        )
        """)

        # Quem reenvia depois de perder a resposta do servidor não pode gravar duas vezes
        # (registrar_envio). O envio é um uuid do cliente; o `usuario_id` na chave impede
        # uma conta de queimar o envio de outra.
        c.execute("""
        CREATE TABLE IF NOT EXISTS envios_processados (
            usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            envio TEXT NOT NULL,
            criado_em TIMESTAMP NOT NULL,
            PRIMARY KEY (usuario_id, envio)
        )
        """)

        # explicação, imagem, outro) e é o que torna a correção dirigida.
        c.execute("""
        CREATE TABLE IF NOT EXISTS relatos_questao (
            id SERIAL PRIMARY KEY,
            questao_id INTEGER NOT NULL,
            usuario_id INTEGER NOT NULL,
            parte TEXT NOT NULL,
            comentario TEXT,
            criado_em TIMESTAMP NOT NULL,
            resolvido_em TIMESTAMP,       -- NULL enquanto pendente
            FOREIGN KEY (questao_id) REFERENCES questoes(id) ON DELETE CASCADE,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
        )
        """)

        # Erros do app das alunas (React), mandados pelo próprio navegador:
        # antes não iam para lugar nenhum, e num celular não há console à mão.
        # Aparecem na tela "Uso da plataforma" do admin; ficam 30 dias.
        c.execute("""
        CREATE TABLE IF NOT EXISTS erros_front (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER,
            mensagem TEXT NOT NULL,
            pilha TEXT,
            url TEXT,
            agente TEXT,
            criado_em TIMESTAMP NOT NULL,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_erros_front_criado ON erros_front (criado_em)")

        # Questões marcadas manualmente pelo aluno durante uma sessão de
        # prática ("Marcar para revisão") — sinal independente do SM-2
        # (que já agenda revisão automática pra erros): aqui é o aluno
        # dizendo "quero rever isso", mesmo tendo acertado.
        c.execute("""
        CREATE TABLE IF NOT EXISTS questoes_marcadas (
            usuario_id INTEGER NOT NULL,
            questao_id INTEGER NOT NULL,
            criada_em TEXT NOT NULL,
            PRIMARY KEY (usuario_id, questao_id),
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
            FOREIGN KEY (questao_id) REFERENCES questoes(id) ON DELETE CASCADE
        )
        """)

        # Migração leve: imagem da questão (raio-X, ECG, gráfico, foto clínica
        # etc.) guardada como bytes direto no Postgres — não em disco, porque
        # o Streamlit Community Cloud apaga o filesystem local a cada deploy.
        c.execute("""
            SELECT column_name FROM information_schema.columns
            WHERE table_name = 'questoes'
        """)
        colunas_questoes = {row["column_name"] for row in c.fetchall()}
        if "imagem" not in colunas_questoes:
            c.execute("ALTER TABLE questoes ADD COLUMN imagem BYTEA")
        if "imagem_mime" not in colunas_questoes:
            c.execute("ALTER TABLE questoes ADD COLUMN imagem_mime TEXT")

        # Migração leve: edição oficial ("2025/1") e número da questão no
        # caderno, para o simulado por edição reproduzir a prova na ordem
        # original. Continuam NULL em questões sem caderno oficial identificado.
        if "edicao" not in colunas_questoes:
            c.execute("ALTER TABLE questoes ADD COLUMN edicao TEXT")
        if "numero_prova" not in colunas_questoes:
            c.execute("ALTER TABLE questoes ADD COLUMN numero_prova INTEGER")

        # Uma questão pode estar em mais de um caderno oficial: o Revalida
        # 2025/2 e o ENAMED 2025 aplicaram as mesmas questões 1–50. Esta
        # tabela é a fonte do simulado por edição; `questoes.edicao` e
        # `questoes.numero_prova` guardam só o caderno principal, porque o
        # servidor com código anterior ainda lê essas colunas.
        c.execute("SELECT to_regclass('questoes_provas') AS tabela")
        vinculos_novos = c.fetchone()["tabela"] is None
        c.execute("""
        CREATE TABLE IF NOT EXISTS questoes_provas (
            questao_id INTEGER NOT NULL,
            banca TEXT NOT NULL,
            edicao TEXT NOT NULL,
            numero_prova INTEGER NOT NULL,
            PRIMARY KEY (banca, edicao, numero_prova),
            UNIQUE (questao_id, banca, edicao),
            FOREIGN KEY (questao_id) REFERENCES questoes(id) ON DELETE CASCADE
        )
        """)
        if vinculos_novos:
            c.execute("""
                INSERT INTO questoes_provas (questao_id, banca, edicao, numero_prova)
                SELECT id, banca, edicao, numero_prova FROM questoes
                WHERE banca IS NOT NULL AND edicao IS NOT NULL AND numero_prova IS NOT NULL
            """)

        # Migração leve: preferência de tema (claro/escuro) e data da prova
        # alvo, usadas pelo redesign visual (alternador de tema no topo,
        # contagem regressiva na barra superior).
        c.execute("""
            SELECT column_name FROM information_schema.columns
            WHERE table_name = 'usuarios'
        """)
        colunas_usuarios = {row["column_name"] for row in c.fetchall()}
        if "tema" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN tema TEXT NOT NULL DEFAULT 'light'")
        if "data_prova_alvo" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN data_prova_alvo TEXT")
        # Meta diária da Revisão (repeticao_espacada.plano_revisao): quantos
        # casos a tela de Revisão oferece por dia; o resto espera, por prioridade.
        if "meta_revisao_diaria" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN meta_revisao_diaria INTEGER NOT NULL DEFAULT 20")
        # Revogação de sessão (HISTORICO.md, item 4): o JWT é stateless e vale
        # 12 h, então apagar o cookie no logout não derrubava um token já
        # roubado. Esta versão vai dentro do token e é comparada a cada
        # requisição; incrementá-la mata todas as sessões abertas da conta.
        if "token_version" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0")
        # Confirmação de e-mail: o cadastro continua aberto a qualquer pessoa
        # (decisão de 2026-09-23), e o que faz uma conta custar alguma coisa é
        # ter de receber um e-mail. NULL = não confirmada. As contas que já
        # existiam entram confirmadas — elas são anteriores à regra, e trancar
        # a aluna fora do estudo para provar um ponto seria absurdo.
        if "email_confirmado_em" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN email_confirmado_em TIMESTAMP")
            c.execute("UPDATE usuarios SET email_confirmado_em = ?", (agora_br(),))
        # Novidades da plataforma: guarda o id da última entrada que a conta já
        # viu (`frontend/src/lib/novidades.ts`). No banco e não no
        # `localStorage` porque ela estuda no celular e no computador, e o
        # aviso apareceria duas vezes. NULL = nunca viu nenhuma, e aí a tela
        # mostra a mais recente — inclusive para quem acabou de se cadastrar,
        # que é o comportamento normal de "o que há de novo".
        # Entrar com o Google (desde 2026-12-07): o `sub` é o id da conta Google,
        # que não muda quando a pessoa troca o e-mail lá. NULL = nunca entrou
        # pelo Google. UNIQUE: uma conta Google abre uma conta Conduta só.
        if "google_sub" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN google_sub TEXT")
            c.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_google_sub ON usuarios (google_sub)")
        if "novidades_vistas" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN novidades_vistas TEXT")
        # Identidade da conta: nome e cor do avatar. Antes disto a plataforma
        # não sabia o nome de ninguém — o avatar era a primeira letra do
        # e-mail e o menu mostrava o endereço inteiro.
        if "nome" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN nome TEXT")
        if "cor_perfil" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN cor_perfil TEXT")
        # Versão da foto: fica em `usuarios` (é uma string curta) para o `/me`
        # saber se existe foto sem encostar no blob. NULL = sem foto.
        if "foto_versao" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN foto_versao TEXT")
        # Lembrete de revisão por e-mail: **desligado por padrão** — a aluna
        # liga no Perfil se quiser (decisão do usuário, 26/09). O dia do último
        # envio segura um e-mail por dia mesmo se a rotina rodar duas vezes.
        if "lembrete_revisao" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN lembrete_revisao BOOLEAN NOT NULL DEFAULT FALSE")
        if "lembrete_enviado_em" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN lembrete_enviado_em DATE")
        # Progressão (progressao.py): o saldo fica aqui porque o `/me` já lê esta
        # linha a cada requisição. Quem manda é o razão `progresso_eventos`.
        if "xp_total" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN xp_total INTEGER NOT NULL DEFAULT 0")
        if "moedas" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN moedas INTEGER NOT NULL DEFAULT 0 CHECK (moedas >= 0)")
        # O que ela está usando: {"moldura": id, "titulo": id}. O que é dela não tem
        # tabela: comprar é uma linha `compra:{item}` no razão.
        if "equipados" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN equipados JSONB NOT NULL DEFAULT '{}'")
        # A primeira proteção de ofensiva é de graça: é o default da coluna.
        if "protecoes_ofensiva" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN protecoes_ofensiva INTEGER NOT NULL DEFAULT 1")
        if "xp_dobro_ate" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN xp_dobro_ate TIMESTAMP")
        # Conduta+ (conduta/plano.py): até quando a conta é assinante e de onde
        # veio o acesso. NULL = conta grátis. `teste_plano_em` marca o teste de
        # 7 dias já dado, para ninguém ganhar dois.
        if "plano_ate" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN plano_ate TIMESTAMP")
        if "plano_origem" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN plano_origem TEXT")
        if "teste_plano_em" not in colunas_usuarios:
            c.execute("ALTER TABLE usuarios ADD COLUMN teste_plano_em TIMESTAMP")

        # Cada mudança no Conduta+ de uma conta, só de acréscimo: o teste, uma
        # cortesia do admin, um pagamento (quando houver provedor) ou a remoção.
        c.execute("""
        CREATE TABLE IF NOT EXISTS plano_eventos (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            origem TEXT NOT NULL,
            ate TIMESTAMP,
            por TEXT,
            criado_em TIMESTAMP NOT NULL
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_plano_eventos_usuario ON plano_eventos (usuario_id)")

        # Os dias em que uma proteção segurou a ofensiva (progressao.usar_protecoes).
        c.execute("""
        CREATE TABLE IF NOT EXISTS ofensiva_protecoes (
            usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            dia DATE NOT NULL,
            PRIMARY KEY (usuario_id, dia)
        )
        """)

        # O razão da progressão: uma linha por ganho. A `chave` única por conta é o
        # que torna reenvio inofensivo e o que limita a mesma questão a pagar uma
        # vez por dia. Sem FK para a questão, de propósito: questão anulada sai do
        # banco, e o XP de quem a respondeu fica.
        c.execute("""
        CREATE TABLE IF NOT EXISTS progresso_eventos (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            chave TEXT NOT NULL,
            tipo TEXT NOT NULL,
            xp INTEGER NOT NULL DEFAULT 0,
            moedas INTEGER NOT NULL DEFAULT 0,
            area_id INTEGER REFERENCES areas(id) ON DELETE SET NULL,
            dia DATE NOT NULL,
            criado_em TIMESTAMP NOT NULL,
            UNIQUE (usuario_id, chave)
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_progresso_eventos_usuario_dia ON progresso_eventos(usuario_id, dia)")

        # Envios que são um por dia no total (o relatório para o admin): a linha
        # (tipo, dia) é a trava contra mandar de novo se o timer rodar duas vezes.
        c.execute("""
        CREATE TABLE IF NOT EXISTS envios_diarios (
            tipo TEXT NOT NULL,
            dia DATE NOT NULL,
            PRIMARY KEY (tipo, dia)
        )
        """)

        # A foto em tabela separada, e não numa coluna de `usuarios`: o
        # `obter_usuario` faz `SELECT *` e roda em **toda** requisição
        # autenticada — um BYTEA ali seria a foto descendo do Postgres a cada
        # chamada de API, para nada.
        # Flashcards da própria aluna: pasta > baralho > cartão. É conteúdo
        # dela, não do banco de questões — por isso tabelas próprias e tudo
        # preso ao `usuario_id`.
        #
        # `usuario_id` repetido em baralho e cartão é desnormalização
        # deliberada: sem ele, conferir dono exigiria um JOIN em toda consulta,
        # e é justamente essa conferência que impede alguém pedir o baralho de
        # outra pessoa pelo id. Com a coluna, o dono entra no WHERE sempre.
        c.execute("""
        CREATE TABLE IF NOT EXISTS pastas_cartoes (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL,
            nome TEXT NOT NULL,
            cor TEXT NOT NULL,
            criada_em TIMESTAMP NOT NULL,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_pastas_cartoes_usuario ON pastas_cartoes(usuario_id)")

        # Migração leve: o verde e o dourado saíram da paleta em 2026-09-23
        # (eram os dois tons que a escala de triagem já usa). A pasta que
        # estava neles vai para o vizinho mais próximo que sobrou, em vez de
        # cair no padrão e perder a escolha de quem criou.
        c.execute("UPDATE pastas_cartoes SET cor = 'ciano' WHERE cor = 'musgo'")
        c.execute("UPDATE pastas_cartoes SET cor = 'lavanda' WHERE cor = 'areia'")

        c.execute("""
        CREATE TABLE IF NOT EXISTS baralhos (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL,
            pasta_id INTEGER NOT NULL,
            nome TEXT NOT NULL,
            criado_em TIMESTAMP NOT NULL,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
            FOREIGN KEY (pasta_id) REFERENCES pastas_cartoes(id) ON DELETE CASCADE
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_baralhos_pasta ON baralhos(pasta_id)")

        c.execute("""
        CREATE TABLE IF NOT EXISTS cartoes (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL,
            baralho_id INTEGER NOT NULL,
            frente TEXT NOT NULL,
            verso TEXT NOT NULL,
            criado_em TIMESTAMP NOT NULL,
            -- De qual caso o cartão nasceu, quando nasceu de um. Guardado
            -- desde já porque procedência não se recupera depois: ninguém vai
            -- lembrar de onde veio um cartão escrito há seis meses. Ainda sem
            -- leitor na tela.
            questao_id INTEGER,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
            FOREIGN KEY (baralho_id) REFERENCES baralhos(id) ON DELETE CASCADE,
            FOREIGN KEY (questao_id) REFERENCES questoes(id) ON DELETE SET NULL
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_cartoes_baralho ON cartoes(baralho_id)")
        c.execute("SELECT column_name FROM information_schema.columns WHERE table_name = 'cartoes'")
        if "questao_id" not in {row["column_name"] for row in c.fetchall()}:
            c.execute("ALTER TABLE cartoes ADD COLUMN questao_id INTEGER REFERENCES questoes(id) ON DELETE SET NULL")

        # Agendamento do cartão: as mesmas colunas de `revisao`, porque é o
        # mesmo SM-2 — o cálculo continua num lugar só
        # (`repeticao_espacada.calcular_proximo_estado`). Tabela separada, e
        # não uma coluna a mais em `revisao`, porque aquela tem chave
        # estrangeira para `questoes` e cartão não é questão.
        c.execute("""
        CREATE TABLE IF NOT EXISTS revisao_cartao (
            usuario_id INTEGER NOT NULL,
            cartao_id INTEGER NOT NULL,
            facilidade REAL NOT NULL DEFAULT 2.5,
            intervalo_dias INTEGER NOT NULL DEFAULT 1,
            repeticoes INTEGER NOT NULL DEFAULT 0,
            proxima_revisao TIMESTAMP NOT NULL,
            PRIMARY KEY (usuario_id, cartao_id),
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
            FOREIGN KEY (cartao_id) REFERENCES cartoes(id) ON DELETE CASCADE
        )
        """)

        # Histórico, pelo mesmo motivo do `revisao_eventos`: `revisao_cartao`
        # só guarda o estado atual, e retenção ao longo do tempo não se
        # reconstrói depois. Um log que não foi gravado não volta.
        c.execute("""
        CREATE TABLE IF NOT EXISTS revisao_cartao_eventos (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL,
            cartao_id INTEGER NOT NULL,
            qualidade INTEGER NOT NULL,
            intervalo_antes INTEGER,
            facilidade_depois REAL NOT NULL,
            intervalo_depois INTEGER NOT NULL,
            repeticoes_depois INTEGER NOT NULL,
            proxima_revisao TIMESTAMP NOT NULL,
            registrado_em TIMESTAMP NOT NULL,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
            FOREIGN KEY (cartao_id) REFERENCES cartoes(id) ON DELETE CASCADE
        )
        """)
        c.execute(
            "CREATE INDEX IF NOT EXISTS idx_revisao_cartao_eventos_usuario "
            "ON revisao_cartao_eventos(usuario_id, registrado_em)"
        )

        c.execute("""
        CREATE TABLE IF NOT EXISTS fotos_perfil (
            usuario_id INTEGER PRIMARY KEY,
            imagem BYTEA NOT NULL,
            mime TEXT NOT NULL,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
        )
        """)

        # Roteiro da brincadeira de boas-vindas, por conta. Mora no banco e não
        # no front porque o texto é pessoal, e o bundle vai inteiro para o
        # navegador de qualquer visitante: a API só o entrega à própria conta.
        c.execute("""
        CREATE TABLE IF NOT EXISTS brincadeiras (
            usuario_id INTEGER PRIMARY KEY,
            roteiro JSONB NOT NULL,
            reprise JSONB NOT NULL,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
        )
        """)

        # Migração leve: calibração de confiança ("acertei com segurança" /
        # "acertei no chute"), usada para ajustar a qualidade informada ao
        # SM-2 além do simples certo/errado.
        c.execute("""
            SELECT column_name FROM information_schema.columns
            WHERE table_name = 'respostas'
        """)
        colunas_respostas = {row["column_name"] for row in c.fetchall()}
        if "confianca" not in colunas_respostas:
            c.execute("ALTER TABLE respostas ADD COLUMN confianca TEXT")

        # Migração leve: tempo gasto na questão (cronômetro por questão da
        # API/frontend novo — o Streamlit nunca mediu isso por questão,
        # só a duração da sessão inteira).
        if "tempo_ms" not in colunas_respostas:
            c.execute("ALTER TABLE respostas ADD COLUMN tempo_ms INTEGER")

        # Migração: proxima_revisao era só data (TEXT), sem hora — por isso
        # "Errei — 10 min" na Revisão Espaçada sempre pulava pro dia
        # seguinte de verdade no banco (só voltava "logo" via um hack no
        # session_state do Streamlit). Convertida pra TIMESTAMP; valores
        # existentes ('2026-09-10') viram meia-noite daquele dia, que é o
        # comportamento conservador equivalente ao que já valia antes.
        c.execute("""
            SELECT data_type FROM information_schema.columns
            WHERE table_name = 'revisao' AND column_name = 'proxima_revisao'
        """)
        tipo_atual = c.fetchone()
        if tipo_atual and tipo_atual["data_type"] != "timestamp without time zone":
            c.execute("""
                ALTER TABLE revisao ALTER COLUMN proxima_revisao
                TYPE TIMESTAMP USING proxima_revisao::timestamp
            """)

        # Simulados cronometrados — cada simulado pertence a um usuário
        c.execute("""
        CREATE TABLE IF NOT EXISTS simulados (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL,
            area_id INTEGER,              -- filtro usado (NULL = todas as áreas)
            banca TEXT,                   -- filtro usado (NULL/'' = todas as bancas)
            num_questoes INTEGER NOT NULL,
            tempo_limite_min INTEGER NOT NULL,
            iniciado_em TEXT NOT NULL,
            finalizado_em TEXT,           -- NULL enquanto em andamento
            acertos INTEGER,
            total_respondidas INTEGER,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
            FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE SET NULL
        )
        """)

        c.execute("""
        CREATE TABLE IF NOT EXISTS simulado_itens (
            id SERIAL PRIMARY KEY,
            simulado_id INTEGER NOT NULL,
            questao_id INTEGER NOT NULL,
            ordem INTEGER NOT NULL,
            resposta_dada TEXT,           -- NULL até responder
            correta INTEGER,              -- 0/1, calculada ao salvar resposta; NULL = não respondida
            FOREIGN KEY (simulado_id) REFERENCES simulados(id) ON DELETE CASCADE,
            FOREIGN KEY (questao_id) REFERENCES questoes(id) ON DELETE CASCADE,
            UNIQUE(simulado_id, ordem)
        )
        """)

        # Migração leve: edição oficial do simulado ("2025/1"); NULL no
        # simulado montado por filtros.
        c.execute("""
            SELECT column_name FROM information_schema.columns
            WHERE table_name = 'simulados'
        """)
        colunas_simulados = {row["column_name"] for row in c.fetchall()}
        if "edicao" not in colunas_simulados:
            c.execute("ALTER TABLE simulados ADD COLUMN edicao TEXT")
        # O que o simulado rendeu (progressao.fechar_simulado): o resultado mostra
        # mesmo depois de recarregar a página. NULL em simulado de antes disto.
        # DEFAULT FALSE: o que já estava finalizado antes desta coluna já foi consolidado.
        c.execute("ALTER TABLE simulados ADD COLUMN IF NOT EXISTS consolidacao_pendente BOOLEAN NOT NULL DEFAULT FALSE")
        if "xp_ganho" not in colunas_simulados:
            c.execute("ALTER TABLE simulados ADD COLUMN xp_ganho INTEGER")
        if "moedas_ganhas" not in colunas_simulados:
            c.execute("ALTER TABLE simulados ADD COLUMN moedas_ganhas INTEGER")

        # Bloco da prova oficial (dividir_em_blocos): NULL na prova inteira e no
        # simulado montado.
        c.execute("ALTER TABLE simulados ADD COLUMN IF NOT EXISTS bloco INTEGER")

        # Tempo de tela de cada questão do simulado, somado a cada passagem por ela
        # (somar_tempo_simulado).
        c.execute("ALTER TABLE simulado_itens ADD COLUMN IF NOT EXISTS tempo_ms INTEGER")

        # Fecha o ciclo do relato: o aluno é avisado uma vez quando a questão
        # que ele apontou é corrigida. Sem isso ele relata no escuro e para de
        # relatar.
        c.execute("ALTER TABLE relatos_questao ADD COLUMN IF NOT EXISTS avisado_em TIMESTAMP")

        # Postgres não indexa colunas de FK automaticamente (só o lado
        # referenciado/PK ganha índice). Sem isso, toda query do Dashboard
        # (JOIN respostas->questoes->areas filtrando por usuario_id/banca)
        # faz sequential scan — cresce junto com o histórico de respostas.
        c.execute("CREATE INDEX IF NOT EXISTS idx_respostas_usuario_id ON respostas(usuario_id)")
        c.execute("CREATE INDEX IF NOT EXISTS idx_respostas_questao_id ON respostas(questao_id)")
        c.execute("CREATE INDEX IF NOT EXISTS idx_questoes_area_id ON questoes(area_id)")
        c.execute("CREATE INDEX IF NOT EXISTS idx_questoes_banca ON questoes(banca)")
        # Acompanhamento de retenção: sempre por aluno, em janelas de tempo.
        c.execute(
            "CREATE INDEX IF NOT EXISTS idx_revisao_eventos_usuario_data ON revisao_eventos(usuario_id, registrado_em)"
        )
        # A tela do admin lê sempre os pendentes, mais recentes primeiro.
        c.execute(
            "CREATE INDEX IF NOT EXISTS idx_relatos_pendentes ON relatos_questao(resolvido_em, criado_em)"
        )

        conn.commit()

        # Especialidades: segundo nível da taxonomia (grande área > especialidade,
        # ver TAXONOMIA). Questões e assuntos (subtopicos) apontam
        # para a especialidade quando ela é conhecida; a área continua sendo a
        # grande área, que é o que o Painel agrega.
        c.execute("""
        CREATE TABLE IF NOT EXISTS especialidades (
            id SERIAL PRIMARY KEY,
            area_id INTEGER NOT NULL,
            nome TEXT NOT NULL,
            FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE CASCADE,
            UNIQUE(area_id, nome)
        )
        """)
        for tabela in ("questoes", "subtopicos"):
            c.execute(
                "SELECT column_name FROM information_schema.columns WHERE table_name = ?", (tabela,)
            )
            if "especialidade_id" not in {row["column_name"] for row in c.fetchall()}:
                c.execute(
                    f"ALTER TABLE {tabela} ADD COLUMN especialidade_id INTEGER "
                    "REFERENCES especialidades(id) ON DELETE SET NULL"
                )
        c.execute("CREATE INDEX IF NOT EXISTS idx_questoes_especialidade_id ON questoes(especialidade_id)")
        c.execute("ALTER TABLE questoes ADD COLUMN IF NOT EXISTS tipo_pergunta TEXT")  # TIPOS_PERGUNTA
        # Arquivar no lugar de excluir (admin no app): a questão deixa de ser
        # servida e contada, e o histórico de quem a respondeu fica. Toda
        # consulta que oferece questão filtra `arquivada_em IS NULL`
        # (tests/test_admin_arquivar.py percorre os caminhos).
        c.execute("ALTER TABLE questoes ADD COLUMN IF NOT EXISTS arquivada_em TIMESTAMP")

        # Admin no app (desde 2026-12): a sessão de admin é um registro no
        # servidor, além do cookie, porque o JWT vale 12 h e o admin cai com
        # 2 h sem uso — e isso só se mede guardando o último uso. Nasce no
        # login pelo Google de quem está no ADMIN_EMAILS; o cookie leva o id
        # aleatório, e aqui fica só o sha256 dele, como nos tokens de senha.
        c.execute("""
        CREATE TABLE IF NOT EXISTS admin_sessoes (
            sid_hash TEXT PRIMARY KEY,
            usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
            criada_em TIMESTAMP NOT NULL,
            ultimo_uso TIMESTAMP NOT NULL,
            encerrada_em TIMESTAMP,
            ip TEXT
        )
        """)
        # Auditoria do admin: quem fez o quê, em quê, como estava antes e como
        # ficou. Sem FK para `usuarios` de propósito — apagar a conta não pode
        # apagar o rastro do que ela fez — e só aceita INSERT: o gatilho abaixo
        # recusa UPDATE, DELETE e TRUNCATE. Não segura quem tem o dono da
        # tabela na mão (esse apaga o gatilho); segura o código do próprio app,
        # que é de onde viria um "conserto" que reescreve a história.
        # Marcas da revisão das explicações (admin no app): uma por questão, a
        # última vale. O histórico fica em `admin_acoes`.
        c.execute("""
        CREATE TABLE IF NOT EXISTS revisao_explicacoes (
            questao_id INTEGER PRIMARY KEY REFERENCES questoes(id) ON DELETE CASCADE,
            status TEXT NOT NULL CHECK (status IN ('ok', 'ajustar')),
            nota TEXT NOT NULL DEFAULT '',
            em TIMESTAMP NOT NULL
        )
        """)

        c.execute("""
        CREATE TABLE IF NOT EXISTS admin_acoes (
            id BIGSERIAL PRIMARY KEY,
            em TIMESTAMP NOT NULL,
            usuario_id INTEGER,
            email TEXT NOT NULL,
            acao TEXT NOT NULL,
            alvo TEXT,
            antes JSONB,
            depois JSONB,
            ip TEXT
        )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS idx_admin_acoes_em ON admin_acoes (em)")
        # Só cria o gatilho se ainda não existe: a API e o Streamlit rodam o
        # init_db ao subir, e dois CREATE OR REPLACE FUNCTION ao mesmo tempo
        # esbarram em "tuple concurrently updated".
        if c.execute("SELECT 1 FROM pg_trigger WHERE tgname = 'admin_acoes_so_insercao'").fetchone() is None:
            c.execute("""
            CREATE OR REPLACE FUNCTION admin_acoes_recusa_alteracao() RETURNS trigger
            LANGUAGE plpgsql AS $$
            BEGIN
                RAISE EXCEPTION 'admin_acoes aceita apenas INSERT';
            END
            $$
            """)
            c.execute("""
            CREATE TRIGGER admin_acoes_so_insercao BEFORE UPDATE OR DELETE ON admin_acoes
            FOR EACH ROW EXECUTE FUNCTION admin_acoes_recusa_alteracao()
            """)
            c.execute("""
            CREATE TRIGGER admin_acoes_sem_truncate BEFORE TRUNCATE ON admin_acoes
            FOR EACH STATEMENT EXECUTE FUNCTION admin_acoes_recusa_alteracao()
            """)

        # Seed da taxonomia: grandes áreas, especialidades e temas. Antes
        # daqui entravam especialidades soltas como áreas ("Cardiologia",
        # "Cirurgia Geral"...), o que misturava dois níveis no mesmo filtro.
        for area_nome, especialidades in TAXONOMIA.items():
            c.execute("INSERT INTO areas (nome) VALUES (?) ON CONFLICT (nome) DO NOTHING", (area_nome,))
            area_id = c.execute("SELECT id FROM areas WHERE nome = ?", (area_nome,)).fetchone()["id"]
            for esp in especialidades:
                c.execute(
                    "INSERT INTO especialidades (area_id, nome) VALUES (?, ?) ON CONFLICT (area_id, nome) DO NOTHING",
                    (area_id, esp),
                )
        # Todos os temas numa consulta só: init_db roda a cada início da API e do
        # Streamlit, e uma ida ao Neon por tema somaria segundos.
        temas = [(area, esp, tema) for area, esps in TAXONOMIA.items() for esp in esps for tema in TEMAS[esp]]
        c.execute(f"""
            INSERT INTO subtopicos (area_id, especialidade_id, nome)
            SELECT e.area_id, e.id, t.tema
            FROM (VALUES {", ".join(["(?, ?, ?)"] * len(temas))}) AS t(area, especialidade, tema)
            JOIN areas a ON a.nome = t.area
            JOIN especialidades e ON e.area_id = a.id AND e.nome = t.especialidade
            WHERE true
            ON CONFLICT (area_id, nome) DO NOTHING
        """, [valor for linha in temas for valor in linha])
        conn.commit()
    _ja_inicializado = True


# ---------------------------------------------------------------------------
# Áreas, especialidades e temas
# ---------------------------------------------------------------------------

def listar_areas():
    with get_conn() as conn:
        return conn.execute("SELECT * FROM areas ORDER BY nome").fetchall()


def listar_especialidades(area_id=None):
    """Especialidades (de uma grande área, ou todas) com quantas questões
    cada uma tem — as telas escondem do filtro as que estão vazias."""
    query = """
        SELECT e.id, e.area_id, e.nome,
               (SELECT COUNT(*) FROM questoes q WHERE q.especialidade_id = e.id\
                 AND q.arquivada_em IS NULL) AS total_questoes
        FROM especialidades e
    """
    params = []
    if area_id:
        query += " WHERE e.area_id = ?"
        params.append(area_id)
    with get_conn() as conn:
        rows = conn.execute(query, params).fetchall()
    # Ordena ignorando acento: o banco usa collation C.UTF-8, que põe "Ética"
    # depois de "Vigilância".
    return sorted(rows, key=lambda r: normalizar_nome(r["nome"]))


def listar_temas(area_id, especialidade_id=None):
    """Temas (linhas de `subtopicos` semeadas de TEMAS) da grande área, ou só
    da especialidade, com quantas questões cada um tem — o Praticar esconde os
    vazios. Os assuntos antigos da sincronização do MediaFire, que têm
    `origem`, ficam de fora."""
    query = """
        SELECT s.*, COUNT(q.id) AS total_questoes
        FROM subtopicos s
        LEFT JOIN questoes q ON q.subtopico_id = s.id AND q.arquivada_em IS NULL
        WHERE s.area_id = ? AND s.origem IS NULL
    """
    params = [area_id]
    if especialidade_id:
        query += " AND s.especialidade_id = ?"
        params.append(especialidade_id)
    with get_conn() as conn:
        return conn.execute(query + " GROUP BY s.id ORDER BY s.nome", params).fetchall()


def obter_tema(area_id, nome):
    """Tema da grande área com esse nome, ignorando caixa e acento
    ("transtornos de ansiedade" acha "Transtornos de ansiedade"). None se não
    existir: temas são fixos, um nome importado nunca vira tema novo."""
    alvo = normalizar_nome(nome)
    return next((t for t in listar_temas(area_id) if normalizar_nome(t["nome"]) == alvo), None)


# ---------------------------------------------------------------------------
# Questões
# ---------------------------------------------------------------------------

def criar_questao(area_id, subtopico_id, enunciado, alternativas: dict,
                   resposta_correta, explicacao="", banca="", ano=None, especialidade_id=None,
                   tipo_pergunta=None):
    """Devolve o id da questão criada (a tela Nova Questão anexa a imagem nele).

    `tipo_pergunta` é um de TIPOS_PERGUNTA: sem ele a questão fica fora do filtro
    do Praticar e da seção "Por tipo de pergunta" do Painel."""
    with get_conn() as conn:
        cur = conn.execute("""
            INSERT INTO questoes
                (area_id, especialidade_id, subtopico_id, enunciado, alternativas, resposta_correta,
                 explicacao, banca, ano, tipo_pergunta, criada_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            area_id, especialidade_id, subtopico_id, enunciado, json.dumps(alternativas, ensure_ascii=False),
            resposta_correta, explicacao, banca, ano, tipo_pergunta,
            agora_br().isoformat(),
        ))
        return cur.lastrowid


def atualizar_questao(questao_id, area_id, subtopico_id, enunciado, alternativas: dict,
                       resposta_correta, explicacao="", banca="", ano=None, especialidade_id=None,
                       tipo_pergunta=None):
    with get_conn() as conn:
        conn.execute("""
            UPDATE questoes
            SET area_id = ?, especialidade_id = ?, subtopico_id = ?, enunciado = ?, alternativas = ?,
                resposta_correta = ?, explicacao = ?, banca = ?, ano = ?, tipo_pergunta = ?
            WHERE id = ?
        """, (
            area_id, especialidade_id, subtopico_id, enunciado, json.dumps(alternativas, ensure_ascii=False),
            resposta_correta, explicacao, banca, ano, tipo_pergunta, questao_id,
        ))


def listar_todos_os_temas():
    """Os temas fixos de todas as áreas (sem os assuntos antigos, que têm
    `origem`), para o formulário de questão do admin."""
    with get_conn() as conn:
        return conn.execute(
            "SELECT id, area_id, especialidade_id, nome FROM subtopicos WHERE origem IS NULL ORDER BY nome"
        ).fetchall()


def salvar_questao_admin(questao_id, campos: dict, *, admin, imagem=None, remover_imagem=False):
    """Cria (`questao_id=None`) ou edita uma questão pelo admin, com a auditoria
    na mesma transação. `campos` são as colunas do formulário, já validadas;
    `imagem` é (bytes, mime). A figura só entra na auditoria quando muda, para
    a tabela não guardar uma cópia dela a cada vírgula corrigida. Devolve o id,
    ou None se a questão a editar não existe."""
    colunas = ["area_id", "especialidade_id", "subtopico_id", "enunciado", "alternativas",
               "resposta_correta", "explicacao", "banca", "ano", "tipo_pergunta"]
    valores = {c: campos[c] for c in colunas}
    valores["alternativas"] = json.dumps(valores["alternativas"], ensure_ascii=False)
    if imagem is not None:
        valores["imagem"], valores["imagem_mime"] = psycopg2.Binary(imagem[0]), imagem[1]
    elif remover_imagem:
        valores["imagem"], valores["imagem_mime"] = None, None
    mexe_na_imagem = "imagem" in valores
    retrato = ", ".join(colunas + (["imagem", "imagem_mime"] if mexe_na_imagem else []))

    with get_conn() as conn:
        antes = None
        if questao_id is None:
            valores["criada_em"] = agora_br().isoformat()
            questao_id = conn.execute(
                f"INSERT INTO questoes ({', '.join(valores)}) VALUES ({', '.join('?' * len(valores))})",
                list(valores.values()),
            ).lastrowid
            acao = "criar_questao"
        else:
            antes = conn.execute(f"SELECT {retrato} FROM questoes WHERE id = ? FOR UPDATE", (questao_id,)).fetchone()
            if antes is None:
                return None
            conn.execute(
                f"UPDATE questoes SET {', '.join(f'{c} = ?' for c in valores)} WHERE id = ?",
                list(valores.values()) + [questao_id],
            )
            acao = "editar_questao"
        depois = conn.execute(f"SELECT {retrato} FROM questoes WHERE id = ?", (questao_id,)).fetchone()
        registrar_acao_admin(
            usuario_id=admin["id"], email=admin["email"], acao=acao, alvo=questao_id,
            antes=None if antes is None else dict(antes), depois=dict(depois), ip=admin["ip"], conn=conn,
        )
    return questao_id


def edicoes_para_revisar() -> list:
    """As edições oficiais com quantas explicações já foram revisadas."""
    with get_conn() as conn:
        return conn.execute("""
            SELECT qp.banca, qp.edicao, COUNT(*) AS total,
                   COUNT(r.questao_id) AS revisadas,
                   COUNT(*) FILTER (WHERE r.status = 'ajustar') AS ajustar
            FROM questoes_provas qp
            JOIN questoes q ON q.id = qp.questao_id AND q.arquivada_em IS NULL
            LEFT JOIN revisao_explicacoes r ON r.questao_id = q.id
            GROUP BY qp.banca, qp.edicao
            ORDER BY qp.edicao DESC, qp.banca
        """).fetchall()


def marcas_da_edicao(banca, edicao) -> list:
    """As questões da edição na ordem do caderno, cada uma com a sua marca."""
    with get_conn() as conn:
        return conn.execute("""
            SELECT q.id, qp.numero_prova AS numero, r.status, r.nota, r.em
            FROM questoes_provas qp
            JOIN questoes q ON q.id = qp.questao_id AND q.arquivada_em IS NULL
            LEFT JOIN revisao_explicacoes r ON r.questao_id = q.id
            WHERE qp.banca = ? AND qp.edicao = ?
            ORDER BY qp.numero_prova
        """, (banca, edicao)).fetchall()


def marcar_explicacao(questao_id, status, nota, *, admin) -> bool:
    """Grava a marca e a auditoria juntas. False se a questão não existe."""
    with get_conn() as conn:
        if conn.execute("SELECT 1 FROM questoes WHERE id = ? FOR UPDATE", (questao_id,)).fetchone() is None:
            return False
        antes = conn.execute(
            "SELECT status, nota FROM revisao_explicacoes WHERE questao_id = ?", (questao_id,)
        ).fetchone()
        conn.execute("""
            INSERT INTO revisao_explicacoes (questao_id, status, nota, em) VALUES (?, ?, ?, ?)
            ON CONFLICT (questao_id) DO UPDATE SET status = excluded.status, nota = excluded.nota, em = excluded.em
        """, (questao_id, status, nota, agora_br()))
        registrar_acao_admin(
            usuario_id=admin["id"], email=admin["email"], acao="revisar_explicacao", alvo=questao_id,
            antes=None if antes is None else dict(antes), depois={"status": status, "nota": nota},
            ip=admin["ip"], conn=conn,
        )
    return True


def enunciados_existentes(enunciados) -> set:
    """{(area_id, enunciado)} dos que já estão no banco, arquivadas inclusive."""
    if not enunciados:
        return set()
    with get_conn() as conn:
        linhas = conn.execute(
            "SELECT area_id, enunciado FROM questoes WHERE enunciado = ANY(?)", (list(enunciados),)
        ).fetchall()
    return {(l["area_id"], l["enunciado"]) for l in linhas}


def importar_questoes_admin(questoes, *, admin, arquivo=None) -> list:
    """Grava o lote importado numa transação só, com uma linha de auditoria que
    lista os ids: entra tudo ou nada. Devolve os ids."""
    colunas = ["area_id", "especialidade_id", "subtopico_id", "enunciado", "alternativas",
               "resposta_correta", "explicacao", "banca", "ano", "tipo_pergunta", "criada_em"]
    criada_em = agora_br().isoformat()
    ids = []
    with get_conn() as conn:
        for inicio in range(0, len(questoes), 200):
            lote = questoes[inicio:inicio + 200]
            valores = []
            for q in lote:
                linha = {**q, "alternativas": json.dumps(q["alternativas"], ensure_ascii=False), "criada_em": criada_em}
                valores.extend(linha[c] for c in colunas)
            marcas = "(" + ", ".join("?" * len(colunas)) + ")"
            ids += [l["id"] for l in conn.execute(
                f"INSERT INTO questoes ({', '.join(colunas)}) VALUES {', '.join([marcas] * len(lote))} RETURNING id",
                valores,
            ).fetchall()]
        registrar_acao_admin(
            usuario_id=admin["id"], email=admin["email"], acao="importar_questoes", alvo=len(ids),
            depois={"arquivo_sha256": arquivo, "ids": ids}, ip=admin["ip"], conn=conn,
        )
    return ids


def arquivar_questao_admin(questao_id, *, arquivar: bool, admin) -> bool:
    """Arquiva (ou traz de volta) uma questão, com a auditoria na mesma
    transação: ao arquivar, a questão inteira, imagem inclusive. Devolve False
    se ela não existe ou já está como se pediu."""
    agora = agora_br()
    with get_conn() as conn:
        antes = conn.execute("SELECT * FROM questoes WHERE id = ? FOR UPDATE", (questao_id,)).fetchone()
        if antes is None or (antes["arquivada_em"] is not None) == arquivar:
            return False
        conn.execute("UPDATE questoes SET arquivada_em = ? WHERE id = ?", (agora if arquivar else None, questao_id))
        registrar_acao_admin(
            usuario_id=admin["id"], email=admin["email"],
            acao="arquivar_questao" if arquivar else "restaurar_questao", alvo=questao_id,
            antes=dict(antes) if arquivar else {"arquivada_em": antes["arquivada_em"]},
            depois={"arquivada_em": agora if arquivar else None}, ip=admin["ip"], conn=conn,
        )
    return True


def listar_anos():
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT DISTINCT ano FROM questoes WHERE ano IS NOT NULL AND arquivada_em IS NULL ORDER BY ano DESC"
        ).fetchall()
        return [r["ano"] for r in rows]


def ids_questoes_filtro_pratica(*, usuario_id, area_id=None, subtopico_id=None,
                                 banca=None, ano=None, apenas_erros=False,
                                 excluir_respondidas=False, especialidade_id=None, tipo_pergunta=None,
                                 apenas_marcadas=False):
    """Configurador de Praticar (REDESIGN.md §4.2): filtros combináveis além
    de área/especialidade/subtópico — banca, ano, e dois interruptores que
    olham o histórico de respostas do próprio usuário."""
    condicoes = ["q.arquivada_em IS NULL"]
    params = []
    if area_id:
        condicoes.append("q.area_id = ?")
        params.append(area_id)
    if especialidade_id:
        condicoes.append("q.especialidade_id = ?")
        params.append(especialidade_id)
    if subtopico_id:
        condicoes.append("q.subtopico_id = ?")
        params.append(subtopico_id)
    if tipo_pergunta:
        condicoes.append("q.tipo_pergunta = ?")
        params.append(tipo_pergunta)
    if banca:
        # Questão aplicada em mais de uma prova oficial vale para todas as bancas.
        condicoes.append(
            "(q.banca = ? OR EXISTS (SELECT 1 FROM questoes_provas qp "
            "WHERE qp.questao_id = q.id AND qp.banca = ?))"
        )
        params.extend([banca, banca])
    if ano:
        condicoes.append("q.ano = ?")
        params.append(ano)
    if apenas_erros:
        condicoes.append(
            "EXISTS (SELECT 1 FROM respostas r WHERE r.questao_id = q.id "
            "AND r.usuario_id = ? AND r.correta = 0)"
        )
        params.append(usuario_id)
    if excluir_respondidas:
        condicoes.append(
            "NOT EXISTS (SELECT 1 FROM respostas r WHERE r.questao_id = q.id AND r.usuario_id = ?)"
        )
        params.append(usuario_id)
    if apenas_marcadas:
        # A lista de marcadas (tela de perfil) sai por aqui em vez de devolver
        # as questões inteiras: assim o gabarito e a explicação continuam
        # saindo por um caminho só, o `/praticar/sessao`, que tem teto diário.
        condicoes.append(
            "EXISTS (SELECT 1 FROM questoes_marcadas m WHERE m.questao_id = q.id AND m.usuario_id = ?)"
        )
        params.append(usuario_id)
    query = f"SELECT q.id FROM questoes q WHERE {' AND '.join(condicoes)}"
    with get_conn() as conn:
        return [row["id"] for row in conn.execute(query, params).fetchall()]


def obter_questoes_por_ids(ids, *, usuario_id):
    """Busca N questões completas (com gabarito, comentário e o estado
    'marcada' do usuário) a partir de uma lista de ids, preservando a ORDEM
    da lista recebida — crucial porque o chamador já embaralhou/cortou essa
    lista (fila de uma sessão de Praticar). Essa função não existia antes da
    migração para API: o Streamlit buscava uma questão de cada vez conforme
    o aluno avançava (`obter_questao`), o que é incompatível com o requisito
    de feedback instantâneo (MIGRACAO.md §2) porque exigiria uma chamada de
    rede por questão."""
    ids = list(ids)
    if not ids:
        return []
    placeholders = ",".join(["?"] * len(ids))
    query = f"""
        SELECT q.*, a.nome AS area, e.nome AS especialidade, s.nome AS subtopico,
               (m.usuario_id IS NOT NULL) AS marcada
        FROM questoes q
        JOIN areas a ON a.id = q.area_id
        LEFT JOIN especialidades e ON e.id = q.especialidade_id
        LEFT JOIN subtopicos s ON s.id = q.subtopico_id
        LEFT JOIN questoes_marcadas m ON m.questao_id = q.id AND m.usuario_id = ?
        WHERE q.id IN ({placeholders}) AND q.arquivada_em IS NULL
    """
    with get_conn() as conn:
        rows = conn.execute(query, [usuario_id] + ids).fetchall()
    por_id = {r["id"]: r for r in rows}
    return [por_id[i] for i in ids if i in por_id]


def _clausulas_filtro_questoes(area_id, subtopico_id, busca, especialidade_id=None, prefixo=""):
    condicoes = [f"{prefixo}arquivada_em IS NULL"]
    params = []
    for coluna, valor in (("area_id", area_id), ("especialidade_id", especialidade_id),
                          ("subtopico_id", subtopico_id)):
        if valor:
            condicoes.append(f"{prefixo}{coluna} = ?")
            params.append(valor)
    if busca:
        condicoes.append(f"{prefixo}enunciado ILIKE ?")
        params.append(f"%{busca}%")
    return " AND ".join(condicoes), params


def listar_questoes_paginado(area_id=None, subtopico_id=None, busca=None, limite=50, offset=0,
                             especialidade_id=None):
    condicao, params = _clausulas_filtro_questoes(area_id, subtopico_id, busca, especialidade_id, prefixo="q.")
    query = f"""
        SELECT q.*, a.nome AS area, e.nome AS especialidade
        FROM questoes q
        JOIN areas a ON a.id = q.area_id
        LEFT JOIN especialidades e ON e.id = q.especialidade_id
        WHERE {condicao} ORDER BY q.criada_em DESC LIMIT ? OFFSET ?
    """
    with get_conn() as conn:
        return conn.execute(query, params + [limite, offset]).fetchall()


def contar_questoes_filtradas(area_id=None, subtopico_id=None, busca=None, especialidade_id=None):
    condicao, params = _clausulas_filtro_questoes(area_id, subtopico_id, busca, especialidade_id)
    query = f"SELECT COUNT(*) AS n FROM questoes WHERE {condicao}"
    with get_conn() as conn:
        return conn.execute(query, params).fetchone()["n"]


def listar_questoes_admin(*, area_id=None, especialidade_id=None, banca=None, edicao=None, busca=None,
                          arquivadas=False, limite=50, offset=0):
    """A lista do banco no admin. Devolve (total, linhas). Com `banca` e
    `edicao`, só as questões daquele caderno, na ordem dele; sem, das mais
    novas para as mais antigas. Um número na busca acha também a questão com
    aquele id, que é como relatos e suspeitas a apontam."""
    condicoes, params = ["q.arquivada_em IS NOT NULL" if arquivadas else "q.arquivada_em IS NULL"], []
    juncao, parametros_juncao = "", []
    numero, ordem = "q.numero_prova", "q.id DESC"
    nome_banca, nome_edicao = "q.banca", "q.edicao"
    if banca and edicao:
        juncao = "JOIN questoes_provas qp ON qp.questao_id = q.id AND qp.banca = ? AND qp.edicao = ?"
        parametros_juncao = [banca, edicao]
        numero, ordem = "qp.numero_prova", "qp.numero_prova, q.id"
        nome_banca, nome_edicao = "qp.banca", "qp.edicao"
    for coluna, valor in (("area_id", area_id), ("especialidade_id", especialidade_id)):
        if valor:
            condicoes.append(f"q.{coluna} = ?")
            params.append(valor)
    busca = (busca or "").strip()
    if busca:
        if busca.isdecimal() and len(busca) <= 9:
            condicoes.append("(q.id = ? OR q.enunciado ILIKE ?)")
            params += [int(busca), f"%{busca}%"]
        else:
            condicoes.append("q.enunciado ILIKE ?")
            params.append(f"%{busca}%")
    base = f"FROM questoes q {juncao} WHERE {' AND '.join(condicoes)}"
    params = parametros_juncao + params
    with get_conn() as conn:
        total = conn.execute(f"SELECT COUNT(*) AS n {base}", params).fetchone()["n"]
        linhas = conn.execute(f"""
            SELECT p.*, a.nome AS area, e.nome AS especialidade
            FROM (
                SELECT q.id, q.area_id, q.especialidade_id, q.ano, {nome_banca} AS banca,
                       {nome_edicao} AS edicao, {numero} AS numero_prova,
                       substr(q.enunciado, 1, 160) AS trecho, (q.imagem IS NOT NULL) AS tem_imagem,
                       ROW_NUMBER() OVER (ORDER BY {ordem}) AS posicao
                {base}
                ORDER BY {ordem} LIMIT ? OFFSET ?
            ) p
            JOIN areas a ON a.id = p.area_id
            LEFT JOIN especialidades e ON e.id = p.especialidade_id
            ORDER BY p.posicao
        """, params + [limite, offset]).fetchall()
    return total, linhas


def questao_ja_existe(area_id, enunciado):
    """Checagem simples de duplicidade usada na importação em massa
    (mesma área + mesmo enunciado exato)."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT id FROM questoes WHERE area_id = ? AND enunciado = ?",
            (area_id, enunciado),
        ).fetchone()
        return row is not None


def busca_global(termo, limite=10):
    """Busca do topbar (MIGRACAO.md §5): `ILIKE` no enunciado das questões."""
    with get_conn() as conn:
        return conn.execute("""
            SELECT q.id, q.enunciado, a.nome AS area, e.nome AS especialidade
            FROM questoes q
            JOIN areas a ON a.id = q.area_id
            LEFT JOIN especialidades e ON e.id = q.especialidade_id
            WHERE q.enunciado ILIKE ? AND q.arquivada_em IS NULL ORDER BY q.criada_em DESC LIMIT ?
        """, (f"%{termo}%", limite)).fetchall()


def contar_questoes():
    with get_conn() as conn:
        return conn.execute("SELECT COUNT(*) AS n FROM questoes WHERE arquivada_em IS NULL").fetchone()["n"]


# Edições publicadas com o gabarito preliminar do INEP, por decisão do usuário em
# 27/09/2026: o definitivo da Revalida 2026/2 (= ENAMED 2026) só sai em 04/12, e a
# procura pela prova comentada é logo depois dela. As questões de gabarito
# discutível (37, 60, 67 e 77) ficaram de fora. A tela avisa onde a prova aparece
# com gabarito; saído o definitivo, a edição é conferida e deixa esta lista.
EDICOES_GABARITO_PRELIMINAR = {("REVALIDA", "2026/2"), ("ENAMED", "2026")}


def gabarito_preliminar(banca, edicao):
    return ((banca or "").upper(), edicao) in EDICOES_GABARITO_PRELIMINAR


def provas_das_questoes(ids):
    """Cadernos oficiais de cada questão ({id: [{banca, edicao, numero_prova,
    gabarito_preliminar}]}), da edição mais recente para a mais antiga. Uma
    questão pode estar em mais de um caderno — o Revalida 2025/2 e o ENAMED 2025
    aplicaram as mesmas 43 —, e as colunas `questoes.banca`/`edicao` guardam só o
    caderno principal."""
    ids = list(ids)
    if not ids:
        return {}
    placeholders = ",".join(["?"] * len(ids))
    with get_conn() as conn:
        linhas = conn.execute(f"""
            SELECT questao_id, banca, edicao, numero_prova
            FROM questoes_provas WHERE questao_id IN ({placeholders})
            ORDER BY edicao DESC, banca
        """, ids).fetchall()
    provas = {}
    for linha in linhas:
        provas.setdefault(linha["questao_id"], []).append(
            {"banca": linha["banca"], "edicao": linha["edicao"], "numero_prova": linha["numero_prova"],
             "gabarito_preliminar": gabarito_preliminar(linha["banca"], linha["edicao"])}
        )
    return provas


def obter_questao(questao_id):
    with get_conn() as conn:
        return conn.execute("""
            SELECT q.*, a.nome AS area, e.nome AS especialidade, s.nome AS subtopico
            FROM questoes q
            JOIN areas a ON a.id = q.area_id
            LEFT JOIN especialidades e ON e.id = q.especialidade_id
            LEFT JOIN subtopicos s ON s.id = q.subtopico_id
            WHERE q.id = ?
        """, (questao_id,)).fetchone()


def excluir_questao(questao_id):
    with get_conn() as conn:
        conn.execute("DELETE FROM questoes WHERE id = ?", (questao_id,))


def definir_imagem_questao(questao_id, imagem_bytes, mime_type):
    """Anexa/substitui a imagem de uma questão (raio-X, ECG, gráfico, foto
    clínica etc.), guardada como bytes direto no Postgres via psycopg2.Binary
    — evita depender do filesystem local, que o Streamlit Community Cloud
    apaga a cada deploy."""
    with get_conn() as conn:
        conn.execute(
            "UPDATE questoes SET imagem = ?, imagem_mime = ? WHERE id = ?",
            (psycopg2.Binary(imagem_bytes), mime_type, questao_id),
        )


def remover_imagem_questao(questao_id):
    with get_conn() as conn:
        conn.execute(
            "UPDATE questoes SET imagem = NULL, imagem_mime = NULL WHERE id = ?",
            (questao_id,),
        )


# ---------------------------------------------------------------------------
# Respostas / desempenho
# ---------------------------------------------------------------------------

def registrar_resposta(questao_id, resposta_dada, correta: bool, *, usuario_id, confianca=None, tempo_ms=None):
    """`confianca`: None, 'seguro' ou 'chute' — calibração usada para ajustar a
    qualidade enviada ao SM-2 além do simples certo/errado. Desde 25/09 o
    chute é declarado antes de confirmar (DESIGN_TRIAGEM.md §6): acerto sem a
    marca chega como 'seguro', erro com a marca como 'chute' (a qualidade do
    erro é 1 de todo jeito) e erro sem ela como None, como sempre foi."""
    with get_conn() as conn:
        conn.execute("""
            INSERT INTO respostas (usuario_id, questao_id, resposta_dada, correta, respondida_em, confianca, tempo_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (usuario_id, questao_id, resposta_dada, int(correta), agora_br().isoformat(), confianca, tempo_ms))


def registrar_respostas_de_simulado(conn, itens, *, usuario_id, agora):
    """As respostas de uma prova de uma vez, dentro da transação de quem consolida
    (`sr.registrar_simulado`). Cada item traz `questao_id`, `resposta_dada`, `correta`
    (0/1) e `tempo_ms`."""
    conn.execute("""
        INSERT INTO respostas (usuario_id, questao_id, resposta_dada, correta, respondida_em, tempo_ms)
        SELECT ?, questao_id, resposta_dada, correta, ?, tempo_ms
        FROM unnest(?::int[], ?::text[], ?::int[], ?::int[]) AS t(questao_id, resposta_dada, correta, tempo_ms)
    """, (
        usuario_id, agora.isoformat(),
        [i["questao_id"] for i in itens], [i["resposta_dada"] for i in itens],
        [int(i["correta"]) for i in itens], [i["tempo_ms"] for i in itens],
    ))


MINIMO_RESPOSTAS_DISTRIBUICAO = 10


def distribuicao_respostas_questao(questao_id, *, excluir_usuario_id=None):
    """% de escolha de cada alternativa entre todas as respostas já dadas
    a essa questão (por qualquer usuário) — usado pra mostrar a barra fina
    de 'percentual dos demais usuários' em cada alternativa no modo
    interativo. `excluir_usuario_id` tira a própria resposta do aluno atual
    da conta, pra o rótulo continuar correto ('demais usuários')."""
    query = "SELECT resposta_dada, COUNT(*) AS total FROM respostas WHERE questao_id = ?"
    params = [questao_id]
    if excluir_usuario_id is not None:
        query += " AND usuario_id != ?"
        params.append(excluir_usuario_id)
    query += " GROUP BY resposta_dada"
    with get_conn() as conn:
        linhas = conn.execute(query, params).fetchall()
    total = sum(r["total"] for r in linhas)
    # Com poucas respostas o percentual engana: "100% marcaram B" podia ser uma
    # pessoa só. Abaixo do mínimo sai vazio, como se ninguém tivesse respondido,
    # e a tela diz que ainda são poucas.
    if total < MINIMO_RESPOSTAS_DISTRIBUICAO:
        return {}
    return {r["resposta_dada"]: round(100 * r["total"] / total, 1) for r in linhas}


def contar_respondidas_hoje(*, usuario_id):
    with get_conn() as conn:
        row = conn.execute("""
            SELECT COUNT(*) AS total FROM respostas
            WHERE usuario_id = ? AND respondida_em::date = ?
        """, (usuario_id, hoje_br())).fetchone()
        return row["total"] if row else 0


def consumir_cota_pratica(*, usuario_id, quantidade, teto=TETO_DIARIO_PRATICA, inteiro=False):
    """Reserva até `quantidade` casos da cota do dia e devolve quantos foram
    liberados (0 = cota esgotada). Com `inteiro`, é tudo ou nada: o simulado
    não pode começar com parte das questões.

    O /praticar/sessao entrega gabarito e explicação embutidos, por decisão de
    arquitetura: sem teto, 1 074 questões cabem em 6 requisições de qualquer
    conta válida. O teto é por caso entregue, e não por requisição, porque é
    o caso que é o conteúdo. O simulado gasta a mesma cota ao ser criado: o
    resultado dele também entrega gabarito e explicação, e finalizar sem
    responder era um caminho sem teto para o banco inteiro.
    """
    dia = hoje_br()
    with get_conn() as conn:
        conn.execute("""
            INSERT INTO cota_pratica (usuario_id, dia, entregues)
            VALUES (?, ?, 0)
            ON CONFLICT (usuario_id, dia) DO NOTHING
        """, (usuario_id, dia))
        # FOR UPDATE porque duas abas da mesma conta pedindo sessão ao mesmo
        # tempo leriam o mesmo saldo e gastariam duas vezes.
        row = conn.execute("""
            SELECT entregues FROM cota_pratica
            WHERE usuario_id = ? AND dia = ?
            FOR UPDATE
        """, (usuario_id, dia)).fetchone()
        liberados = max(0, min(quantidade, teto - row["entregues"]))
        if inteiro and liberados < quantidade:
            liberados = 0
        if liberados:
            conn.execute("""
                UPDATE cota_pratica SET entregues = entregues + ?
                WHERE usuario_id = ? AND dia = ?
            """, (liberados, usuario_id, dia))
        return liberados


def registrar_casos_entregues(*, usuario_id, ids):
    """Guarda que estes casos saíram para esta conta (`casos_entregues`)."""
    if not ids:
        return
    agora = agora_br()
    with get_conn() as conn:
        for questao_id in ids:
            conn.execute("""
                INSERT INTO casos_entregues (usuario_id, questao_id, entregue_em)
                VALUES (?, ?, ?)
                ON CONFLICT (usuario_id, questao_id) DO NOTHING
            """, (usuario_id, questao_id, agora))


def caso_ja_entregue(*, usuario_id, questao_id):
    """Se esta conta já recebeu o caso com gabarito: pelo Praticar, por um
    simulado já finalizado, ou porque ele já está na revisão dela (a fila da
    Revisão só tem caso que ela já respondeu)."""
    with get_conn() as conn:
        return conn.execute("""
            SELECT 1 FROM casos_entregues WHERE usuario_id = ? AND questao_id = ?
            UNION ALL
            SELECT 1 FROM revisao WHERE usuario_id = ? AND questao_id = ?
            UNION ALL
            SELECT 1 FROM simulado_itens si JOIN simulados s ON s.id = si.simulado_id
            WHERE s.usuario_id = ? AND si.questao_id = ? AND s.finalizado_em IS NOT NULL
            LIMIT 1
        """, (usuario_id, questao_id, usuario_id, questao_id, usuario_id, questao_id)).fetchone() is not None


def caso_entregue_ou_cobrar(*, usuario_id, questao_id, teto=TETO_DIARIO_PRATICA):
    """Antes de dizer se uma alternativa está certa. Caso que ela já recebeu
    passa de graça; caso que nunca saiu para ela gasta um da cota do dia, como
    se viesse do Praticar, e fica registrado. Devolve False quando a cota
    acabou: aí a resposta não é corrigida.

    Uma resposta que estava na fila do aparelho antes desta conferência existir
    gasta um da cota uma vez, e não se perde."""
    if caso_ja_entregue(usuario_id=usuario_id, questao_id=questao_id):
        return True
    if consumir_cota_pratica(usuario_id=usuario_id, quantidade=1, teto=teto) == 0:
        return False
    registrar_casos_entregues(usuario_id=usuario_id, ids=[questao_id])
    return True


def consumir_cota_visitante(chave, *, teto=None, teto_global=None):
    """Reserva um caso da cota do dia de um visitante sem conta e devolve
    quantos ainda restam depois dele, ou None se não há caso para dar (a cota
    dele, ou a de todos os visitantes, acabou).

    As duas linhas são travadas na mesma transação, sempre na mesma ordem
    (global antes): duas abas, ou dois visitantes, pedindo ao mesmo tempo não
    passam do teto. Dias anteriores a ontem são apagados aqui mesmo, porque a
    tabela só existe para contar o dia."""
    teto = TETO_DIARIO_VISITANTE if teto is None else teto
    teto_global = TETO_GLOBAL_VISITANTES if teto_global is None else teto_global
    dia = hoje_br()
    with get_conn() as conn:
        conn.execute("DELETE FROM cota_visitante WHERE dia < ?", (dia - datetime.timedelta(days=1),))
        for k in (CHAVE_GLOBAL_VISITANTES, chave):
            conn.execute("""
                INSERT INTO cota_visitante (chave, dia, entregues) VALUES (?, ?, 0)
                ON CONFLICT (chave, dia) DO NOTHING
            """, (k, dia))
        total = conn.execute("""
            SELECT entregues FROM cota_visitante WHERE chave = ? AND dia = ? FOR UPDATE
        """, (CHAVE_GLOBAL_VISITANTES, dia)).fetchone()["entregues"]
        dele = conn.execute("""
            SELECT entregues FROM cota_visitante WHERE chave = ? AND dia = ? FOR UPDATE
        """, (chave, dia)).fetchone()["entregues"]
        if dele >= teto or total >= teto_global:
            return None
        conn.execute("""
            UPDATE cota_visitante SET entregues = entregues + 1
            WHERE dia = ? AND chave IN (?, ?)
        """, (dia, CHAVE_GLOBAL_VISITANTES, chave))
        return teto - dele - 1


def sortear_questao_visitante(excluir=(), *, questao_id=None):
    """Um caso para o visitante sem conta: de prova oficial (`questoes_provas`),
    sem figura — a rota da imagem pede sessão, e uma questão que depende da
    figura não se responde sem ela. `excluir` são os ids que ele já viu hoje,
    para não repetir dentro do mesmo dia.

    `questao_id` pede uma questão certa (quem chega da página pública dela,
    `/provas/<prova>/<n>/`). As mesmas condições valem: se ela tem figura ou
    não é de prova oficial, volta None e quem chamou sorteia outra."""
    excluir = [int(i) for i in excluir][:50]
    condicoes = ["q.arquivada_em IS NULL", "q.imagem IS NULL", "EXISTS (SELECT 1 FROM questoes_provas qp WHERE qp.questao_id = q.id)"]
    params = []
    if questao_id is not None:
        condicoes.append("q.id = ?")
        params.append(int(questao_id))
    elif excluir:
        condicoes.append(f"q.id NOT IN ({','.join(['?'] * len(excluir))})")
        params.extend(excluir)
    with get_conn() as conn:
        row = conn.execute(
            f"SELECT q.id FROM questoes q WHERE {' AND '.join(condicoes)} ORDER BY RANDOM() LIMIT 1",
            params,
        ).fetchone()
    if row is None:
        return None
    return obter_questoes_por_ids([row["id"]], usuario_id=None)[0]


def resumo_publico():
    """Os números da página pública (decisão do usuário em 2026-12-07, que
    revoga a de 26/09 de não mostrar contagem): cadernos oficiais e questões
    comentadas. Uma prova aplicada com dois nomes (Revalida 2026/2 = ENAMED
    2026) conta como dois cadernos, como aparece na lista de provas."""
    with get_conn() as conn:
        provas = conn.execute(
            "SELECT COUNT(*) AS n FROM (SELECT DISTINCT qp.banca, qp.edicao FROM questoes_provas qp "
            "JOIN questoes q ON q.id = qp.questao_id WHERE q.arquivada_em IS NULL) t"
        ).fetchone()["n"]
        questoes = conn.execute(
            "SELECT COUNT(*) AS n FROM questoes q WHERE explicacao IS NOT NULL AND explicacao <> '' "
            "AND q.arquivada_em IS NULL "
            "AND EXISTS (SELECT 1 FROM questoes_provas qp WHERE qp.questao_id = q.id)"
        ).fetchone()["n"]
    return {"provas": provas, "questoes": questoes}


def dias_de_ofensiva(*, usuario_id):
    """(dias com estudo, dias protegidos). Conta como estudo qualquer uma das
    três: resposta no Praticar ou no Simulado (`respostas`), caso avaliado na
    Revisão (`revisao_eventos` — a Revisão não passa por `respostas`) e cartão
    avaliado (`revisao_cartao_eventos`). Até 25/09 só `respostas` contava, e
    quem passava o dia só revisando, casos ou cartões, perdia a sequência.
    Os três horários saem do mesmo relógio (`agora_br`)."""
    with get_conn() as conn:
        linhas = conn.execute("""
            SELECT respondida_em::date AS dia, FALSE AS protegido FROM respostas WHERE usuario_id = ?
            UNION
            SELECT registrado_em::date, FALSE FROM revisao_eventos WHERE usuario_id = ?
            UNION
            SELECT registrado_em::date, FALSE FROM revisao_cartao_eventos WHERE usuario_id = ?
            UNION
            SELECT dia, TRUE FROM ofensiva_protecoes WHERE usuario_id = ?
        """, (usuario_id, usuario_id, usuario_id, usuario_id)).fetchall()
    return {r["dia"] for r in linhas if not r["protegido"]}, {r["dia"] for r in linhas if r["protegido"]}


def contar_ofensiva(estudo, protegidos):
    """Dias consecutivos de estudo, contando pra trás a partir de hoje (ou de
    ontem, se hoje ainda não teve estudo — a ofensiva de ontem continua
    'valendo' até o fim do dia de hoje). O dia protegido não quebra a sequência,
    mas também não conta: protegido não é estudado, como no Duolingo.
    Retorna (dias_consecutivos, estudou_hoje)."""
    hoje = hoje_br()
    respondeu_hoje = hoje in estudo
    cursor = hoje if respondeu_hoje else hoje - datetime.timedelta(days=1)
    streak = 0
    while cursor in estudo or cursor in protegidos:
        if cursor in estudo:
            streak += 1
        cursor -= datetime.timedelta(days=1)
    return streak, respondeu_hoje


def calcular_ofensiva(*, usuario_id):
    return contar_ofensiva(*dias_de_ofensiva(usuario_id=usuario_id))


def definir_lembrete_revisao(usuario_id, ativo: bool):
    with get_conn() as conn:
        conn.execute("UPDATE usuarios SET lembrete_revisao = ? WHERE id = ?", (bool(ativo), usuario_id))


def contas_para_lembrete(dia):
    """Quem pode receber o lembrete de revisão hoje: ligou no Perfil, confirmou
    o e-mail e ainda não recebeu neste `dia`. Se há revisão vencida de fato,
    quem decide é a rotina (`scripts/rotina_diaria.py`), com a mesma conta da
    aba — conta sem nada vencido não recebe nada."""
    with get_conn() as conn:
        return conn.execute("""
            SELECT id, email, meta_revisao_diaria FROM usuarios
            WHERE lembrete_revisao AND email_confirmado_em IS NOT NULL
              AND (lembrete_enviado_em IS NULL OR lembrete_enviado_em < ?)
            ORDER BY id
        """, (dia,)).fetchall()


def marcar_lembrete_enviado(usuario_id, dia):
    with get_conn() as conn:
        conn.execute("UPDATE usuarios SET lembrete_enviado_em = ? WHERE id = ?", (dia, usuario_id))


def reservar_envio_diario(tipo, dia) -> bool:
    """True na primeira vez que (tipo, dia) é pedido; False se já foi — a rotina
    diária não manda o mesmo relatório duas vezes."""
    with get_conn() as conn:
        return conn.execute(
            "INSERT INTO envios_diarios (tipo, dia) VALUES (?, ?) ON CONFLICT DO NOTHING", (tipo, dia)
        ).rowcount == 1


def resumo_do_dia(dia, *, excluir_testes=True):
    """O dia em números para o relatório do admin: contas novas, contas que
    estudaram (mesma régua da ofensiva), respostas, revisões, cartões e erros do
    app."""
    inicio = datetime.datetime.combine(dia, datetime.time())
    fim = inicio + datetime.timedelta(days=1)
    filtro = "email NOT LIKE ?" if excluir_testes else "? IS NOT NULL"
    with get_conn() as conn:
        ids = [r["id"] for r in conn.execute(f"SELECT id FROM usuarios WHERE {filtro}", ("pytest_%",)).fetchall()]
        if not ids:
            ids = [0]
        em = f"usuario_id IN ({', '.join('?' * len(ids))})"
        contar = lambda sql, *extra: conn.execute(sql, [*extra, *ids]).fetchone()["n"]  # noqa: E731
        return {
            "contas_novas": contar(
                f"SELECT COUNT(*) AS n FROM usuarios WHERE criado_em::timestamp >= ? AND criado_em::timestamp < ? "
                f"AND id IN ({', '.join('?' * len(ids))})", inicio, fim),
            "estudaram": contar(f"""
                SELECT COUNT(DISTINCT usuario_id) AS n FROM (
                    SELECT usuario_id, respondida_em::timestamp AS m FROM respostas
                    UNION ALL SELECT usuario_id, registrado_em FROM revisao_eventos WHERE origem = 'revisao'
                    UNION ALL SELECT usuario_id, registrado_em FROM revisao_cartao_eventos
                ) a WHERE m >= ? AND m < ? AND {em}""", inicio, fim),
            "respostas": contar(
                f"SELECT COUNT(*) AS n FROM respostas WHERE respondida_em::timestamp >= ? "
                f"AND respondida_em::timestamp < ? AND {em}", inicio, fim),
            "revisoes": contar(
                f"SELECT COUNT(*) AS n FROM revisao_eventos WHERE origem = 'revisao' AND registrado_em >= ? "
                f"AND registrado_em < ? AND {em}", inicio, fim),
            "cartoes": contar(
                f"SELECT COUNT(*) AS n FROM revisao_cartao_eventos WHERE registrado_em >= ? "
                f"AND registrado_em < ? AND {em}", inicio, fim),
            "erros_app": contar(
                f"SELECT COUNT(*) AS n FROM erros_front WHERE criado_em >= ? AND criado_em < ? AND {em}",
                inicio, fim),
        }


def questoes_suspeitas(*, minimo_respostas=5, limite=30, excluir_testes=True):
    """Questões que as próprias alunas apontam sem saber: acerto muito baixo, ou
    uma alternativa errada escolhida pela maioria. É o sinal mais barato de
    gabarito ou explicação com problema, num banco que nenhum médico revisou
    (HISTORICO.md). Conta só a primeira resposta de cada conta — refazer depois
    de ver a explicação mede memória, não a questão — e deixa de fora as contas
    de teste. Só entra questão com `minimo_respostas` primeiras respostas."""
    with get_conn() as conn:
        linhas = conn.execute(f"""
            WITH primeiras AS (
                SELECT DISTINCT ON (r.usuario_id, r.questao_id) r.questao_id, r.resposta_dada, r.correta
                FROM respostas r JOIN usuarios u ON u.id = r.usuario_id
                WHERE {"u.email NOT LIKE ?" if excluir_testes else "? IS NOT NULL"}
                ORDER BY r.usuario_id, r.questao_id, r.respondida_em
            ),
            por_questao AS (
                SELECT questao_id, COUNT(*) AS respostas, SUM(correta) AS acertos
                FROM primeiras GROUP BY questao_id HAVING COUNT(*) >= ?
            ),
            erradas AS (
                SELECT questao_id, resposta_dada, COUNT(*) AS n,
                       ROW_NUMBER() OVER (PARTITION BY questao_id ORDER BY COUNT(*) DESC, resposta_dada) AS ordem
                FROM primeiras WHERE correta = 0 GROUP BY questao_id, resposta_dada
            )
            SELECT q.id, q.banca, q.edicao, q.numero_prova, q.resposta_correta,
                   p.respostas, p.acertos, e.resposta_dada AS errada_mais_marcada, e.n AS vezes_errada
            FROM por_questao p
            JOIN questoes q ON q.id = p.questao_id AND q.arquivada_em IS NULL
            LEFT JOIN erradas e ON e.questao_id = p.questao_id AND e.ordem = 1
        """, ("pytest_%", minimo_respostas)).fetchall()
    suspeitas = []
    for linha in linhas:
        acerto = linha["acertos"] / linha["respostas"]
        maioria_errada = (linha["vezes_errada"] or 0) / linha["respostas"]
        # Menos de 30% de acerto, ou a mesma errada escolhida por metade ou mais.
        if acerto < 0.3 or maioria_errada >= 0.5:
            suspeitas.append({**dict(linha), "acerto": acerto, "maioria_errada": maioria_errada})
    suspeitas.sort(key=lambda s: (-s["maioria_errada"], s["acerto"]))
    return suspeitas[:limite]


def definir_prova_alvo(usuario_id, data_iso: str | None):
    """`data_iso`: 'YYYY-MM-DD' ou None pra limpar."""
    with get_conn() as conn:
        conn.execute(
            "UPDATE usuarios SET data_prova_alvo = ? WHERE id = ?",
            (data_iso, usuario_id),
        )


def atualizar_tema_usuario(usuario_id, tema: str):
    with get_conn() as conn:
        conn.execute("UPDATE usuarios SET tema = ? WHERE id = ?", (tema, usuario_id))


# Paleta do avatar e das pastas (DESIGN_TRIAGEM.md §2): dez famílias de oito
# tons, lidas do mesmo JSON que o front desenha — as duas listas não têm como
# divergir. O banco guarda a **chave** (`azul-3`), nunca o hex: cor vinda do
# cliente vira CSS na tela. Desde 2026-09-24 entram vermelho, laranja, amarelo,
# verde e azul (decisão do usuário); o que continua só da triagem são os tokens
# t1–t5 do front.
#
# As chaves de antes (`ameixa`, `ardosia`...) valem pela tabela `legado`, que as
# traduz para o tom mais próximo. É o que evita migrar o banco: uma migração
# rodaria no primeiro `init_db` — o da suíte local, que usa o banco de produção
# — e o front no ar ainda não conheceria as chaves novas.
with open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "src", "lib", "paleta.json"),
          encoding="utf-8") as _arquivo_paleta:
    PALETA = json.load(_arquivo_paleta)
CORES = frozenset(f"{f['chave']}-{i}" for f in PALETA["familias"] for i in range(1, len(f["tons"]) + 1))
COR_PERFIL_PADRAO = PALETA["padrao"]["perfil"]
COR_PASTA_PADRAO = PALETA["padrao"]["pasta"]


def normalizar_cor(cor, contexto: str) -> str:
    """A chave que vale: a nova, a antiga traduzida, ou o padrão do contexto
    ("perfil" ou "pasta")."""
    cor = PALETA["legado"][contexto].get(cor, cor)
    return cor if cor in CORES else PALETA["padrao"][contexto]


LIMITE_NOME = 40


def atualizar_perfil(usuario_id, nome: str | None, cor: str):
    """Nome vazio volta a NULL — a tela então mostra o e-mail de novo, em vez
    de um avatar em branco."""
    nome = (nome or "").strip()[:LIMITE_NOME] or None
    cor = normalizar_cor(cor, "perfil")
    with get_conn() as conn:
        conn.execute("UPDATE usuarios SET nome = ?, cor_perfil = ? WHERE id = ?", (nome, cor, usuario_id))
    return nome, cor


# As cores das pastas saem da mesma PALETA do avatar, lá em cima.
LIMITE_NOME_PASTA = 60
LIMITE_TEXTO_CARTAO = 2000


def _texto(valor, limite):
    return (valor or "").strip()[:limite]


def criar_pasta(*, usuario_id, nome, cor):
    nome = _texto(nome, LIMITE_NOME_PASTA) or "Sem nome"
    cor = normalizar_cor(cor, "pasta")
    with get_conn() as conn:
        c = conn.cursor()
        c.execute(
            "INSERT INTO pastas_cartoes (usuario_id, nome, cor, criada_em) VALUES (?, ?, ?, ?)",
            (usuario_id, nome, cor, agora_br()),
        )
        return c.lastrowid


def atualizar_pasta(pasta_id, *, usuario_id, nome, cor):
    """O `usuario_id` no WHERE é o que impede editar a pasta de outra pessoa
    mandando o id dela. Vale para todas as funções daqui."""
    nome = _texto(nome, LIMITE_NOME_PASTA) or "Sem nome"
    cor = normalizar_cor(cor, "pasta")
    with get_conn() as conn:
        conn.execute(
            "UPDATE pastas_cartoes SET nome = ?, cor = ? WHERE id = ? AND usuario_id = ?",
            (nome, cor, pasta_id, usuario_id),
        )


def excluir_pasta(pasta_id, *, usuario_id):
    """Leva junto os baralhos e os cartões (ON DELETE CASCADE). Quem chama tem
    de avisar disso na tela — é o mesmo perigo do `areas`."""
    with get_conn() as conn:
        conn.execute("DELETE FROM pastas_cartoes WHERE id = ? AND usuario_id = ?", (pasta_id, usuario_id))


def criar_baralho(*, usuario_id, pasta_id, nome):
    nome = _texto(nome, LIMITE_NOME_PASTA) or "Sem nome"
    with get_conn() as conn:
        dono = conn.execute(
            "SELECT 1 FROM pastas_cartoes WHERE id = ? AND usuario_id = ?", (pasta_id, usuario_id)
        ).fetchone()
        if dono is None:
            return None
        c = conn.cursor()
        c.execute(
            "INSERT INTO baralhos (usuario_id, pasta_id, nome, criado_em) VALUES (?, ?, ?, ?)",
            (usuario_id, pasta_id, nome, agora_br()),
        )
        return c.lastrowid


def atualizar_baralho(baralho_id, *, usuario_id, nome, pasta_id=None):
    nome = _texto(nome, LIMITE_NOME_PASTA) or "Sem nome"
    with get_conn() as conn:
        if pasta_id is not None:
            # Mover: a pasta de destino também tem de ser dela.
            destino = conn.execute(
                "SELECT 1 FROM pastas_cartoes WHERE id = ? AND usuario_id = ?", (pasta_id, usuario_id)
            ).fetchone()
            if destino is None:
                return
            conn.execute(
                "UPDATE baralhos SET nome = ?, pasta_id = ? WHERE id = ? AND usuario_id = ?",
                (nome, pasta_id, baralho_id, usuario_id),
            )
        else:
            conn.execute(
                "UPDATE baralhos SET nome = ? WHERE id = ? AND usuario_id = ?",
                (nome, baralho_id, usuario_id),
            )


def excluir_baralho(baralho_id, *, usuario_id):
    with get_conn() as conn:
        conn.execute("DELETE FROM baralhos WHERE id = ? AND usuario_id = ?", (baralho_id, usuario_id))


def listar_pastas(*, usuario_id):
    """As pastas com os baralhos dentro, cada baralho já com quantos cartões
    tem e quantos estão vencidos. Uma consulta por nível em vez de uma por
    baralho: a tela mostra tudo de uma vez."""
    with get_conn() as conn:
        pastas = conn.execute(
            "SELECT * FROM pastas_cartoes WHERE usuario_id = ? ORDER BY nome", (usuario_id,)
        ).fetchall()
        # Os estágios usam a mesma régua da Revisão de casos (21 dias =
        # consolidado, o corte "mature" do Anki). Repetido aqui como literal
        # porque `repeticao_espacada` importa o `db`, e não o contrário.
        baralhos = conn.execute("""
            SELECT b.id, b.pasta_id, b.nome, b.criado_em,
                   COUNT(c.id) AS cartoes,
                   COUNT(c.id) FILTER (
                       WHERE r.cartao_id IS NULL OR r.proxima_revisao <= ?
                   ) AS vencidos,
                   COUNT(c.id) FILTER (WHERE r.cartao_id IS NULL) AS novos,
                   COUNT(c.id) FILTER (
                       WHERE r.cartao_id IS NOT NULL AND r.intervalo_dias < 21
                   ) AS aprendendo,
                   COUNT(c.id) FILTER (
                       WHERE r.cartao_id IS NOT NULL AND r.intervalo_dias >= 21
                   ) AS consolidados
            FROM baralhos b
            LEFT JOIN cartoes c ON c.baralho_id = b.id
            LEFT JOIN revisao_cartao r ON r.cartao_id = c.id AND r.usuario_id = b.usuario_id
            WHERE b.usuario_id = ?
            GROUP BY b.id, b.pasta_id, b.nome, b.criado_em
            ORDER BY b.nome
        """, (agora_br(), usuario_id)).fetchall()
    por_pasta = {}
    for b in baralhos:
        por_pasta.setdefault(b["pasta_id"], []).append(dict(b))
    return [dict(p, baralhos=por_pasta.get(p["id"], [])) for p in pastas]


def obter_baralho(baralho_id, *, usuario_id):
    with get_conn() as conn:
        return conn.execute("""
            SELECT b.*, p.nome AS pasta, p.cor AS cor
            FROM baralhos b JOIN pastas_cartoes p ON p.id = b.pasta_id
            WHERE b.id = ? AND b.usuario_id = ?
        """, (baralho_id, usuario_id)).fetchone()


def listar_cartoes(baralho_id, *, usuario_id):
    with get_conn() as conn:
        return conn.execute("""
            SELECT c.*, r.proxima_revisao, r.repeticoes
            FROM cartoes c
            LEFT JOIN revisao_cartao r ON r.cartao_id = c.id AND r.usuario_id = c.usuario_id
            WHERE c.baralho_id = ? AND c.usuario_id = ?
            ORDER BY c.id
        """, (baralho_id, usuario_id)).fetchall()


def criar_cartao(*, usuario_id, baralho_id, frente, verso, questao_id=None):
    frente, verso = _texto(frente, LIMITE_TEXTO_CARTAO), _texto(verso, LIMITE_TEXTO_CARTAO)
    if not frente or not verso:
        return None
    with get_conn() as conn:
        dono = conn.execute(
            "SELECT 1 FROM baralhos WHERE id = ? AND usuario_id = ?", (baralho_id, usuario_id)
        ).fetchone()
        if dono is None:
            return None
        c = conn.cursor()
        c.execute(
            "INSERT INTO cartoes (usuario_id, baralho_id, frente, verso, criado_em, questao_id) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (usuario_id, baralho_id, frente, verso, agora_br(), questao_id),
        )
        return c.lastrowid


# Importar cartões: texto colado ou arquivo (CSV/TSV, o "Notas em texto
# simples" do Anki) e o pacote .apkg do Anki. O que chega é um arquivo
# qualquer, então os tetos são o que impede um upload de ocupar a memória de
# um servidor com 954 MB e sem swap — inclusive o arquivo que diz ser pequeno
# e descompacta em gigabytes.
LIMITE_IMPORTACAO_BYTES = 30 * 1024 * 1024
LIMITE_IMPORTACAO_CARTOES = 2000
_LIMITE_COLECAO_ANKI = 200 * 1024 * 1024
_SEPARADORES_ANKI = {"tab": "\t", "comma": ",", "semicolon": ";", "space": " ", "pipe": "|", "colon": ":"}
_CLOZE = re.compile(r"\{\{c\d+::(.*?)(?:::(.*?))?\}\}", re.S)


class ImportacaoInvalida(ValueError):
    """A mensagem vai direto para a tela."""


def ler_cartoes_importados(dados):
    """Bytes do arquivo (ou do texto colado) -> (pares (frente, verso), ignorados).

    Uma nota vira um cartão: o primeiro campo é a frente, o segundo o verso.
    Nota cloze ({{c1::…}}) vira frente com lacuna e verso com a resposta.
    Ignorada é a nota que fica sem frente ou sem verso — no Anki, quase sempre
    um campo que era só imagem, e cartão ainda não tem imagem.
    """
    if dados[:4] == b"PK\x03\x04":
        notas, html = _notas_do_apkg(dados), True
    else:
        try:
            texto = dados.decode("utf-8-sig")
        except UnicodeDecodeError:
            texto = dados.decode("cp1252", errors="replace")  # CSV salvo pelo Excel
        notas, html = _notas_do_texto(texto)
    pares, ignorados = [], 0
    for campos in notas:
        par = _par_do_cartao(campos, html)
        if par:
            pares.append(par)
        else:
            ignorados += 1
    if len(pares) > LIMITE_IMPORTACAO_CARTOES:
        raise ImportacaoInvalida(
            f"São {len(pares)} cartões; o limite por importação é {LIMITE_IMPORTACAO_CARTOES}. "
            "Divida em partes."
        )
    return pares, ignorados


def _notas_do_texto(texto):
    # Cabeçalho do export do Anki: "#separator:tab", "#html:true",
    # "#deck column:2"… As colunas de tipo, baralho, guid e tags saem da conta.
    separador, html, fora = None, False, set()
    linhas = texto.splitlines(keepends=True)
    inicio = 0
    for linha in linhas:
        if not (linha.startswith("#") and ":" in linha):
            break
        chave, valor = (s.strip() for s in linha[1:].split(":", 1))
        chave = chave.lower()
        if chave == "separator":
            separador = _SEPARADORES_ANKI.get(valor.lower(), valor[:1] or None)
        elif chave == "html":
            html = valor.lower() == "true"
        elif chave.endswith(" column") and valor.isdigit():
            fora.add(int(valor) - 1)
        inicio += 1
    corpo = "".join(linhas[inicio:])
    if separador is None:
        separador = next((s for s in ("\t", ";", ",") if s in corpo), None)
    if separador is None:
        raise ImportacaoInvalida("Separe frente e verso com tab, ponto e vírgula ou vírgula.")
    notas = []
    for linha in csv.reader(io.StringIO(corpo), delimiter=separador):
        campos = [c for i, c in enumerate(linha) if i not in fora]
        if any(c.strip() for c in campos):
            notas.append(campos)
            if len(notas) > LIMITE_IMPORTACAO_CARTOES * 2:
                break  # o teto de cartões avisa; não adianta ler o resto
    return notas, html


def _ler_com_teto(arquivo, teto):
    partes, total = [], 0
    while bloco := arquivo.read(1024 * 1024):
        total += len(bloco)
        if total > teto:
            raise ImportacaoInvalida("Esse baralho é grande demais para importar de uma vez.")
        partes.append(bloco)
    return b"".join(partes)


def _notas_do_apkg(dados):
    try:
        pacote = zipfile.ZipFile(io.BytesIO(dados))
        nomes = set(pacote.namelist())
        # Do Anki 2.1.50 em diante a coleção vem compactada com zstd
        # (`collection.anki21b`), e o `collection.anki2` que vai junto é só um
        # aviso de "atualize o Anki" — por isso ele é o último da fila.
        if "collection.anki21b" in nomes:
            with pacote.open("collection.anki21b") as f:
                banco = _ler_com_teto(zstandard.ZstdDecompressor().stream_reader(f), _LIMITE_COLECAO_ANKI)
        else:
            nome = next((n for n in ("collection.anki21", "collection.anki2") if n in nomes), None)
            if nome is None:
                raise ImportacaoInvalida("Esse .apkg não tem uma coleção do Anki dentro.")
            with pacote.open(nome) as f:
                banco = _ler_com_teto(f, _LIMITE_COLECAO_ANKI)
    except (zipfile.BadZipFile, zstandard.ZstdError, EOFError):
        raise ImportacaoInvalida("Não deu para abrir esse arquivo. Exporte de novo pelo Anki.")

    # Um SQLite que veio de fora: sem funções vindas do esquema, e com um
    # relógio — uma `notes` que fosse uma view recursiva prenderia o servidor.
    conn = sqlite3.connect(":memory:")
    try:
        conn.deserialize(banco)
        conn.execute("PRAGMA trusted_schema = OFF")
        prazo = time.monotonic() + 5
        conn.set_progress_handler(lambda: time.monotonic() > prazo, 10_000)
        linhas = conn.execute(
            "SELECT flds FROM notes ORDER BY id LIMIT ?", (LIMITE_IMPORTACAO_CARTOES * 2 + 1,)
        ).fetchall()
    except sqlite3.Error:
        raise ImportacaoInvalida("Não deu para ler esse arquivo. Exporte de novo pelo Anki.")
    finally:
        conn.close()
    return [str(flds or "").split("\x1f") for (flds,) in linhas]


def _limpar_html(s):
    s = re.sub(r"\[sound:[^\]]*\]", "", s)
    s = re.sub(r"<br\s*/?>|</(?:div|p|li|tr)>", "\n", s, flags=re.I)
    s = html_lib.unescape(re.sub(r"<[^>]*>", "", s))
    s = re.sub(r"[ \t\xa0]+", " ", s)
    return re.sub(r"\n\s*\n\s*", "\n\n", "\n".join(l.strip() for l in s.split("\n")))


def _par_do_cartao(campos, html):
    campos = [_limpar_html(c) if html else c for c in campos]
    frente = campos[0] if campos else ""
    if _CLOZE.search(frente):
        extra = campos[1].strip() if len(campos) > 1 else ""
        verso = _CLOZE.sub(lambda m: m.group(1), frente) + (f"\n\n{extra}" if extra else "")
        frente = _CLOZE.sub(lambda m: f"[{m.group(2) or '…'}]", frente)
    else:
        verso = campos[1] if len(campos) > 1 else ""
    frente, verso = _texto(frente, LIMITE_TEXTO_CARTAO), _texto(verso, LIMITE_TEXTO_CARTAO)
    return (frente, verso) if frente and verso else None


def importar_cartoes(*, usuario_id, baralho_id, pares):
    """Grava os pares num INSERT só — um por cartão seriam 2000 idas ao Neon.
    None se o baralho não é dela."""
    with get_conn() as conn:
        dono = conn.execute(
            "SELECT 1 FROM baralhos WHERE id = ? AND usuario_id = ?", (baralho_id, usuario_id)
        ).fetchone()
        if dono is None:
            return None
        conn.execute(
            "INSERT INTO cartoes (usuario_id, baralho_id, frente, verso, criado_em) "
            "SELECT ?, ?, f, v, ? FROM unnest(?::text[], ?::text[]) AS t(f, v)",
            (usuario_id, baralho_id, agora_br(), [f for f, _ in pares], [v for _, v in pares]),
        )
    return len(pares)


def atualizar_cartao(cartao_id, *, usuario_id, frente, verso):
    frente, verso = _texto(frente, LIMITE_TEXTO_CARTAO), _texto(verso, LIMITE_TEXTO_CARTAO)
    if not frente or not verso:
        return
    with get_conn() as conn:
        conn.execute(
            "UPDATE cartoes SET frente = ?, verso = ? WHERE id = ? AND usuario_id = ?",
            (frente, verso, cartao_id, usuario_id),
        )


def excluir_cartao(cartao_id, *, usuario_id):
    with get_conn() as conn:
        conn.execute("DELETE FROM cartoes WHERE id = ? AND usuario_id = ?", (cartao_id, usuario_id))


def cartoes_para_estudar(baralho_id, *, usuario_id, limite=40):
    """A fila do dia. `baralho_id=None` atravessa todos os baralhos — é o
    "estudar tudo", que evita abrir oito sessões quando oito baralhos vencem.

    Um cartão sem linha em `revisao_cartao` é novo, e novo conta como vencido:
    senão um baralho recém-escrito não teria o que estudar.

    **A ordem do SELECT é por vencimento e a embaralhada vem depois**, no
    Python: o `LIMIT` precisa pegar os mais atrasados, mas apresentar sempre na
    mesma sequência ensina a ordem em vez do conteúdo.
    """
    condicao = "c.baralho_id = ? AND c.usuario_id = ?"
    params = [baralho_id, usuario_id]
    if baralho_id is None:
        condicao = "c.usuario_id = ?"
        params = [usuario_id]
    with get_conn() as conn:
        linhas = conn.execute(f"""
            SELECT c.id, c.frente, c.verso, r.proxima_revisao,
                   b.nome AS baralho, b.id AS baralho_id, p.cor AS cor
            FROM cartoes c
            JOIN baralhos b ON b.id = c.baralho_id
            JOIN pastas_cartoes p ON p.id = b.pasta_id
            LEFT JOIN revisao_cartao r ON r.cartao_id = c.id AND r.usuario_id = c.usuario_id
            WHERE {condicao}
              AND (r.cartao_id IS NULL OR r.proxima_revisao <= ?)
            ORDER BY r.proxima_revisao NULLS LAST, c.id
            LIMIT ?
        """, params + [agora_br(), limite]).fetchall()
    linhas = list(linhas)
    random.shuffle(linhas)
    return linhas


def desfazer_revisao_cartao(cartao_id, *, usuario_id):
    """Desfaz a última nota dada a um cartão.

    É para isto que o `revisao_cartao_eventos` existe desde o primeiro dia: o
    estado ANTERIOR está no `*_depois` do evento anterior. Apaga o último
    evento e restaura a partir do que sobrou; sem evento nenhum antes, o cartão
    volta a ser novo (a linha de agendamento some).

    Devolve True se havia o que desfazer. Com atalho de 1 a 4, apertar a tecla
    errada é questão de tempo — sem isto, a nota errada fica.
    """
    with get_conn() as conn:
        ultimo = conn.execute("""
            SELECT id FROM revisao_cartao_eventos
            WHERE cartao_id = ? AND usuario_id = ?
            ORDER BY registrado_em DESC, id DESC LIMIT 1
        """, (cartao_id, usuario_id)).fetchone()
        if ultimo is None:
            return False
        conn.execute("DELETE FROM revisao_cartao_eventos WHERE id = ?", (ultimo["id"],))
        anterior = conn.execute("""
            SELECT facilidade_depois, intervalo_depois, repeticoes_depois, proxima_revisao
            FROM revisao_cartao_eventos
            WHERE cartao_id = ? AND usuario_id = ?
            ORDER BY registrado_em DESC, id DESC LIMIT 1
        """, (cartao_id, usuario_id)).fetchone()
        if anterior is None:
            conn.execute(
                "DELETE FROM revisao_cartao WHERE cartao_id = ? AND usuario_id = ?",
                (cartao_id, usuario_id),
            )
        else:
            conn.execute("""
                UPDATE revisao_cartao
                SET facilidade = ?, intervalo_dias = ?, repeticoes = ?, proxima_revisao = ?
                WHERE cartao_id = ? AND usuario_id = ?
            """, (
                anterior["facilidade_depois"], anterior["intervalo_depois"],
                anterior["repeticoes_depois"], anterior["proxima_revisao"],
                cartao_id, usuario_id,
            ))
        return True


def estado_revisao_cartao(cartao_id, *, usuario_id):
    with get_conn() as conn:
        return conn.execute(
            "SELECT * FROM revisao_cartao WHERE cartao_id = ? AND usuario_id = ?",
            (cartao_id, usuario_id),
        ).fetchone()


def gravar_revisao_cartao(cartao_id, *, usuario_id, qualidade, estado_antes, estado_depois, agora):
    """Grava o estado novo e o evento na mesma transação. Quem calcula o
    estado é o `repeticao_espacada` — esta função só escreve."""
    with get_conn() as conn:
        dono = conn.execute(
            "SELECT 1 FROM cartoes WHERE id = ? AND usuario_id = ?", (cartao_id, usuario_id)
        ).fetchone()
        if dono is None:
            return False
        conn.execute("""
            INSERT INTO revisao_cartao
                (usuario_id, cartao_id, facilidade, intervalo_dias, repeticoes, proxima_revisao)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (usuario_id, cartao_id) DO UPDATE SET
                facilidade = excluded.facilidade,
                intervalo_dias = excluded.intervalo_dias,
                repeticoes = excluded.repeticoes,
                proxima_revisao = excluded.proxima_revisao
        """, (
            usuario_id, cartao_id, estado_depois["facilidade"], estado_depois["intervalo_dias"],
            estado_depois["repeticoes"], estado_depois["proxima_revisao"],
        ))
        conn.execute("""
            INSERT INTO revisao_cartao_eventos
                (usuario_id, cartao_id, qualidade, intervalo_antes, facilidade_depois,
                 intervalo_depois, repeticoes_depois, proxima_revisao, registrado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            usuario_id, cartao_id, qualidade,
            estado_antes["intervalo_dias"] if estado_antes else None,
            estado_depois["facilidade"], estado_depois["intervalo_dias"],
            estado_depois["repeticoes"], estado_depois["proxima_revisao"], agora,
        ))
        return True


def contar_cartoes_vencidos(*, usuario_id):
    """Quantos cartões esperam hoje, somando todos os baralhos — o número que
    a aba mostra."""
    with get_conn() as conn:
        row = conn.execute("""
            SELECT COUNT(*) AS n FROM cartoes c
            LEFT JOIN revisao_cartao r ON r.cartao_id = c.id AND r.usuario_id = c.usuario_id
            WHERE c.usuario_id = ? AND (r.cartao_id IS NULL OR r.proxima_revisao <= ?)
        """, (usuario_id, agora_br())).fetchone()
    return row["n"]


# Tipos aceitos na foto de perfil. **SVG fica de fora de propósito**: é XML
# com script dentro, e serví-lo do nosso domínio seria executar código de
# terceiro na origem da aluna.
FOTO_MIMES = {
    # Assinatura de cada formato, conferida contra os primeiros bytes do
    # arquivo: o tipo declarado pelo cliente não prova nada.
    "image/jpeg": bytes.fromhex("ffd8ff"),
    "image/png": bytes.fromhex("89504e47"),
    "image/webp": b"RIFF",
}
FOTO_MAX_BYTES = 200 * 1024


def definir_foto_perfil(usuario_id, imagem: bytes, mime: str) -> str:
    """Guarda a foto e devolve a versão — os 12 primeiros dígitos do sha256 do
    conteúdo. A versão vai na URL que o navegador pede, então trocar a foto
    troca a URL e a nova aparece na hora, sem esperar cache vencer."""
    versao = hashlib.sha256(imagem).hexdigest()[:12]
    with get_conn() as conn:
        conn.execute("""
            INSERT INTO fotos_perfil (usuario_id, imagem, mime) VALUES (?, ?, ?)
            ON CONFLICT (usuario_id) DO UPDATE SET imagem = excluded.imagem, mime = excluded.mime
        """, (usuario_id, psycopg2.Binary(imagem), mime))
        conn.execute("UPDATE usuarios SET foto_versao = ? WHERE id = ?", (versao, usuario_id))
    return versao


def remover_foto_perfil(usuario_id):
    with get_conn() as conn:
        conn.execute("DELETE FROM fotos_perfil WHERE usuario_id = ?", (usuario_id,))
        conn.execute("UPDATE usuarios SET foto_versao = NULL WHERE id = ?", (usuario_id,))


def obter_foto_perfil(usuario_id):
    with get_conn() as conn:
        return conn.execute(
            "SELECT imagem, mime FROM fotos_perfil WHERE usuario_id = ?", (usuario_id,)
        ).fetchone()


def obter_brincadeira(usuario_id):
    """Roteiro da brincadeira desta conta, ou None — a resposta de toda conta
    menos uma. O dono no WHERE é o que impede o texto de chegar a outro
    navegador."""
    with get_conn() as conn:
        linha = conn.execute(
            "SELECT roteiro, reprise FROM brincadeiras WHERE usuario_id = ?", (usuario_id,)
        ).fetchone()
    return dict(linha) if linha else None


def gravar_brincadeira(usuario_id, roteiro, reprise):
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO brincadeiras (usuario_id, roteiro, reprise) VALUES (?, ?, ?)
            ON CONFLICT (usuario_id) DO UPDATE
                SET roteiro = EXCLUDED.roteiro, reprise = EXCLUDED.reprise
            """,
            (usuario_id, json.dumps(roteiro, ensure_ascii=False), json.dumps(reprise, ensure_ascii=False)),
        )


def marcar_novidades_vistas(usuario_id, id_entrada: str):
    with get_conn() as conn:
        conn.execute("UPDATE usuarios SET novidades_vistas = ? WHERE id = ?", (id_entrada, usuario_id))


def atualizar_meta_revisao(usuario_id, meta: int):
    with get_conn() as conn:
        conn.execute("UPDATE usuarios SET meta_revisao_diaria = ? WHERE id = ?", (meta, usuario_id))


def marcar_questao(usuario_id, questao_id):
    with get_conn() as conn:
        conn.execute("""
            INSERT INTO questoes_marcadas (usuario_id, questao_id, criada_em)
            VALUES (?, ?, ?)
            ON CONFLICT (usuario_id, questao_id) DO NOTHING
        """, (usuario_id, questao_id, agora_br().isoformat()))


def desmarcar_questao(usuario_id, questao_id):
    with get_conn() as conn:
        conn.execute(
            "DELETE FROM questoes_marcadas WHERE usuario_id = ? AND questao_id = ?",
            (usuario_id, questao_id),
        )


# Partes de uma questão que o aluno pode apontar ao relatar um erro. São
# fixas de propósito: cada uma diz onde mexer, e é isso que torna a
# correção dirigida em vez de uma releitura da questão inteira.
PARTES_RELATO = ("Enunciado", "Alternativas", "Gabarito", "Explicação", "Imagem", "Outro")


def relatar_erro_questao(usuario_id, questao_id, parte, comentario=None):
    """Registra um relato de erro numa questão. `parte` precisa estar em
    PARTES_RELATO. Devolve o id do relato."""
    if parte not in PARTES_RELATO:
        raise ValueError(f"Parte inválida: {parte!r}")
    comentario = (comentario or "").strip() or None
    with get_conn() as conn:
        return conn.execute("""
            INSERT INTO relatos_questao (questao_id, usuario_id, parte, comentario, criado_em)
            VALUES (?, ?, ?, ?, ?)
            RETURNING id
        """, (questao_id, usuario_id, parte, comentario, agora_br())).fetchone()["id"]


LIMITE_ERROS_FRONT_POR_HORA = 30


def registrar_erro_front(*, usuario_id, mensagem, pilha=None, url=None, agente=None):
    """Guarda um erro do app das alunas. Devolve False quando a conta já mandou
    `LIMITE_ERROS_FRONT_POR_HORA` erros na última hora: um laço de erro num
    celular não pode encher a tabela. Apaga o que passou de 30 dias."""
    agora = agora_br()
    with get_conn() as conn:
        recentes = conn.execute(
            "SELECT COUNT(*) AS n FROM erros_front WHERE usuario_id = ? AND criado_em > ?",
            (usuario_id, agora - datetime.timedelta(hours=1)),
        ).fetchone()["n"]
        if recentes >= LIMITE_ERROS_FRONT_POR_HORA:
            return False
        conn.execute(
            "INSERT INTO erros_front (usuario_id, mensagem, pilha, url, agente, criado_em) VALUES (?, ?, ?, ?, ?, ?)",
            (usuario_id, _texto(mensagem, 500) or "Erro sem mensagem", _texto(pilha, 4000) or None,
             _texto(url, 300) or None, _texto(agente, 300) or None, agora),
        )
        conn.execute("DELETE FROM erros_front WHERE criado_em < ?", (agora - datetime.timedelta(days=30),))
    return True


def erros_front_recentes(*, dias=7, limite=50):
    """Os erros do app nos últimos `dias`, agrupados pela mensagem: quantas
    vezes, em quantas contas, a última vez, a última tela e a pilha mais recente."""
    with get_conn() as conn:
        return conn.execute("""
            SELECT e.mensagem, COUNT(*) AS vezes, COUNT(DISTINCT e.usuario_id) AS contas,
                   MAX(e.criado_em) AS ultima,
                   (ARRAY_AGG(e.url ORDER BY e.criado_em DESC))[1] AS url,
                   (ARRAY_AGG(e.pilha ORDER BY e.criado_em DESC))[1] AS pilha,
                   (ARRAY_AGG(e.agente ORDER BY e.criado_em DESC))[1] AS agente
            FROM erros_front e
            WHERE e.criado_em >= ?
            GROUP BY e.mensagem
            ORDER BY ultima DESC
            LIMIT ?
        """, (agora_br() - datetime.timedelta(days=dias), limite)).fetchall()


def metricas_uso(*, dias=30, excluir_testes=True):
    """O que o dono precisa para decidir: quem estuda, quanto, com o quê, e quem
    sumiu (tela "Uso da plataforma" do admin). Estudo é o mesmo da ofensiva:
    resposta (Praticar e Simulado), caso avaliado na Revisão e cartão avaliado.
    As contas `pytest_*` dos testes ficam de fora, menos quando o teste pede."""
    agora = agora_br()
    desde = agora - datetime.timedelta(days=dias)
    semana = agora - datetime.timedelta(days=7)
    sem_testes = "u.email NOT LIKE ?" if excluir_testes else "? IS NOT NULL"
    atividade = """
        SELECT usuario_id, respondida_em::timestamp AS momento, 'resposta' AS tipo FROM respostas
        UNION ALL
        SELECT usuario_id, registrado_em, 'revisao' FROM revisao_eventos WHERE origem = 'revisao'
        UNION ALL
        SELECT usuario_id, registrado_em, 'cartao' FROM revisao_cartao_eventos
    """
    with get_conn() as conn:
        por_conta = conn.execute(f"""
            WITH atividade AS ({atividade})
            SELECT u.id, u.email, u.nome, u.criado_em, u.email_confirmado_em IS NOT NULL AS confirmada,
                   MAX(a.momento) AS ultima_atividade,
                   COUNT(DISTINCT a.momento::date) FILTER (WHERE a.momento >= ?) AS dias_ativos,
                   COUNT(*) FILTER (WHERE a.tipo = 'resposta' AND a.momento >= ?) AS respostas,
                   COUNT(*) FILTER (WHERE a.tipo = 'revisao' AND a.momento >= ?) AS revisoes,
                   COUNT(*) FILTER (WHERE a.tipo = 'cartao' AND a.momento >= ?) AS cartoes
            FROM usuarios u
            LEFT JOIN atividade a ON a.usuario_id = u.id
            WHERE {sem_testes}
            GROUP BY u.id
            ORDER BY MAX(a.momento) DESC NULLS LAST, u.id
        """, (desde, desde, desde, desde, "pytest_%")).fetchall()
        ids = [c["id"] for c in por_conta] or [0]
        marcadores = ", ".join("?" * len(ids))
        ativas_por_dia = conn.execute(f"""
            WITH atividade AS ({atividade})
            SELECT momento::date AS dia, COUNT(DISTINCT usuario_id) AS ativas
            FROM atividade WHERE momento >= ? AND usuario_id IN ({marcadores})
            GROUP BY 1 ORDER BY 1
        """, [datetime.datetime.combine(agora.date() - datetime.timedelta(days=13), datetime.time.min)] + ids).fetchall()
        simulados = conn.execute(
            f"SELECT COUNT(*) AS n FROM simulados WHERE finalizado_em IS NOT NULL "
            f"AND finalizado_em::timestamp >= ? AND usuario_id IN ({marcadores})", [semana] + ids,
        ).fetchone()["n"]
        cartoes_criados = conn.execute(
            f"SELECT COUNT(*) AS n FROM cartoes WHERE criado_em >= ? AND usuario_id IN ({marcadores})",
            [semana] + ids,
        ).fetchone()["n"]
        relatos = conn.execute(
            f"SELECT COUNT(*) AS n FROM relatos_questao WHERE criado_em >= ? AND usuario_id IN ({marcadores})",
            [semana] + ids,
        ).fetchone()["n"]
    contas = [dict(c) for c in por_conta]
    ativa = lambda c, d: c["ultima_atividade"] is not None and c["ultima_atividade"] >= agora - datetime.timedelta(days=d)  # noqa: E731
    return {
        "contas": {
            "total": len(contas),
            "confirmadas": sum(1 for c in contas if c["confirmada"]),
            "novas_7d": sum(1 for c in contas if c["criado_em"] and datetime.datetime.fromisoformat(c["criado_em"]) >= semana),
        },
        "ativas": {"hoje": sum(1 for c in contas if c["ultima_atividade"] and c["ultima_atividade"].date() == agora.date()),
                   "7d": sum(1 for c in contas if ativa(c, 7)), "30d": sum(1 for c in contas if ativa(c, 30))},
        "ativas_por_dia": [dict(d) for d in ativas_por_dia],
        "semana": {"simulados": simulados, "cartoes_criados": cartoes_criados, "relatos": relatos},
        "por_conta": contas,
    }


def listar_relatos(*, pendentes=True, limite=200):
    """Relatos com os dados da questão, mais recentes primeiro."""
    filtro = "WHERE r.resolvido_em IS NULL" if pendentes else ""
    with get_conn() as conn:
        return conn.execute(f"""
            SELECT r.id, r.questao_id, r.parte, r.comentario, r.criado_em, r.resolvido_em,
                   u.email AS usuario, q.banca, q.edicao, q.numero_prova,
                   substr(q.enunciado, 1, 90) AS trecho,
                   q.enunciado, q.alternativas, q.resposta_correta, q.explicacao,
                   (q.imagem IS NOT NULL) AS tem_imagem
            FROM relatos_questao r
            JOIN usuarios u ON u.id = r.usuario_id
            JOIN questoes q ON q.id = r.questao_id
            {filtro}
            ORDER BY r.criado_em DESC
            LIMIT ?
        """, (limite,)).fetchall()


def contar_relatos_pendentes():
    with get_conn() as conn:
        return conn.execute(
            "SELECT COUNT(*) AS n FROM relatos_questao WHERE resolvido_em IS NULL"
        ).fetchone()["n"]


def resolver_relato(relato_id, *, admin=None) -> bool:
    """Marca o relato como resolvido; a aluna é avisada no próximo acesso.
    Devolve False se ele não existe ou já estava resolvido. Com `admin`
    (o dict do router), a auditoria entra na mesma transação."""
    agora = agora_br()
    with get_conn() as conn:
        relato = conn.execute(
            """
            UPDATE relatos_questao SET resolvido_em = ?
            WHERE id = ? AND resolvido_em IS NULL
            RETURNING questao_id, parte
            """,
            (agora, relato_id),
        ).fetchone()
        if relato is None:
            return False
        if admin is not None:
            registrar_acao_admin(
                usuario_id=admin["id"], email=admin["email"], acao="resolver_relato", alvo=relato_id,
                antes={"resolvido_em": None}, depois={**dict(relato), "resolvido_em": agora},
                ip=admin["ip"], conn=conn,
            )
    return True


def relatos_resolvidos_a_avisar(usuario_id):
    """Relatos deste aluno já resolvidos e que ele ainda não viu."""
    with get_conn() as conn:
        return conn.execute("""
            SELECT r.id, r.questao_id, r.parte, q.banca, q.ano, q.edicao, q.numero_prova
            FROM relatos_questao r
            JOIN questoes q ON q.id = r.questao_id
            WHERE r.usuario_id = ? AND r.resolvido_em IS NOT NULL AND r.avisado_em IS NULL
            ORDER BY r.resolvido_em
        """, (usuario_id,)).fetchall()


def marcar_relatos_avisados(usuario_id):
    """Marca como vistos os relatos resolvidos deste aluno. Por usuário, e não
    por id, para o aviso não reaparecer se dois relatos forem resolvidos entre
    a leitura e o clique."""
    with get_conn() as conn:
        conn.execute("""
            UPDATE relatos_questao SET avisado_em = ?
            WHERE usuario_id = ? AND resolvido_em IS NOT NULL AND avisado_em IS NULL
        """, (agora_br(), usuario_id))


def questao_esta_marcada(usuario_id, questao_id):
    with get_conn() as conn:
        row = conn.execute(
            "SELECT 1 FROM questoes_marcadas WHERE usuario_id = ? AND questao_id = ?",
            (usuario_id, questao_id),
        ).fetchone()
        return row is not None


def resumo_questoes_marcadas(*, usuario_id):
    """O que a lista de marcadas mostra: enunciado e classificação, **sem**
    gabarito, alternativas nem explicação.

    Não é economia de bytes, é a mesma decisão do teto diário: o conteúdo que
    levou meses para existir sai por um caminho só, o `/praticar/sessao`. Se
    esta lista devolvesse as questões inteiras, marcar 1074 questões (os ids
    são sequenciais) e pedir a lista uma vez levaria o banco inteiro.
    """
    with get_conn() as conn:
        return conn.execute("""
            SELECT q.id, q.enunciado, q.banca, q.ano, q.tipo_pergunta,
                   (q.imagem IS NOT NULL) AS tem_imagem,
                   a.nome AS area, e.nome AS especialidade, s.nome AS tema,
                   m.criada_em AS marcada_em
            FROM questoes_marcadas m
            JOIN questoes q ON q.id = m.questao_id
            JOIN areas a ON a.id = q.area_id
            LEFT JOIN especialidades e ON e.id = q.especialidade_id
            LEFT JOIN subtopicos s ON s.id = q.subtopico_id
            WHERE m.usuario_id = ? AND q.arquivada_em IS NULL
            ORDER BY m.criada_em DESC
        """, (usuario_id,)).fetchall()


def listar_questoes_marcadas(*, usuario_id):
    with get_conn() as conn:
        return conn.execute("""
            SELECT q.*, a.nome AS area, e.nome AS especialidade
            FROM questoes_marcadas m
            JOIN questoes q ON q.id = m.questao_id
            JOIN areas a ON a.id = q.area_id
            LEFT JOIN especialidades e ON e.id = q.especialidade_id
            WHERE m.usuario_id = ? AND q.arquivada_em IS NULL
            ORDER BY m.criada_em DESC
        """, (usuario_id,)).fetchall()


# Primeira resposta do aluno a cada questão: a base do domínio no Painel. A mesma
# questão respondida de novo mede se ele lembra dela, não se domina o assunto, e
# isso quem acompanha é a Revisão (repeticao_espacada.evolucao_memoria). `pontos`
# é o que a resposta vale no domínio: o acerto marcado como chute vale meio, porque
# o aluno não sabia (na Revisão, ele já volta mais cedo, com qualidade 3).
_PRIMEIRAS_TENTATIVAS = """
    SELECT DISTINCT ON (questao_id) id, questao_id, respondida_em,
           CASE WHEN correta = 1 AND confianca = 'chute' THEN 0.5 ELSE correta END AS pontos
    FROM respostas WHERE usuario_id = ?
    ORDER BY questao_id, id
"""


def evolucao_diaria(*, usuario_id):
    """Questões novas e % de acerto por dia (para gráfico de evolução)."""
    with get_conn() as conn:
        return conn.execute(f"""
            SELECT substr(respondida_em, 1, 10) AS dia,
                   COUNT(*) AS total,
                   SUM(pontos) AS acertos,
                   ROUND(100.0 * SUM(pontos) / COUNT(*), 1) AS pct_acerto
            FROM ({_PRIMEIRAS_TENTATIVAS}) r
            GROUP BY dia
            ORDER BY dia ASC
        """, (usuario_id,)).fetchall()


def desempenho_dashboard_combinado(*, usuario_id):
    """Substitui as antigas desempenho_por_area + desempenho_por_banca +
    desempenho_por_banca_e_area + contar_respostas_sem_banca — mesmas 4
    queries de sempre, mas embrulhadas em subqueries jsonb_agg dentro de
    um único SELECT, pra viajarem num só round-trip ao Postgres em vez
    de 4 sequenciais (era o gargalo que sobrava depois do cache: toda
    vez que o cache expira, o Dashboard pagava 4x a latência de rede até
    o Neon, uma atrás da outra). Contam só a primeira resposta a cada
    questão, com o chute valendo meio (_PRIMEIRAS_TENTATIVAS)."""
    with get_conn() as conn:
        row = conn.execute(f"""
            WITH r AS ({_PRIMEIRAS_TENTATIVAS})
            SELECT
              (SELECT jsonb_agg(t) FROM (
                  SELECT a.id AS area_id, a.nome AS area,
                         COUNT(r.id) AS total,
                         SUM(r.pontos) AS acertos,
                         COUNT(*) FILTER (WHERE r.pontos = 0.5) AS acertos_no_chute,
                         ROUND(100.0 * SUM(r.pontos) / COUNT(r.id), 1) AS pct_acerto
                  FROM r
                  JOIN questoes q ON q.id = r.questao_id
                  JOIN areas a ON a.id = q.area_id
                  GROUP BY a.id, a.nome
                  ORDER BY pct_acerto ASC
              ) t) AS por_area,
              (SELECT jsonb_agg(t) FROM (
                  SELECT q.banca AS banca,
                         COUNT(r.id) AS total,
                         SUM(r.pontos) AS acertos,
                         ROUND(100.0 * SUM(r.pontos) / COUNT(r.id), 1) AS pct_acerto
                  FROM r
                  JOIN questoes q ON q.id = r.questao_id
                  WHERE q.banca IS NOT NULL AND TRIM(q.banca) != ''
                  GROUP BY q.banca
                  ORDER BY pct_acerto ASC
              ) t) AS por_banca,
              (SELECT jsonb_agg(t) FROM (
                  SELECT q.banca AS banca, a.nome AS area,
                         COUNT(r.id) AS total,
                         SUM(r.pontos) AS acertos,
                         ROUND(100.0 * SUM(r.pontos) / COUNT(r.id), 1) AS pct_acerto
                  FROM r
                  JOIN questoes q ON q.id = r.questao_id
                  JOIN areas a ON a.id = q.area_id
                  WHERE q.banca IS NOT NULL AND TRIM(q.banca) != ''
                  GROUP BY q.banca, a.nome
                  ORDER BY q.banca, a.nome
              ) t) AS por_banca_area,
              (SELECT COUNT(*)
                  FROM r
                  JOIN questoes q ON q.id = r.questao_id
                  WHERE (q.banca IS NULL OR TRIM(q.banca) = '')
              ) AS sem_banca
        """, (usuario_id,)).fetchone()
        return {
            "por_area": row["por_area"] or [],
            "por_banca": row["por_banca"] or [],
            "por_banca_area": row["por_banca_area"] or [],
            "sem_banca": row["sem_banca"] or 0,
        }


# ---------------------------------------------------------------------------
# Prioridades de estudo: onde o aluno ganha mais pontos
# ---------------------------------------------------------------------------

# Cadernos que dão o peso de cada tema na prova: os do INEP, alvo da plataforma.
BANCAS_INEP = ("REVALIDA", "ENAMED")

# Respostas "emprestadas" do nível de cima na estimativa de domínio. Com menos
# respostas próprias que isso, o tema fica mais perto da especialidade do que do
# próprio resultado. O mesmo 5 da amostra mínima do Painel.
PESO_ESTIMATIVA = 5


def estimar_dominio(acertos, total, referencia, peso=PESO_ESTIMATIVA):
    """Acerto ajustado de um grupo, de 0 a 1: começa na referência do nível de
    cima e se aproxima do resultado próprio conforme as respostas chegam."""
    return (acertos + peso * referencia) / (total + peso)


def _dominio_dos_temas(tentativas, temas):
    """(tema, domínio estimado de 0 a 1, acertos, respondidas) para cada tema,
    com as mesmas entradas de priorizar_temas. Cada nível parte do de cima:
    geral -> área -> especialidade -> tema."""
    contagem = {}  # (nível, id) -> [acertos, respondidas]
    for t in tentativas:
        for chave in (("area", t["area_id"]), ("especialidade", t["especialidade_id"]), ("tema", t["subtopico_id"])):
            grupo = contagem.setdefault(chave, [0, 0])
            grupo[0] += float(t["pontos"])
            grupo[1] += 1
    geral = sum(float(t["pontos"]) for t in tentativas) / len(tentativas)
    for tema in temas:
        dominio = geral
        for chave in (("area", tema["area_id"]), ("especialidade", tema["especialidade_id"]),
                      ("tema", tema["subtopico_id"])):
            dominio = estimar_dominio(*contagem.get(chave, (0, 0)), dominio)
        acertos, respondidas = contagem.get(("tema", tema["subtopico_id"]), (0, 0))
        yield tema, dominio, acertos, respondidas


def priorizar_temas(tentativas, temas, questoes_provas, limite=3):
    """Os `limite` temas com mais pontos a ganhar: fração da prova que o tema
    ocupa × o que falta de domínio estimado. Pura, para testar sem banco.

    tentativas: primeiras respostas (area_id, especialidade_id, subtopico_id e
        pontos: 1 no acerto, 0,5 no acerto no chute, 0 no erro).
    temas: temas que caem nos cadernos, com subtopico_id, especialidade_id,
        area_id e questoes_provas; os demais campos seguem para o resultado.
    questoes_provas: total de questões de caderno, a base da fração.
    """
    if not tentativas or not questoes_provas:
        return []
    candidatos = []
    for tema, dominio, acertos, respondidas in _dominio_dos_temas(tentativas, temas):
        fracao = tema["questoes_provas"] / questoes_provas
        candidatos.append((fracao * (1 - dominio), {
            **tema,
            "respondidas": respondidas,
            "acertos": acertos,
            "dominio_estimado": round(100 * dominio, 1),
            "peso_prova": round(100 * fracao, 1),
        }))
    candidatos.sort(key=lambda c: -c[0])
    return [dados for _, dados in candidatos[:limite]]


# Questões de uma prova do INEP (o Revalida tem 100): a variação de uma prova só
# entra na faixa da nota projetada.
QUESTOES_PROVA_INEP = 100


def projetar_nota(tentativas, temas):
    """Nota esperada numa prova do INEP, em %: o domínio estimado de cada tema
    (_dominio_dos_temas) pesado pelas questões de caderno que ele tem. A faixa
    (95%) soma a incerteza das respostas do aluno à variação de uma prova de 100
    questões, que sozinha dá uns 10 pontos para cada lado. Pura; None sem
    respostas."""
    peso_total = sum(tema["questoes_provas"] for tema in temas)
    if not tentativas or not peso_total:
        return None
    nota = sum(tema["questoes_provas"] * dominio for tema, dominio, _, _ in _dominio_dos_temas(tentativas, temas))
    nota /= peso_total
    # Quanto da prova cai em temas que ela já respondeu. Nos outros, o domínio vem da
    # especialidade, da área ou do geral: é o que a tela precisa dizer junto da nota.
    com_resposta = sum(
        tema["questoes_provas"] for tema, _, _, respondidas in _dominio_dos_temas(tentativas, temas) if respondidas
    )
    # ponytail: margem binomial com todas as respostas; se elas se concentram em
    # poucos temas, sai um pouco estreita. Bootstrap das respostas, se importar.
    margem = 1.96 * math.sqrt(nota * (1 - nota) * (1 / len(tentativas) + 1 / QUESTOES_PROVA_INEP))
    return {
        "nota": round(100 * nota, 1),
        "minimo": round(100 * max(0.0, nota - margem), 1),
        "maximo": round(100 * min(1.0, nota + margem), 1),
        "respondidas": len(tentativas),
        "cobertura": round(100 * com_resposta / peso_total),
    }


def _tentativas_e_temas_inep(conn, usuario_id):
    """Base de prioridades_estudo e nota_projetada: as primeiras respostas do
    aluno e os temas que caem nos cadernos do INEP, com quantas questões de
    caderno cada um tem. Sem respostas, nem consulta os temas."""
    tentativas = conn.execute(f"""
        SELECT q.area_id, q.especialidade_id, q.subtopico_id, r.pontos
        FROM ({_PRIMEIRAS_TENTATIVAS}) r JOIN questoes q ON q.id = r.questao_id
    """, (usuario_id,)).fetchall()
    if not tentativas:
        return [], []
    bancas = ", ".join(["?"] * len(BANCAS_INEP))
    temas = conn.execute(f"""
        SELECT s.id AS subtopico_id, s.nome AS tema, s.especialidade_id, e.nome AS especialidade,
               s.area_id, a.nome AS area, COUNT(*) AS questoes_provas,
               COUNT(DISTINCT qp.banca || ' ' || qp.edicao) AS provas,
               (SELECT COUNT(*) FROM questoes q2 WHERE q2.subtopico_id = s.id AND q2.arquivada_em IS NULL) AS questoes_banco
        FROM questoes_provas qp
        JOIN questoes q ON q.id = qp.questao_id
        JOIN subtopicos s ON s.id = q.subtopico_id
        JOIN especialidades e ON e.id = s.especialidade_id
        JOIN areas a ON a.id = s.area_id
        WHERE qp.banca IN ({bancas}) AND q.arquivada_em IS NULL
        GROUP BY s.id, e.nome, a.nome
        ORDER BY questoes_provas DESC, s.nome
    """, BANCAS_INEP).fetchall()
    return tentativas, temas


def prioridades_estudo(*, usuario_id, limite=3):
    """Temas prioritários do aluno (priorizar_temas), com o que o Painel precisa
    para mostrar o motivo e abrir o Praticar já filtrado."""
    with get_conn() as conn:
        tentativas, temas = _tentativas_e_temas_inep(conn, usuario_id)
        if not tentativas:
            return []
        bancas = ", ".join(["?"] * len(BANCAS_INEP))
        totais = conn.execute(f"""
            SELECT COUNT(*) AS questoes, COUNT(DISTINCT qp.banca || ' ' || qp.edicao) AS provas
            FROM questoes_provas qp JOIN questoes q ON q.id = qp.questao_id
            WHERE qp.banca IN ({bancas}) AND q.arquivada_em IS NULL
        """, BANCAS_INEP).fetchone()
    prioridades = priorizar_temas(tentativas, temas, totais["questoes"], limite)
    return [{**p, "total_provas": totais["provas"]} for p in prioridades]


def nota_projetada(*, usuario_id):
    """Nota projetada do aluno numa prova do INEP (projetar_nota)."""
    with get_conn() as conn:
        tentativas, temas = _tentativas_e_temas_inep(conn, usuario_id)
    return projetar_nota(tentativas, temas)


def _inicio_da_semana(agora=None):
    """Segunda-feira 00:00 desta semana, o começo do ciclo do Painel."""
    dia = (agora or agora_br()).replace(hour=0, minute=0, second=0, microsecond=0)
    return dia - datetime.timedelta(days=dia.weekday())


def progresso_semana(*, usuario_id, limite=4):
    """O antes e o depois dos temas praticados desde segunda-feira: quantas
    questões novas (primeira resposta na semana), o domínio estimado antes e
    agora e o que a Revisão cobrou do tema na semana. Fecha o ciclo do Painel:
    prioridade, prática, mudança."""
    inicio = _inicio_da_semana()
    with get_conn() as conn:
        tentativas = conn.execute(f"""
            SELECT q.area_id, q.especialidade_id, q.subtopico_id, r.pontos, r.respondida_em,
                   s.nome AS tema, e.nome AS especialidade, a.nome AS area
            FROM ({_PRIMEIRAS_TENTATIVAS}) r
            JOIN questoes q ON q.id = r.questao_id
            JOIN areas a ON a.id = q.area_id
            LEFT JOIN subtopicos s ON s.id = q.subtopico_id
            LEFT JOIN especialidades e ON e.id = q.especialidade_id
        """, (usuario_id,)).fetchall()
    # respondida_em é TEXT ISO: compara com texto.
    corte = inicio.isoformat()
    da_semana = [t for t in tentativas if t["respondida_em"] >= corte]
    antes = [t for t in tentativas if t["respondida_em"] < corte]

    praticados = {}
    for t in da_semana:
        if t["subtopico_id"] is None:
            continue
        tema = praticados.setdefault(t["subtopico_id"], {
            "subtopico_id": t["subtopico_id"], "tema": t["tema"], "area_id": t["area_id"], "area": t["area"],
            "especialidade_id": t["especialidade_id"], "especialidade": t["especialidade"],
            "novas": 0, "acertos": 0.0,
        })
        tema["novas"] += 1
        tema["acertos"] += float(t["pontos"])
    # Onde ele mais estudou primeiro; no empate, o nome, para a ordem não dançar.
    escolhidos = sorted(praticados.values(), key=lambda t: (-t["novas"], t["tema"]))[:limite]
    resumo = {
        "inicio": inicio.date().isoformat(),
        "novas": len(da_semana),
        "acertos": round(sum(float(t["pontos"]) for t in da_semana), 1),
    }
    if not escolhidos:
        return {**resumo, "temas": []}

    # Import aqui, e não no topo: repeticao_espacada importa db (ciclo).
    from conduta import repeticao_espacada
    retencao = repeticao_espacada.retencao_por_tema(usuario_id=usuario_id, desde=inicio)
    dominio_antes = {t["subtopico_id"]: d for t, d, _, _ in _dominio_dos_temas(antes, escolhidos)} if antes else {}
    dominio_agora = {t["subtopico_id"]: d for t, d, _, _ in _dominio_dos_temas(tentativas, escolhidos)}
    return {**resumo, "temas": [{
        **tema,
        "acertos": round(tema["acertos"], 1),
        "dominio_antes": round(100 * dominio_antes[tema["subtopico_id"]], 1) if antes else None,
        "dominio_agora": round(100 * dominio_agora[tema["subtopico_id"]], 1),
        **retencao.get(tema["subtopico_id"], {"testes": 0, "lembrou": 0}),
    } for tema in escolhidos]}


def desempenho_por_tipo(*, usuario_id):
    """Acerto na primeira resposta por tipo de pergunta, na ordem de
    TIPOS_PERGUNTA, incluindo os tipos ainda sem resposta (total 0)."""
    with get_conn() as conn:
        linhas = conn.execute(f"""
            SELECT q.tipo_pergunta AS tipo, COUNT(*) AS total, SUM(r.pontos) AS acertos
            FROM ({_PRIMEIRAS_TENTATIVAS}) r JOIN questoes q ON q.id = r.questao_id
            WHERE q.tipo_pergunta IS NOT NULL
            GROUP BY q.tipo_pergunta
        """, (usuario_id,)).fetchall()
    por_tipo = {linha["tipo"]: linha for linha in linhas}
    return [
        {"tipo": tipo, "total": por_tipo[tipo]["total"], "acertos": por_tipo[tipo]["acertos"]}
        if tipo in por_tipo else {"tipo": tipo, "total": 0, "acertos": 0}
        for tipo in TIPOS_PERGUNTA
    ]


# ---------------------------------------------------------------------------
# Simulados (provas cronometradas)
# ---------------------------------------------------------------------------

def listar_bancas():
    with get_conn() as conn:
        rows = conn.execute("""
            SELECT DISTINCT banca FROM questoes
            WHERE banca IS NOT NULL AND TRIM(banca) != '' AND arquivada_em IS NULL
            ORDER BY banca
        """).fetchall()
        return [r["banca"] for r in rows]


def _clausulas_filtro_simulado(area_id, banca):
    condicoes = ["arquivada_em IS NULL"]
    params = []
    if area_id:
        condicoes.append("area_id = ?")
        params.append(area_id)
    if banca:
        condicoes.append(
            "(banca = ? OR EXISTS (SELECT 1 FROM questoes_provas qp "
            "WHERE qp.questao_id = questoes.id AND qp.banca = ?))"
        )
        params.extend([banca, banca])
    return " AND ".join(condicoes), params


def contar_questoes_disponiveis(area_id=None, banca=None):
    condicao, params = _clausulas_filtro_simulado(area_id, banca)
    with get_conn() as conn:
        return conn.execute(
            f"SELECT COUNT(*) AS n FROM questoes WHERE {condicao}", params
        ).fetchone()["n"]


def questoes_aleatorias(area_id=None, banca=None, limite=10):
    condicao, params = _clausulas_filtro_simulado(area_id, banca)
    query = f"SELECT * FROM questoes WHERE {condicao} ORDER BY RANDOM() LIMIT ?"
    with get_conn() as conn:
        return conn.execute(query, params + [limite]).fetchall()


# Ritmo da prova objetiva oficial: 3 minutos por questão. Conferido em 2026-09-15
# nas bancas que existem no banco, e todas batem — Revalida, 100 questões em 5 h;
# USP/FUVEST, 120 em 6 h (instruções do caderno AD1 de 2026); UNICAMP, 80 em 4 h.
# Do ENAMED o Inep não publica a duração, e como metade das questões de 2025 é a
# mesma da Revalida 2025/2, vale o mesmo ritmo. O simulado por edição aplica isso
# às questões válidas da edição — as anuladas pelo INEP não estão no banco.
MINUTOS_POR_QUESTAO_PROVA_OFICIAL = 3


def listar_edicoes_oficiais():
    """Edições com caderno oficial identificado (`questoes_provas`), mais
    recentes primeiro, com o total de questões e o tempo de prova no ritmo
    oficial."""
    with get_conn() as conn:
        rows = conn.execute("""
            SELECT qp.banca, qp.edicao, MIN(q.ano) AS ano, COUNT(*) AS total
            FROM questoes_provas qp
            JOIN questoes q ON q.id = qp.questao_id AND q.arquivada_em IS NULL
            GROUP BY qp.banca, qp.edicao
            ORDER BY qp.edicao DESC, qp.banca
        """).fetchall()
    return [{**r, "tempo_limite_min": r["total"] * MINUTOS_POR_QUESTAO_PROVA_OFICIAL,
             "gabarito_preliminar": gabarito_preliminar(r["banca"], r["edicao"])} for r in rows]


def ids_questoes_da_edicao(banca, edicao):
    """Ids das questões de uma edição, na ordem do caderno oficial. A banca
    não diferencia maiúsculas: no banco ela está como "REVALIDA", e um
    "Revalida" digitado num script devolvia lista vazia sem erro."""
    with get_conn() as conn:
        rows = conn.execute("""
            SELECT qp.questao_id FROM questoes_provas qp
            JOIN questoes q ON q.id = qp.questao_id AND q.arquivada_em IS NULL
            WHERE qp.banca ILIKE ? AND qp.edicao = ?
            ORDER BY qp.numero_prova
        """, (banca, edicao)).fetchall()
    return [r["questao_id"] for r in rows]


# Nota de corte da 1ª etapa do Revalida (método Angoff modificado), como o INEP
# publicou — conferidas em 26/09/2026 nas notícias do INEP e da Agência Brasil.
# Até a 2025/1 a 1ª etapa somava a prova objetiva e a discursiva, em 150 pontos;
# da 2025/2 em diante é só a objetiva, em 100. `anuladas` só existe nas provas só
# objetivas contadas em acertos, as únicas em que a nota do aluno se compara com o
# corte: são as anuladas no gabarito definitivo, cujo ponto o INEP deu a todos. Da
# 2026/2 em diante a 1ª etapa usa as questões e a nota do ENAMED (Edital Inep nº
# 76/2026, itens 3.1.1 e 16.2): TRI pelo modelo de Rasch (Nota Técnica nº
# 42/2025), corte 60 nessa escala, anulada fora do cálculo. Os acertos não viram
# essa nota sem os parâmetros das questões, estimados com as respostas de todos os
# candidatos, então essas edições levam `"escala": "TRI"` e só mostram o corte.
# Edição nova do Revalida importada entra aqui também. O ENAMED fica de fora.
NOTAS_DE_CORTE_REVALIDA = {
    "2021": {"corte": 90, "maximo": 150},
    "2022/1": {"corte": 99.6, "maximo": 150},
    "2022/2": {"corte": 96.21, "maximo": 150},
    "2023/1": {"corte": 96.635, "maximo": 150},
    "2023/2": {"corte": 101.173, "maximo": 150},
    "2024/1": {"corte": 91.96, "maximo": 150},
    "2024/2": {"corte": 86.659, "maximo": 150},
    "2025/1": {"corte": 88, "maximo": 150},
    "2025/2": {"corte": 61, "maximo": 100, "anuladas": 7},
    "2026/1": {"corte": 59, "maximo": 100, "anuladas": 0},
    "2026/2": {"corte": 60, "maximo": 100, "escala": "TRI"},
}


def comparar_com_corte(banca, edicao, acertos, num_questoes):
    """O corte da 1ª etapa do Revalida na edição e, onde a prova era só
    objetiva e contada em acertos, a nota que o aluno teria tirado (`nota`): os
    acertos mais o ponto das anuladas, com as questões do caderno que ficaram
    fora do banco (figura de terceiros) contadas no ritmo das outras. Onde a 1ª
    etapa somava a discursiva, ou onde a nota é a TRI do ENAMED (`escala`),
    `nota` é None: os acertos sozinhos não dizem se ele passaria. None fora do
    Revalida ou em edição sem corte conhecido."""
    corte = NOTAS_DE_CORTE_REVALIDA.get(edicao) if (banca or "").upper() == "REVALIDA" else None
    if corte is None:
        return None
    nota = None
    if "anuladas" in corte and num_questoes:
        validas = corte["maximo"] - corte["anuladas"]
        nota = round(corte["anuladas"] + acertos * validas / num_questoes, 1)
    return {"edicao": edicao, "corte": corte["corte"], "maximo": corte["maximo"], "nota": nota,
            "anuladas": corte.get("anuladas"), "escala": corte.get("escala")}


def corte_de_referencia():
    """O corte da edição mais recente do Revalida só objetiva e contada em
    acertos: a mesma escala da nota projetada, acertos numa prova de 100. A
    2026/2, em TRI, fica de fora de propósito (não tem `anuladas`)."""
    edicao = max(e for e, c in NOTAS_DE_CORTE_REVALIDA.items() if "anuladas" in c)
    c = NOTAS_DE_CORTE_REVALIDA[edicao]
    return {"edicao": edicao, "corte": c["corte"], "maximo": c["maximo"]}


# 4h30 seguidas afastam quem estuda entre um plantão e outro: a prova oficial
# também se faz em blocos, fatias contíguas do caderno com até 25 questões (1h15
# no ritmo oficial), cada uma com o próprio resultado.
TAMANHO_BLOCO_PROVA_OFICIAL = 25


def numero_de_blocos(total):
    return -(-total // TAMANHO_BLOCO_PROVA_OFICIAL)


def dividir_em_blocos(itens):
    """Fatias contíguas de até TAMANHO_BLOCO_PROVA_OFICIAL, com tamanhos que
    diferem em no máximo um: 97 questões viram 25/24/24/24, e não um último
    bloco de 22. A mesma lista na mesma ordem dá sempre os mesmos blocos."""
    if not itens:
        return []
    n = numero_de_blocos(len(itens))
    base, sobra = divmod(len(itens), n)
    blocos, inicio = [], 0
    for i in range(n):
        fim = inicio + base + (1 if i < sobra else 0)
        blocos.append(itens[inicio:fim])
        inicio = fim
    return blocos


def _soma_dos_blocos(feitos, total):
    """(acertos, questões) da prova feita em blocos — a última vez de cada
    bloco, somada — ou None enquanto falta algum. `feitos`: a última vez de
    cada bloco que o aluno terminou. Edição de um bloco só não conta: ali o
    bloco é a prova inteira."""
    n = numero_de_blocos(total)
    ultimos = [f for f in feitos if f["bloco"] <= n]
    if n < 2 or len(ultimos) != n:
        return None
    return sum(f["acertos"] for f in ultimos), sum(f["num_questoes"] for f in ultimos)


def prova_em_blocos(banca, edicao, *, usuario_id):
    """A prova feita em blocos, com a última vez de cada bloco: acertos e
    questões somados, o aproveitamento por área (a mesma forma de
    `desempenho_simulado`) e o corte do Revalida. None enquanto falta algum
    bloco. É o que o resultado de um bloco mostra quando ele fecha a prova, e
    o que vai no cartão de compartilhar."""
    total = len(ids_questoes_da_edicao(banca, edicao))
    with get_conn() as conn:
        ultimos = conn.execute("""
            SELECT DISTINCT ON (bloco) id, bloco, acertos, num_questoes
            FROM simulados
            WHERE usuario_id = ? AND UPPER(banca) = UPPER(?) AND edicao = ? AND bloco IS NOT NULL
              AND finalizado_em IS NOT NULL
            ORDER BY bloco, finalizado_em DESC
        """, (usuario_id, banca, edicao)).fetchall()
        soma = _soma_dos_blocos(ultimos, total)
        if soma is None:
            return None
        ids = [u["id"] for u in ultimos if u["bloco"] <= numero_de_blocos(total)]
        areas = conn.execute(f"""
            SELECT a.nome AS area,
                   COUNT(si.id) AS total,
                   SUM(COALESCE(si.correta, 0)) AS acertos,
                   ROUND(100.0 * SUM(COALESCE(si.correta, 0)) / COUNT(si.id), 1) AS pct_acerto
            FROM simulado_itens si
            JOIN questoes q ON q.id = si.questao_id
            JOIN areas a ON a.id = q.area_id
            WHERE si.simulado_id IN ({",".join("?" * len(ids))})
            GROUP BY a.nome
            ORDER BY pct_acerto ASC
        """, tuple(ids)).fetchall()
    acertos, questoes = soma
    return {"acertos": acertos, "num_questoes": questoes, "pct_acerto": round(100 * acertos / questoes, 1),
            "areas": areas, "corte": comparar_com_corte(banca, edicao, acertos, questoes)}


def edicoes_oficiais_do_aluno(*, usuario_id):
    """`listar_edicoes_oficiais` com os blocos de cada edição (tamanho e
    tempo) e, deste aluno, o aproveitamento da última vez na
    prova inteira (`ultima_pct`) e em cada bloco. Com todos os blocos feitos,
    `pct_blocos` é a nota da prova feita em partes: os acertos somados sobre as
    questões somadas. Calculado aqui, e não do histórico no cliente, porque o
    histórico vem cortado nos 10 últimos."""
    with get_conn() as conn:
        numeros = conn.execute("""
            SELECT qp.banca, qp.edicao, qp.questao_id FROM questoes_provas qp
            JOIN questoes q ON q.id = qp.questao_id AND q.arquivada_em IS NULL
            ORDER BY qp.banca, qp.edicao, qp.numero_prova
        """).fetchall()
        feitos = conn.execute("""
            SELECT DISTINCT ON (UPPER(banca), edicao, bloco) UPPER(banca) AS banca, edicao, bloco,
                   acertos, num_questoes
            FROM simulados
            WHERE usuario_id = ? AND edicao IS NOT NULL AND finalizado_em IS NOT NULL
            ORDER BY UPPER(banca), edicao, bloco, finalizado_em DESC
        """, (usuario_id,)).fetchall()
    ultima = {(f["banca"], f["edicao"], f["bloco"]): f for f in feitos}

    def pct(feito):
        return round(100 * feito["acertos"] / feito["num_questoes"], 1) if feito else None

    cadernos = {}
    for r in numeros:
        cadernos.setdefault((r["banca"].upper(), r["edicao"]), []).append(r["questao_id"])
    edicoes = []
    for e in listar_edicoes_oficiais():
        chave = (e["banca"].upper(), e["edicao"])
        partes = dividir_em_blocos(cadernos.get(chave, []))
        blocos = [
            {"bloco": i, "total": len(ids), "tempo_limite_min": len(ids) * MINUTOS_POR_QUESTAO_PROVA_OFICIAL,
             "ultima_pct": pct(ultima.get((*chave, i)))}
            for i, ids in enumerate(partes, start=1)
        ]
        soma = _soma_dos_blocos([f for f in feitos if (f["banca"], f["edicao"]) == chave and f["bloco"]], e["total"])
        edicoes.append({**e, "ultima_pct": pct(ultima.get((*chave, None))), "blocos": blocos,
                        "pct_blocos": round(100 * soma[0] / soma[1], 1) if soma else None})
    return edicoes


def simulado_em_andamento(*, usuario_id):
    """Simulado mais recente ainda não finalizado e dentro do tempo limite,
    com quantas questões já foram respondidas. Uma prova oficial dura horas:
    o aluno pode fechar a aba e voltar. Simulado abandonado com o tempo já
    esgotado não conta como em andamento."""
    with get_conn() as conn:
        rows = conn.execute("""
            SELECT s.*,
                   (SELECT COUNT(*) FROM simulado_itens si
                    WHERE si.simulado_id = s.id AND si.resposta_dada IS NOT NULL) AS respondidas
            FROM simulados s
            WHERE s.usuario_id = ? AND s.finalizado_em IS NULL
            ORDER BY s.iniciado_em DESC
            LIMIT 5
        """, (usuario_id,)).fetchall()
    agora = agora_br()
    for s in rows:
        inicio = datetime.datetime.fromisoformat(s["iniciado_em"])
        if inicio + datetime.timedelta(minutes=s["tempo_limite_min"]) > agora:
            return s
    return None


def criar_simulado(area_id, banca, num_questoes, tempo_limite_min, questao_ids, *, usuario_id, edicao=None,
                   bloco=None):
    """Cria o registro do simulado e seus itens (na ordem de `questao_ids`:
    sorteada no simulado montado, a do caderno no simulado por edição).
    Retorna o id do simulado criado."""
    with get_conn() as conn:
        c = conn.cursor()
        c.execute("""
            INSERT INTO simulados
                (usuario_id, area_id, banca, edicao, bloco, num_questoes, tempo_limite_min, iniciado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """, (usuario_id, area_id, banca or None, edicao, bloco, num_questoes, tempo_limite_min,
              agora_br().isoformat()))
        simulado_id = c.lastrowid
        for ordem, questao_id in enumerate(questao_ids):
            c.execute("""
                INSERT INTO simulado_itens (simulado_id, questao_id, ordem)
                VALUES (?, ?, ?)
            """, (simulado_id, questao_id, ordem))
        return simulado_id


class SimuladoEncerrado(Exception):
    """Resposta que chegou depois de a prova fechar, ou a uma questão fora dela."""


def envio_ja_registrado(usuario_id, envio):
    with get_conn() as conn:
        return conn.execute(
            "SELECT 1 FROM envios_processados WHERE usuario_id = ? AND envio = ?", (usuario_id, envio),
        ).fetchone() is not None


def registrar_envio(usuario_id, envio):
    """Depois de gravar, e não antes: se o servidor cair entre as duas coisas, o
    reenvio duplica uma resposta, e não some com ela."""
    with get_conn() as conn:
        conn.execute("""
            INSERT INTO envios_processados (usuario_id, envio, criado_em) VALUES (?, ?, ?)
            ON CONFLICT (usuario_id, envio) DO NOTHING
        """, (usuario_id, envio, agora_br()))


def limpar_envios(antes_de):
    """Reenvio só faz sentido em dias: a fila do aparelho não guarda por mais que isso."""
    with get_conn() as conn:
        return conn.execute("DELETE FROM envios_processados WHERE criado_em < ?", (antes_de,)).rowcount


def registrar_resposta_simulado(simulado_id, questao_id, resposta_dada, *, usuario_id):
    """Grava (ou atualiza) a resposta escolhida para uma questão do
    simulado, sem revelar se está certa — isso só é usado na tela de
    resultado. Idempotente: pode ser chamada de novo a cada render."""
    with get_conn() as conn:
        dono = conn.execute(
            "SELECT id FROM simulados WHERE id = ? AND usuario_id = ?", (simulado_id, usuario_id)
        ).fetchone()
        if dono is None:
            raise PermissionError("Simulado não encontrado ou não pertence a este usuário.")
        questao = conn.execute(
            "SELECT resposta_correta FROM questoes WHERE id = ?", (questao_id,)
        ).fetchone()
        if questao is None:
            raise PermissionError("Questão não encontrada.")
        correta = int(resposta_dada == questao["resposta_correta"])
        # Prova finalizada não muda: o resultado já mostrou o gabarito, e um reenvio
        # atrasado não pode reescrever a nota. A trava é a mesma linha de `finalizar`.
        alterou = conn.execute("""
            UPDATE simulado_itens
            SET resposta_dada = ?, correta = ?
            WHERE simulado_id = ? AND questao_id = ?
              AND EXISTS (SELECT 1 FROM simulados s WHERE s.id = ? AND s.finalizado_em IS NULL)
        """, (resposta_dada, correta, simulado_id, questao_id, simulado_id)).rowcount
        if not alterou:
            raise SimuladoEncerrado("A prova já foi finalizada.")


def itens_respondidos_simulado(simulado_id, *, usuario_id):
    """Só o que a consolidação precisa: `listar_itens_simulado` traz a questão
    inteira, figura incluída."""
    with get_conn() as conn:
        return conn.execute("""
            SELECT si.questao_id, si.resposta_dada, si.correta, si.tempo_ms
            FROM simulado_itens si
            JOIN simulados s ON s.id = si.simulado_id
            WHERE si.simulado_id = ? AND s.usuario_id = ? AND si.resposta_dada IS NOT NULL
        """, (simulado_id, usuario_id)).fetchall()


def somar_tempo_simulado(simulado_id, questao_id, tempo_ms, *, usuario_id):
    """Soma ao item o tempo de mais uma passagem do aluno pela questão, que a
    tela manda ao sair dela. Só vale no simulado do próprio aluno e enquanto ele
    não termina: o resultado não muda depois."""
    with get_conn() as conn:
        conn.execute("""
            UPDATE simulado_itens si SET tempo_ms = COALESCE(si.tempo_ms, 0) + ?
            FROM simulados s
            WHERE s.id = si.simulado_id AND si.simulado_id = ? AND si.questao_id = ?
              AND s.usuario_id = ? AND s.finalizado_em IS NULL
        """, (tempo_ms, simulado_id, questao_id, usuario_id))


def finalizar_simulado(simulado_id, *, usuario_id):
    """Agrega os resultados e marca o simulado como finalizado. Deve ser
    chamada uma única vez, no momento em que o simulado termina (por
    tempo esgotado ou pelo botão 'Finalizar'). Devolve se finalizou agora:
    False quando já estava finalizado, para quem chama não consolidar as
    respostas no histórico duas vezes (outra aba, ou uma nova tentativa depois
    de um timeout, dobravam as respostas e as revisões)."""
    with get_conn() as conn:
        dono = conn.execute(
            "SELECT id FROM simulados WHERE id = ? AND usuario_id = ?", (simulado_id, usuario_id)
        ).fetchone()
        if dono is None:
            raise PermissionError("Simulado não encontrado ou não pertence a este usuário.")
        agregado = conn.execute("""
            SELECT COUNT(*) AS total_respondidas, SUM(correta) AS acertos
            FROM simulado_itens
            WHERE simulado_id = ? AND resposta_dada IS NOT NULL
        """, (simulado_id,)).fetchone()
        # A condição no próprio UPDATE é o que segura duas chamadas ao mesmo
        # tempo: a segunda espera a trava da linha e já não a encontra aberta.
        return conn.execute("""
            UPDATE simulados
            SET acertos = ?, total_respondidas = ?, finalizado_em = ?, consolidacao_pendente = TRUE
            WHERE id = ? AND finalizado_em IS NULL
        """, (
            agregado["acertos"] or 0, agregado["total_respondidas"] or 0,
            agora_br().isoformat(), simulado_id,
        )).rowcount == 1


def obter_simulado(simulado_id, *, usuario_id):
    with get_conn() as conn:
        return conn.execute(
            "SELECT * FROM simulados WHERE id = ? AND usuario_id = ?", (simulado_id, usuario_id)
        ).fetchone()


def listar_itens_simulado(simulado_id, *, usuario_id):
    """Inclui o estado `marcada` (tabela `questoes_marcadas`, a mesma do
    Praticar) — é o que sustenta o terceiro estado da grade de navegação do
    Simulado (respondida/marcada/em branco), dívida resolvida na Fase 5 do
    MIGRACAO.md.

    No simulado por edição, `numero_prova` é o do caderno daquela edição: a
    mesma questão pode ter outro número em outra prova oficial."""
    with get_conn() as conn:
        rows = conn.execute("""
            SELECT si.id AS item_id, si.ordem, si.resposta_dada, si.correta, si.tempo_ms,
                   q.*, a.nome AS area, e.nome AS especialidade, sub.nome AS subtopico,
                   (m.usuario_id IS NOT NULL) AS marcada,
                   qp.numero_prova AS numero_prova_edicao
            FROM simulado_itens si
            JOIN questoes q ON q.id = si.questao_id
            JOIN areas a ON a.id = q.area_id
            LEFT JOIN especialidades e ON e.id = q.especialidade_id
            -- `sub`, e não `s`: o alias `s` é do simulado, no JOIN abaixo.
            LEFT JOIN subtopicos sub ON sub.id = q.subtopico_id
            JOIN simulados s ON s.id = si.simulado_id
            LEFT JOIN questoes_provas qp
                   ON qp.questao_id = q.id AND qp.banca = s.banca AND qp.edicao = s.edicao
            LEFT JOIN questoes_marcadas m ON m.questao_id = q.id AND m.usuario_id = ?
            WHERE si.simulado_id = ? AND s.usuario_id = ?
            ORDER BY si.ordem
        """, (usuario_id, simulado_id, usuario_id)).fetchall()
    for row in rows:
        numero_edicao = row.pop("numero_prova_edicao")
        if numero_edicao is not None:
            row["numero_prova"] = numero_edicao
    return rows


def desempenho_simulado(simulado_id, *, usuario_id):
    """Mesma forma de `desempenho_por_area`, mas escopada a um simulado.
    Conta TODOS os itens (não só os respondidos) — questão em branco
    pesa como erro, igual numa prova de verdade."""
    with get_conn() as conn:
        return conn.execute("""
            SELECT a.nome AS area,
                   COUNT(si.id) AS total,
                   SUM(COALESCE(si.correta, 0)) AS acertos,
                   ROUND(100.0 * SUM(COALESCE(si.correta, 0)) / COUNT(si.id), 1) AS pct_acerto
            FROM simulado_itens si
            JOIN questoes q ON q.id = si.questao_id
            JOIN areas a ON a.id = q.area_id
            JOIN simulados s ON s.id = si.simulado_id
            WHERE si.simulado_id = ? AND s.usuario_id = ?
            GROUP BY a.nome
            ORDER BY pct_acerto ASC
        """, (simulado_id, usuario_id)).fetchall()


def temas_errados_simulado(simulado_id, *, usuario_id):
    """Temas com questão errada ou em branco no simulado, para revisar: mais
    erros primeiro e, no empate, os que mais caem nos cadernos do INEP. Área e
    especialidade vêm do tema, para o Praticar abrir já filtrado nele."""
    bancas = ", ".join(["?"] * len(BANCAS_INEP))
    with get_conn() as conn:
        return conn.execute(f"""
            SELECT t.id AS subtopico_id, t.nome AS tema, e.id AS especialidade_id, e.nome AS especialidade,
                   a.id AS area_id, a.nome AS area,
                   COUNT(*) AS total, SUM(COALESCE(si.correta, 0)) AS acertos,
                   (SELECT COUNT(*) FROM questoes q2 WHERE q2.subtopico_id = t.id) AS questoes_banco
            FROM simulado_itens si
            JOIN simulados s ON s.id = si.simulado_id
            JOIN questoes q ON q.id = si.questao_id
            JOIN subtopicos t ON t.id = q.subtopico_id
            JOIN especialidades e ON e.id = t.especialidade_id
            JOIN areas a ON a.id = t.area_id
            WHERE si.simulado_id = ? AND s.usuario_id = ?
            GROUP BY t.id, e.id, a.id
            HAVING SUM(COALESCE(si.correta, 0)) < COUNT(*)
            ORDER BY COUNT(*) - SUM(COALESCE(si.correta, 0)) DESC,
                     (SELECT COUNT(*) FROM questoes_provas qp JOIN questoes q3 ON q3.id = qp.questao_id
                      WHERE q3.subtopico_id = t.id AND qp.banca IN ({bancas})) DESC,
                     t.nome
        """, (simulado_id, usuario_id, *BANCAS_INEP)).fetchall()


def listar_simulados(limite=10, *, usuario_id):
    with get_conn() as conn:
        return conn.execute("""
            SELECT s.*, a.nome AS area,
                   ROUND(100.0 * s.acertos / s.num_questoes, 1) AS pct_acerto
            FROM simulados s
            LEFT JOIN areas a ON a.id = s.area_id
            WHERE s.finalizado_em IS NOT NULL AND s.usuario_id = ?
            ORDER BY s.finalizado_em DESC
            LIMIT ?
        """, (usuario_id, limite)).fetchall()


def simulados_oficiais_feitos(*, usuario_id, limite=5):
    """Provas oficiais que o aluno terminou, da mais recente para a mais antiga:
    as feitas de uma vez e as feitas em blocos, estas numa linha só
    (`em_blocos`) e só com todos os blocos terminados — a última vez de cada
    um, somada. Bloco solto não entra: 25 questões não se comparam com a nota
    projetada numa prova de 100, e eles empurravam as provas inteiras para fora
    da lista. `ja_vistas`: questões que ele já tinha respondido antes de
    começar; nelas a nota mede memória, não preparo (o banco é feito dos
    próprios cadernos)."""
    ja_vistas = """(SELECT COUNT(*) FROM simulado_itens si
                    WHERE si.simulado_id = s.id AND EXISTS (
                        SELECT 1 FROM respostas r
                        WHERE r.usuario_id = s.usuario_id AND r.questao_id = si.questao_id
                          AND r.respondida_em < s.iniciado_em
                    ))"""
    with get_conn() as conn:
        inteiras = conn.execute(f"""
            SELECT s.id, s.banca, s.edicao, s.finalizado_em, s.num_questoes, s.acertos, {ja_vistas} AS ja_vistas
            FROM simulados s
            WHERE s.usuario_id = ? AND s.edicao IS NOT NULL AND s.bloco IS NULL AND s.finalizado_em IS NOT NULL
            ORDER BY s.finalizado_em DESC
            LIMIT ?
        """, (usuario_id, limite)).fetchall()
        blocos = conn.execute(f"""
            SELECT DISTINCT ON (UPPER(s.banca), s.edicao, s.bloco)
                   s.id, s.banca, s.edicao, s.bloco, s.finalizado_em, s.num_questoes, s.acertos, {ja_vistas} AS ja_vistas
            FROM simulados s
            WHERE s.usuario_id = ? AND s.edicao IS NOT NULL AND s.bloco IS NOT NULL AND s.finalizado_em IS NOT NULL
            ORDER BY UPPER(s.banca), s.edicao, s.bloco, s.finalizado_em DESC
        """, (usuario_id,)).fetchall()
    feitas = [{**r, "em_blocos": False} for r in inteiras]
    por_edicao = {}
    for b in blocos:
        por_edicao.setdefault((b["banca"].upper(), b["edicao"]), []).append(b)
    totais = {(e["banca"].upper(), e["edicao"]): e["total"] for e in listar_edicoes_oficiais()} if por_edicao else {}
    for chave, feitos in por_edicao.items():
        soma = _soma_dos_blocos(feitos, totais.get(chave, 0))
        if soma is None:
            continue
        ultimo = max(feitos, key=lambda f: f["finalizado_em"])
        feitas.append({
            "id": ultimo["id"], "banca": ultimo["banca"], "edicao": ultimo["edicao"],
            "finalizado_em": ultimo["finalizado_em"], "acertos": soma[0], "num_questoes": soma[1],
            "ja_vistas": sum(f["ja_vistas"] for f in feitos if f["bloco"] <= numero_de_blocos(totais[chave])),
            "em_blocos": True,
        })
    feitas.sort(key=lambda f: f["finalizado_em"], reverse=True)
    return [{**f, "pct_acerto": round(100 * f["acertos"] / f["num_questoes"], 1),
             "corte": comparar_com_corte(f["banca"], f["edicao"], f["acertos"], f["num_questoes"])}
            for f in feitas[:limite]]


# ---------------------------------------------------------------------------
# Usuários / autenticação
# ---------------------------------------------------------------------------

def criar_usuario(email, senha_hash):
    """Cria um novo usuário. Retorna o id criado, ou None se o e-mail já
    estiver cadastrado."""
    email = email.strip().lower()
    try:
        with get_conn() as conn:
            cur = conn.cursor()
            cur.execute(
                "INSERT INTO usuarios (email, senha_hash, criado_em) VALUES (?, ?, ?)",
                (email, senha_hash, agora_br().isoformat()),
            )
            return cur.lastrowid
    except psycopg2.errors.UniqueViolation:
        return None


def conta_do_google_existe(sub, email):
    """Se já há conta para este `sub` ou este e-mail: o limite de cadastros por
    IP só vale para conta nova."""
    with get_conn() as conn:
        return conn.execute(
            "SELECT 1 FROM usuarios WHERE google_sub = ? OR email = ?", (sub, email.strip().lower()),
        ).fetchone() is not None


def entrar_com_google(sub, email, senha_hash_nova, nome=None):
    """Acha ou cria a conta de quem voltou do Google, numa transação só, e
    devolve `(usuario, criada)`. `email` já vem verificado pelo Google.

    1. Conta já ligada a este `sub`: é ela, mesmo que o e-mail tenha mudado.
    2. Conta com o mesmo e-mail: liga o `sub` e marca o e-mail confirmado (o
       Google acabou de provar que ele é dela). **Se ela ainda não tinha
       confirmado, a senha é trocada por `senha_hash_nova` e as sessões caem**:
       sem isso, quem cadastrou o e-mail de outra pessoa com uma senha sua
       esperaria a dona entrar pelo Google e continuaria entrando com aquela
       senha na conta dela. Conta confirmada mantém a senha: o e-mail já
       provou que a senha é da dona.
    3. Nenhuma: cria, confirmada, com `senha_hash_nova` (aleatória, que
       ninguém conhece — para ter senha, ela usa o "esqueci minha senha") e o
       primeiro nome da conta Google, que ela troca no Perfil.
    """
    email = email.strip().lower()
    agora = agora_br()
    with get_conn() as conn:
        usuario = conn.execute("SELECT * FROM usuarios WHERE google_sub = ?", (sub,)).fetchone()
        if usuario is not None:
            return usuario, False
        usuario = conn.execute("SELECT * FROM usuarios WHERE email = ? FOR UPDATE", (email,)).fetchone()
        if usuario is not None:
            if usuario["email_confirmado_em"] is None:
                conn.execute(
                    "UPDATE usuarios SET google_sub = ?, email_confirmado_em = ?, senha_hash = ?,"
                    " token_version = token_version + 1 WHERE id = ?",
                    (sub, agora, senha_hash_nova, usuario["id"]),
                )
                conn.execute(
                    "UPDATE confirmacao_tokens SET usado_em = ? WHERE usuario_id = ? AND usado_em IS NULL",
                    (agora, usuario["id"]),
                )
            else:
                conn.execute("UPDATE usuarios SET google_sub = ? WHERE id = ?", (sub, usuario["id"]))
            return conn.execute("SELECT * FROM usuarios WHERE id = ?", (usuario["id"],)).fetchone(), False
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO usuarios (email, senha_hash, criado_em, email_confirmado_em, google_sub, nome)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (email, senha_hash_nova, agora.isoformat(), agora, sub, (nome or "").strip()[:LIMITE_NOME] or None),
        )
        return conn.execute("SELECT * FROM usuarios WHERE id = ?", (cur.lastrowid,)).fetchone(), True


def obter_usuario_por_email(email):
    with get_conn() as conn:
        return conn.execute(
            "SELECT * FROM usuarios WHERE email = ?", (email.strip().lower(),)
        ).fetchone()


def obter_usuario(usuario_id):
    with get_conn() as conn:
        return conn.execute(
            "SELECT * FROM usuarios WHERE id = ?", (usuario_id,)
        ).fetchone()


# --- Redefinição de senha --------------------------------------------------
# O fluxo inteiro (api/routers/auth.py) guarda só o hash do token e trata
# qualquer token inválido, expirado ou já usado do mesmo jeito: não existe.

def criar_token_senha(usuario_id, token_hash, minutos_validade=60):
    """Registra um pedido de redefinição e devolve o instante de expiração."""
    agora = agora_br()
    expira_em = agora + datetime.timedelta(minutes=minutos_validade)
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO senha_tokens (usuario_id, token_hash, criado_em, expira_em) VALUES (?, ?, ?, ?)",
            (usuario_id, token_hash, agora, expira_em),
        )
    return expira_em


def obter_token_senha(token_hash):
    """Token utilizável: existe, não foi usado e não expirou. Qualquer outro
    caso devolve None, para o chamador não poder distinguir os motivos."""
    with get_conn() as conn:
        return conn.execute(
            """
            SELECT * FROM senha_tokens
            WHERE token_hash = ? AND usado_em IS NULL AND expira_em > ?
            """,
            (token_hash, agora_br()),
        ).fetchone()


def contar_tokens_recentes(usuario_id, minutos=15):
    """Quantos pedidos a conta fez na última janela — o freio contra usar o
    'esqueci minha senha' para bombardear a caixa de entrada de alguém."""
    desde = agora_br() - datetime.timedelta(minutes=minutos)
    with get_conn() as conn:
        row = conn.execute(
            "SELECT count(*) AS n FROM senha_tokens WHERE usuario_id = ? AND criado_em > ?",
            (usuario_id, desde),
        ).fetchone()
    return row["n"]


# --- Confirmação de e-mail ------------------------------------------------
# Espelha o fluxo de senha de propósito (hash do token no banco, validade
# curta, uso único, limite de pedidos): é o mesmo desenho já revisado, e
# desenhar um segundo diferente só criaria uma segunda superfície para errar.

CONFIRMACAO_VALIDA_HORAS = 48


def criar_token_confirmacao(usuario_id, token_hash, horas_validade=CONFIRMACAO_VALIDA_HORAS):
    """48 h, e não os 60 min da redefinição: o link de senha é uma reação a um
    pedido que a pessoa acabou de fazer; este chega junto com o cadastro e pode
    esperar ela voltar do plantão."""
    agora = agora_br()
    with get_conn() as conn:
        conn.execute("""
            INSERT INTO confirmacao_tokens (usuario_id, token_hash, criado_em, expira_em)
            VALUES (?, ?, ?, ?)
        """, (usuario_id, token_hash, agora, agora + datetime.timedelta(hours=horas_validade)))
    return agora + datetime.timedelta(hours=horas_validade)


def obter_token_confirmacao(token_hash):
    """Só o que ainda vale: não usado e não expirado. Token inexistente,
    queimado e vencido saem iguais (None), e quem chama devolve a mesma
    mensagem para os três."""
    with get_conn() as conn:
        return conn.execute("""
            SELECT * FROM confirmacao_tokens
            WHERE token_hash = ? AND usado_em IS NULL AND expira_em > ?
        """, (token_hash, agora_br())).fetchone()


def contar_confirmacoes_recentes(usuario_id, minutos=15):
    """O corte sai em Python e vai como parâmetro, igual ao
    `contar_tokens_recentes`: `NOW() - (%s * INTERVAL '1 minute')` com o número
    parametrizado devolve zero sempre — o psycopg2 não dá ao parâmetro o tipo
    que o operador de intervalo espera, e a contagem passa a não limitar nada."""
    desde = agora_br() - datetime.timedelta(minutes=minutos)
    with get_conn() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS n FROM confirmacao_tokens WHERE usuario_id = ? AND criado_em > ?",
            (usuario_id, desde),
        ).fetchone()
    return row["n"]


def confirmar_email(usuario_id, token_id):
    """Marca a conta como confirmada e queima todos os tokens pendentes dela na
    mesma transação — inclusive os de um reenvio, que senão continuariam
    valendo como link de confirmação de uma conta já confirmada."""
    agora = agora_br()
    with get_conn() as conn:
        conn.execute(
            "UPDATE usuarios SET email_confirmado_em = ? WHERE id = ? AND email_confirmado_em IS NULL",
            (agora, usuario_id),
        )
        conn.execute(
            "UPDATE confirmacao_tokens SET usado_em = ? WHERE usuario_id = ? AND usado_em IS NULL",
            (agora, usuario_id),
        )
        return token_id


def invalidar_sessoes(usuario_id, conn=None):
    """Derruba todas as sessões abertas da conta, incrementando a versão que
    vai assinada dentro do token. Aceita uma conexão de fora para rodar dentro
    de uma transação já aberta (é o caso da redefinição de senha: trocar a
    senha e não derrubar a sessão de quem entrou com a antiga seria metade do
    conserto)."""
    sql = "UPDATE usuarios SET token_version = token_version + 1 WHERE id = ?"
    if conn is not None:
        conn.execute(sql, (usuario_id,))
        return
    with get_conn() as c:
        c.execute(sql, (usuario_id,))


def redefinir_senha(usuario_id, senha_hash, token_id):
    """Troca a senha e queima **todos** os tokens da conta na mesma transação:
    usar um link não pode deixar os outros pendentes valendo."""
    agora = agora_br()
    with get_conn() as conn:
        conn.execute("UPDATE usuarios SET senha_hash = ? WHERE id = ?", (senha_hash, usuario_id))
        conn.execute(
            "UPDATE senha_tokens SET usado_em = ? WHERE usuario_id = ? AND usado_em IS NULL",
            (agora, usuario_id),
        )
        # Quem redefine a senha costuma estar fazendo isso porque desconfia de
        # alguém: a sessão desse alguém morre aqui, na mesma transação.
        invalidar_sessoes(usuario_id, conn)
        return token_id


# ---------------------------------------------------------------------------
# Admin no app: sessão com prazo de ociosidade e auditoria só de inserção
# ---------------------------------------------------------------------------
# O JWT do cookie vale 12 h para todo mundo; o poder de admin vale enquanto
# houver uso a cada 2 h. Passou disso, a conta continua logada como aluna e o
# admin pede um novo login pelo Google.
ADMIN_OCIOSIDADE = datetime.timedelta(hours=2)
# Sessões encerradas ou vencidas não servem para nada depois de um mês, e a
# tabela só cresceria. A auditoria (`admin_acoes`) não entra nesta limpeza.
ADMIN_SESSOES_GUARDA = datetime.timedelta(days=30)


def _json_auditoria(valor):
    """Serializa o antes/depois da auditoria. Datas viram ISO e bytes (a figura
    da questão) viram base64: a auditoria guarda a questão inteira, e é ela que
    permite desfazer um arquivamento ou uma edição à mão."""
    if valor is None:
        return None

    def _padrao(obj):
        if isinstance(obj, (datetime.datetime, datetime.date)):
            return obj.isoformat()
        if isinstance(obj, (bytes, bytearray, memoryview)):
            import base64
            return {"base64": base64.b64encode(bytes(obj)).decode("ascii")}
        raise TypeError(f"tipo não serializável na auditoria: {type(obj).__name__}")

    return json.dumps(valor, ensure_ascii=False, default=_padrao)


def registrar_acao_admin(*, usuario_id, email, acao, alvo=None, antes=None, depois=None, ip=None, conn=None):
    """Uma linha na auditoria. Quem grava algo no admin passa a própria
    conexão, para a linha entrar na mesma transação da mudança: se uma falha,
    as duas falham, e não existe mudança sem rastro nem rastro sem mudança."""
    sql = """
        INSERT INTO admin_acoes (em, usuario_id, email, acao, alvo, antes, depois, ip)
        VALUES (?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?)
    """
    params = (agora_br(), usuario_id, email, acao, None if alvo is None else str(alvo),
              _json_auditoria(antes), _json_auditoria(depois), ip)
    if conn is not None:
        conn.execute(sql, params)
        return
    with get_conn() as c:
        c.execute(sql, params)


def abrir_sessao_admin(usuario_id, sid_hash, *, email, ip):
    """Cria a sessão de admin e registra o login na auditoria, juntos."""
    agora = agora_br()
    with get_conn() as conn:
        conn.execute(
            "DELETE FROM admin_sessoes WHERE usuario_id = ? AND ultimo_uso < ?",
            (usuario_id, agora - ADMIN_SESSOES_GUARDA),
        )
        conn.execute(
            "INSERT INTO admin_sessoes (sid_hash, usuario_id, criada_em, ultimo_uso, ip) VALUES (?, ?, ?, ?, ?)",
            (sid_hash, usuario_id, agora, agora, ip),
        )
        registrar_acao_admin(usuario_id=usuario_id, email=email, acao="login", ip=ip, conn=conn)


def usar_sessao_admin(sid_hash, usuario_id) -> bool:
    """Confere e renova a sessão numa ida só ao banco: vale se é desta conta,
    não foi encerrada e foi usada há menos de `ADMIN_OCIOSIDADE`. Vencida, não
    renova — o prazo conta do último uso *válido*."""
    agora = agora_br()
    with get_conn() as conn:
        linha = conn.execute(
            """
            UPDATE admin_sessoes SET ultimo_uso = ?
            WHERE sid_hash = ? AND usuario_id = ? AND encerrada_em IS NULL AND ultimo_uso > ?
            RETURNING sid_hash
            """,
            (agora, sid_hash, usuario_id, agora - ADMIN_OCIOSIDADE),
        ).fetchone()
    return linha is not None


def encerrar_sessao_admin(sid_hash):
    with get_conn() as conn:
        conn.execute(
            "UPDATE admin_sessoes SET encerrada_em = ? WHERE sid_hash = ? AND encerrada_em IS NULL",
            (agora_br(), sid_hash),
        )


# ---------------------------------------------------------------------------
# Conduta+ (a regra fica em conduta/plano.py; aqui, só o que grava e lê)
# ---------------------------------------------------------------------------

def conceder_plano(usuario_id, *, dias, origem, por=None):
    """Soma `dias` ao Conduta+ da conta, a partir de hoje ou do fim do que ela
    já tem, o que vier depois, e registra em `plano_eventos`. Devolve a nova
    data de fim, ou None se a conta não existe."""
    agora = agora_br()
    with get_conn() as conn:
        linha = conn.execute(
            "SELECT plano_ate FROM usuarios WHERE id = ? FOR UPDATE", (usuario_id,),
        ).fetchone()
        if linha is None:
            return None
        inicio = max(agora, linha["plano_ate"] or agora)
        ate = inicio + datetime.timedelta(days=dias)
        conn.execute(
            "UPDATE usuarios SET plano_ate = ?, plano_origem = ? WHERE id = ?", (ate, origem, usuario_id),
        )
        conn.execute(
            "INSERT INTO plano_eventos (usuario_id, origem, ate, por, criado_em) VALUES (?, ?, ?, ?, ?)",
            (usuario_id, origem, ate, por, agora),
        )
        return ate


def remover_plano(usuario_id, *, por=None):
    """Tira o Conduta+ da conta agora. Devolve False se ela não existe."""
    agora = agora_br()
    with get_conn() as conn:
        cur = conn.cursor()
        cur.execute(
            "UPDATE usuarios SET plano_ate = NULL, plano_origem = NULL WHERE id = ?", (usuario_id,),
        )
        if cur.rowcount == 0:
            return False
        conn.execute(
            "INSERT INTO plano_eventos (usuario_id, origem, ate, por, criado_em) VALUES (?, 'remocao', NULL, ?, ?)",
            (usuario_id, por, agora),
        )
        return True


def dar_teste_plano(usuario_id, *, dias):
    """O teste do Conduta+, uma vez por conta: só grava se ela nunca teve.
    Devolve a data de fim, ou None se o teste já tinha sido dado."""
    agora = agora_br()
    with get_conn() as conn:
        cur = conn.cursor()
        cur.execute(
            "UPDATE usuarios SET teste_plano_em = ? WHERE id = ? AND teste_plano_em IS NULL",
            (agora, usuario_id),
        )
        if cur.rowcount == 0:
            return None
    return conceder_plano(usuario_id, dias=dias, origem="teste")


def listar_assinantes():
    """Contas com o Conduta+ valendo agora, a que termina antes primeiro."""
    with get_conn() as conn:
        return [dict(r) for r in conn.execute("""
            SELECT id, email, nome, plano_ate, plano_origem
            FROM usuarios
            WHERE plano_ate > ?
            ORDER BY plano_ate
        """, (agora_br(),)).fetchall()]


def contar_simulados_recentes(*, usuario_id, dias=7):
    """Simulados que a conta começou nos últimos `dias`: a conta grátis tem um
    por semana."""
    desde = (agora_br() - datetime.timedelta(days=dias)).isoformat()
    with get_conn() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS total FROM simulados WHERE usuario_id = ? AND iniciado_em >= ?",
            (usuario_id, desde),
        ).fetchone()
        return row["total"]

