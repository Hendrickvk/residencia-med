"""
A porta do admin no app (api/routers/admin.py).

O teste central percorre **toda** rota `/admin` registrada no app — as de hoje
e as das próximas etapas — e cobra que anônimo, aluna e admin que entrou por
senha recebam 404, o mesmo de uma rota que não existe. Uma rota nova que
esqueça a checagem quebra este arquivo, não a produção.

O Google é falso aqui, como em test_google.py.
"""

import datetime
import re
import uuid

import psycopg2
import pytest
from fastapi.testclient import TestClient

from conduta import db
from api.main import app
from api.routers import admin as admin_router
from api.routers import auth as auth_router
from api.routers import google as google_router
from api.security import COOKIE_NOME, criar_token
from tests.test_google import CLIENT_ID, _google_devolve, _ida_e_volta

ORIGEM = auth_router.APP_URL


@pytest.fixture()
def contas(monkeypatch):
    """Liga o Google, põe um e-mail novo no ADMIN_EMAILS e apaga, no fim, as
    contas criadas. Devolve uma função que sorteia e-mails de teste."""
    monkeypatch.setenv("GOOGLE_CLIENT_ID", CLIENT_ID)
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "segredo-de-teste")
    emails = []
    admins = set()
    monkeypatch.setattr(db, "emails_admin", lambda: set(admins))
    avisos = []
    monkeypatch.setattr(google_router, "enviar_email", lambda *a, **k: avisos.append(a) or True)
    admin_router._USOS.clear()

    def novo(admin=False):
        email = f"pytest_admin_{uuid.uuid4().hex[:10]}@teste.local"
        emails.append(email)
        if admin:
            admins.add(email)
        return email

    novo.avisos = avisos
    yield novo
    admin_router._USOS.clear()
    with db.get_conn() as conn:
        for email in emails:
            conn.execute("DELETE FROM usuarios WHERE email = ?", (email,))


def _entrar_pelo_google(client, monkeypatch, email):
    _google_devolve(monkeypatch, email=email)
    r = _ida_e_volta(client)
    assert r.status_code == 303, r.text
    return db.obter_usuario_por_email(email)


def _entrar_pela_senha(client, email):
    r = client.post("/auth/signup", json={"email": email, "senha": "senha-de-teste-123"})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _todas_as_rotas(rotas=None):
    """(métodos, caminho) de toda rota do app, achatando os routers incluídos.
    O FastAPI 0.141 guarda cada `include_router` num `_IncludedRouter`
    preguiçoso, e `app.routes` deixou de listar as rotas dele: um laço simples
    devolvia lista vazia e o teste de varredura passava sem testar nada."""
    achadas = []
    for rota in app.routes if rotas is None else rotas:
        contextos = getattr(rota, "effective_route_contexts", None)
        if contextos is not None:
            achadas.extend((set(c.methods or ()), c.path) for c in contextos())
        elif getattr(rota, "path", None) is not None:
            achadas.append((set(getattr(rota, "methods", None) or ()), rota.path))
    return achadas


def _rotas_admin():
    """(método, caminho com os parâmetros preenchidos) de toda rota /admin."""
    rotas = []
    for metodos, caminho in _todas_as_rotas():
        if not caminho.startswith("/admin"):
            continue
        concreto = re.sub(r"\{[^}]+\}", "1", caminho)
        rotas.extend((m, concreto) for m in sorted(metodos) if m != "HEAD")
    return rotas


def _pedir(client, metodo, caminho, **extra):
    corpo = {} if metodo not in ("GET", "DELETE") else None
    return client.request(metodo, caminho, json=corpo, headers={"Origin": ORIGEM}, **extra)


def test_a_varredura_enxerga_todas_as_rotas():
    """Trava contra a varredura ficar cega de novo: tudo o que o OpenAPI do
    app publica tem de estar na lista que os testes abaixo percorrem."""
    vistas = {(m, c) for metodos, c in _todas_as_rotas() for m in metodos}
    publicadas = {(m.upper(), c) for c, ops in app.openapi()["paths"].items() for m in ops}
    assert publicadas and publicadas <= vistas, sorted(publicadas - vistas)
    assert ("GET", "/admin/sessao") in _rotas_admin()
    assert ("POST", "/admin/sair") in _rotas_admin()


