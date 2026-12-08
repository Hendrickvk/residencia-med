"""
Entrar com o Google (api/routers/google.py). O Google em si é falso aqui: a
troca do código devolve um `id_token` montado pelo teste. O que se prende é o
que é nosso: o `state`, as claims conferidas, quem vira qual conta, e que uma
conta não confirmada perde a senha quando o Google prova o e-mail.
"""

import time
import uuid
from urllib.parse import parse_qs, urlparse

import jwt
import pytest
from fastapi.testclient import TestClient

from conduta import db
from api.main import app
from api.routers import google
from api.security import COOKIE_NOME, hash_senha

CLIENT_ID = "pytest-client.apps.googleusercontent.com"


@pytest.fixture()
def google_ligado(monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", CLIENT_ID)
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "segredo-de-teste")
    emails = []
    yield emails
    with db.get_conn() as conn:
        for email in emails:
            conn.execute("DELETE FROM usuarios WHERE email = ?", (email,))


def _novo_email(emails):
    email = f"pytest_google_{uuid.uuid4().hex[:10]}@teste.local"
    emails.append(email)
    return email


class _RespostaFalsa:
    def __init__(self, claims):
        self.status_code = 200
        self._token = jwt.encode(claims, "chave-falsa-so-para-o-teste-32bytes", algorithm="HS256")

    def json(self):
        return {"id_token": self._token}


def _google_devolve(monkeypatch, **claims):
    base = {"iss": "https://accounts.google.com", "aud": CLIENT_ID, "exp": int(time.time()) + 300,
            "sub": f"sub-{uuid.uuid4().hex}", "email_verified": True}
    base.update(claims)
    monkeypatch.setattr(google.httpx, "post", lambda *a, **k: _RespostaFalsa(base))
    return base


def _ida_e_volta(client, proximo=None):
    r = client.get("/auth/google/iniciar", params={"proximo": proximo} if proximo else None,
                   follow_redirects=False)
    assert r.status_code == 303, r.text
    destino = urlparse(r.headers["location"])
    assert destino.netloc == "accounts.google.com"
    state = parse_qs(destino.query)["state"][0]
    return client.get("/auth/google/retorno", params={"code": "codigo", "state": state}, follow_redirects=False)


def test_sem_configuracao_o_botao_nao_aparece(monkeypatch):
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_SECRET", raising=False)
    with TestClient(app) as client:
        assert client.get("/auth/google").json() == {"ativo": False}
        assert client.get("/auth/google/iniciar", follow_redirects=False).status_code == 404


def test_conta_nova_entra_confirmada(google_ligado, monkeypatch):
    email = _novo_email(google_ligado)
    claims = _google_devolve(monkeypatch, email=email, given_name="Ana")
    with TestClient(app) as client:
        assert client.get("/auth/google").json() == {"ativo": True}
        r = _ida_e_volta(client, proximo="/praticar")
        assert r.status_code == 303
        assert r.headers["location"].endswith("/praticar")
        assert COOKIE_NOME in r.cookies
        me = client.get("/me")
        assert me.status_code == 200, me.text
        assert me.json()["email"] == email and me.json()["email_confirmado"] is True
        assert me.json()["nome"] == "Ana"
    usuario = db.obter_usuario_por_email(email)
    assert usuario["google_sub"] == claims["sub"]


def test_state_errado_nao_entra(google_ligado, monkeypatch):
    _google_devolve(monkeypatch, email=_novo_email(google_ligado))
    with TestClient(app) as client:
        client.get("/auth/google/iniciar", follow_redirects=False)
        r = client.get("/auth/google/retorno", params={"code": "c", "state": "outro"}, follow_redirects=False)
        assert r.status_code == 303 and r.headers["location"].endswith("/login?google=erro")
        assert COOKIE_NOME not in r.cookies
        # Sem o cookie do `iniciar` (outro navegador, outro site) também não.
        client.cookies.clear()
        r = client.get("/auth/google/retorno", params={"code": "c", "state": "x"}, follow_redirects=False)
        assert r.headers["location"].endswith("/login?google=erro")


@pytest.mark.parametrize("estrago", [
    {"email_verified": False},
    {"aud": "outro-cliente"},
    {"iss": "https://falso.example"},
    {"exp": 1},
])
def test_claims_que_nao_valem(google_ligado, monkeypatch, estrago):
    email = _novo_email(google_ligado)
    _google_devolve(monkeypatch, email=email, **estrago)
    with TestClient(app) as client:
        r = _ida_e_volta(client)
        assert r.headers["location"].endswith("/login?google=erro")
    assert db.obter_usuario_por_email(email) is None


def test_conta_nao_confirmada_perde_a_senha(google_ligado, monkeypatch):
    """Alguém cadastrou o e-mail dela com uma senha dele e esperou. Quando a
    dona entra pelo Google, aquela senha deixa de valer."""
    email = _novo_email(google_ligado)
    usuario_id = db.criar_usuario(email, hash_senha("senha-do-intruso"))
    _google_devolve(monkeypatch, email=email)
    with TestClient(app) as client:
        r = _ida_e_volta(client)
        assert r.headers["location"].endswith("/painel")
        client.cookies.clear()
        r = client.post("/auth/login", json={"email": email, "senha": "senha-do-intruso"})
        assert r.status_code == 401
    usuario = db.obter_usuario(usuario_id)
    assert usuario["email_confirmado_em"] is not None and usuario["token_version"] == 1


def test_conta_confirmada_mantem_a_senha_e_o_sub_vale_depois(google_ligado, monkeypatch):
    email = _novo_email(google_ligado)
    usuario_id = db.criar_usuario(email, hash_senha("senha-da-dona"))
    with db.get_conn() as conn:
        conn.execute("UPDATE usuarios SET email_confirmado_em = ? WHERE id = ?", (db.agora_br(), usuario_id))
    claims = _google_devolve(monkeypatch, email=email)
    with TestClient(app) as client:
        _ida_e_volta(client)
        assert client.get("/me").json()["id"] == usuario_id
        client.cookies.clear()
        assert client.post("/auth/login", json={"email": email, "senha": "senha-da-dona"}).status_code == 200

        # Trocou o e-mail no Google: o `sub` continua levando à mesma conta.
        client.cookies.clear()
        _google_devolve(monkeypatch, email="outro_endereco@teste.local", sub=claims["sub"])
        _ida_e_volta(client)
        assert client.get("/me").json()["id"] == usuario_id


def test_destino_so_do_proprio_app():
    assert google._destino_seguro("/praticar") == "/praticar"
    for ruim in ("//evil.example", "https://evil.example", "/\\evil.example", None, ""):
        assert google._destino_seguro(ruim) == "/painel"