def test_toda_rota_admin_recusa_anonimo_aluna_e_admin_por_senha(contas):
    rotas = _rotas_admin()
    with TestClient(app) as anonimo:
        for metodo, caminho in rotas:
            assert _pedir(anonimo, metodo, caminho).status_code == 404, (metodo, caminho, "anônimo")

    with TestClient(app) as aluna:
        _entrar_pela_senha(aluna, contas())
        for metodo, caminho in rotas:
            assert _pedir(aluna, metodo, caminho).status_code == 404, (metodo, caminho, "aluna")

    # E-mail da lista, senha certa: continua 404. Senha nunca abre o admin.
    with TestClient(app) as admin_por_senha:
        _entrar_pela_senha(admin_por_senha, contas(admin=True))
        for metodo, caminho in rotas:
            assert _pedir(admin_por_senha, metodo, caminho).status_code == 404, (metodo, caminho, "senha")


def test_toda_rota_admin_existe_para_a_admin_do_google(contas, monkeypatch):
    """O lado de lá do teste acima: as mesmas rotas, com a admin de verdade,
    não dão 404 — senão o 404 acima poderia ser só rota que não existe."""
    for metodo, caminho in _rotas_admin():
        # Uma conta nova por rota: sem zerar, o teto de cadastros por IP corta
        # o login a partir da sexta e a rota "some" para o teste.
        auth_router._TENTATIVAS_LOGIN.clear()
        with TestClient(app) as client:
            _entrar_pelo_google(client, monkeypatch, contas(admin=True))
            r = _pedir(client, metodo, caminho)
            assert r.status_code != 404, (metodo, caminho, r.status_code, r.text)


def test_aluna_pelo_google_nao_vira_admin(contas, monkeypatch):
    with TestClient(app) as client:
        usuario = _entrar_pelo_google(client, monkeypatch, contas())
        assert client.get("/admin/sessao").status_code == 404
    with db.get_conn() as conn:
        assert conn.execute("SELECT 1 FROM admin_sessoes WHERE usuario_id = ?", (usuario["id"],)).fetchone() is None
    assert contas.avisos == []


def test_admin_pelo_google_entra_registra_e_recebe_aviso(contas, monkeypatch):
    email = contas(admin=True)
    with TestClient(app) as client:
        usuario = _entrar_pelo_google(client, monkeypatch, email)
        r = client.get("/admin/sessao")
        assert r.status_code == 200, r.text
        assert r.json() == {"email": email, "ociosidade_minutos": 120}
    with db.get_conn() as conn:
        acao = conn.execute(
            "SELECT acao, email, ip FROM admin_acoes WHERE usuario_id = ? ORDER BY id DESC LIMIT 1", (usuario["id"],)
        ).fetchone()
    assert acao["acao"] == "login" and acao["email"] == email and acao["ip"]
    assert len(contas.avisos) == 1
    para, assunto, texto, html = contas.avisos[0]
    assert para == email and "admin" in assunto and acao["ip"] in texto


def test_token_do_google_sem_sessao_de_admin_nao_abre(contas, monkeypatch):
    """Um token `via=google` forjado com a chave certa mas um `sid` que não está
    no banco (ou sem `sid`) não passa: a sessão de admin vive no servidor."""
    with TestClient(app) as client:
        usuario = _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        sem_sid = criar_token(usuario["id"], usuario["token_version"], via="google")
        client.cookies.set(COOKIE_NOME, sem_sid)
        assert client.get("/admin/sessao").status_code == 404
        sid_inventado = criar_token(usuario["id"], usuario["token_version"], via="google", sid="inventado")
        client.cookies.set(COOKIE_NOME, sid_inventado)
        assert client.get("/admin/sessao").status_code == 401


def test_admin_cai_com_duas_horas_sem_uso(contas, monkeypatch):
    with TestClient(app) as client:
        usuario = _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        assert client.get("/admin/sessao").status_code == 200

        def recuar(minutos):
            with db.get_conn() as conn:
                conn.execute(
                    "UPDATE admin_sessoes SET ultimo_uso = ? WHERE usuario_id = ?",
                    (db.agora_br() - datetime.timedelta(minutes=minutos), usuario["id"]),
                )

        recuar(119)
        assert client.get("/admin/sessao").status_code == 200  # e o uso renova o prazo
        recuar(121)
        r = client.get("/admin/sessao")
        assert r.status_code == 401 and "Google" in r.json()["detail"]
        # Vencida não renova: tentar de novo continua 401.
        assert client.get("/admin/sessao").status_code == 401
        # A conta segue logada no app como aluna.
        assert client.get("/me").status_code == 200


def test_sair_do_admin_encerra_so_o_admin(contas, monkeypatch):
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        assert client.post("/admin/sair", headers={"Origin": ORIGEM}).status_code == 200
        assert client.get("/admin/sessao").status_code == 401
        assert client.get("/me").status_code == 200


def test_logout_do_app_derruba_o_admin(contas, monkeypatch):
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        token = client.cookies.get(COOKIE_NOME)
        client.post("/auth/logout")
        client.cookies.set(COOKIE_NOME, token)  # quem copiou o cookie antes
        assert client.get("/admin/sessao").status_code == 404


def test_gravacao_exige_origem_do_app(contas, monkeypatch):
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        assert client.post("/admin/sair").status_code == 403
        assert client.post("/admin/sair", headers={"Origin": "https://outro.site"}).status_code == 403
        assert client.post("/admin/sair", headers={"Origin": ORIGEM}).status_code == 200


def test_limites_de_leitura_e_gravacao(contas, monkeypatch):
    monkeypatch.setattr(admin_router, "LEITURAS_POR_MINUTO", 3)
    monkeypatch.setattr(admin_router, "GRAVACOES_POR_MINUTO", 0)
    with TestClient(app) as client:
        _entrar_pelo_google(client, monkeypatch, contas(admin=True))
        assert [client.get("/admin/sessao").status_code for _ in range(4)] == [200, 200, 200, 429]
        # Leituras e gravações têm baldes separados: esgotar as leituras não
        # mexe nas gravações, e a gravação acima do limite não chega a rodar.
        assert client.post("/admin/sair", headers={"Origin": ORIGEM}).status_code == 429
        monkeypatch.setattr(admin_router, "LEITURAS_POR_MINUTO", 120)
        assert client.get("/admin/sessao").status_code == 200


def test_valores_dos_limites():
    assert (admin_router.LEITURAS_POR_MINUTO, admin_router.GRAVACOES_POR_MINUTO) == (120, 30)


def test_limite_extra_conta_por_acao():
    from types import SimpleNamespace
    from fastapi import HTTPException

    admin_router._USOS.clear()
    req = SimpleNamespace(state=SimpleNamespace(admin={"id": -1}))
    arquivar = admin_router.limite_extra("arquivar", 10, 3600)
    for _ in range(10):
        arquivar(req)
    with pytest.raises(HTTPException) as erro:
        arquivar(req)
    assert erro.value.status_code == 429
    # Outra ação tem o seu próprio balde.
    admin_router.limite_extra("importar", 10, 3600)(req)
    # Fora do router de admin (sem `request.state.admin`), falha fechada.
    with pytest.raises(HTTPException) as erro:
        arquivar(SimpleNamespace(state=SimpleNamespace()))
    assert erro.value.status_code == 404
    admin_router._USOS.clear()


def test_auditoria_so_aceita_insercao():
    marca = f"pytest-{uuid.uuid4().hex}"
    db.registrar_acao_admin(usuario_id=None, email="pytest@teste.local", acao="teste", alvo=marca,
                            antes={"a": 1}, depois={"imagem": b"\x89PNG", "em": datetime.date(2026, 12, 8)})
    with db.get_conn() as conn:
        linha = conn.execute("SELECT antes, depois FROM admin_acoes WHERE alvo = ?", (marca,)).fetchone()
    assert linha["antes"] == {"a": 1}
    assert linha["depois"] == {"imagem": {"base64": "iVBORw=="}, "em": "2026-12-08"}
    for sql in ("UPDATE admin_acoes SET acao = 'x' WHERE alvo = ?", "DELETE FROM admin_acoes WHERE alvo = ?"):
        with pytest.raises(psycopg2.Error, match="apenas INSERT"):
            with db.get_conn() as conn:
                conn.execute(sql, (marca,))
    with pytest.raises(psycopg2.Error, match="apenas INSERT"):
        with db.get_conn() as conn:
            conn.execute("TRUNCATE admin_acoes")


def test_token_antigo_sem_via_vale_no_app_e_conta_como_senha(contas):
    """Tokens emitidos antes deste campo continuam abrindo o app (ninguém é
    deslogado no deploy) e nunca abrem o admin."""
    import jwt
    from api.security import JWT_ALGORITHM, JWT_SECRET, ler_sessao

    antigo = jwt.encode({"sub": "1", "tv": 0, "exp": datetime.datetime.now(datetime.timezone.utc)
                         + datetime.timedelta(hours=1)}, JWT_SECRET, algorithm=JWT_ALGORITHM)
    assert ler_sessao(antigo)["via"] == "senha"
