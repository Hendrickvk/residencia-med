"""
Entrar com o Google (desde 2026-12-07).

Fluxo de código de autorização, todo no servidor, sem SDK do Google no front:

1. O botão "Continuar com o Google" é um link para `GET /auth/google/iniciar`,
   que guarda um `state` aleatório num cookie e manda o navegador ao Google.
2. O Google volta para `GET /auth/google/retorno` com `code` e `state`. Se o
   `state` não bate com o cookie, para (é o que impede outro site de logar a
   aluna na conta *dele*). O `code` é trocado pelo `id_token` direto com o
   Google, por HTTPS e com o segredo do cliente.
3. `db.entrar_com_google` acha ou cria a conta, e a sessão é o mesmo cookie do
   login por senha. O navegador volta para o app.

Configuração, só por variável de ambiente (o repositório é público):
`GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`. Sem as duas, o botão não aparece
(`GET /auth/google` diz `ativo: false`) e as rotas respondem 404. O endereço de
retorno é `APP_URL` + `/api/auth/google/retorno`, o mesmo que tem de estar
cadastrado no Google Cloud; `GOOGLE_REDIRECT_URI` troca isso (no
desenvolvimento, a API está em outra porta). Passo a passo em DEPLOY.md.
"""

import hmac
import os
import secrets
import time
from urllib.parse import urlencode

import httpx
import jwt
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, status
from fastapi.responses import RedirectResponse

from conduta import db
from api.routers.auth import (
    APP_URL, JANELA_SIGNUP_S, MAX_SIGNUPS_IP, _bloqueado, _chave_ip,
    _definir_cookie_sessao, _registrar_tentativa,
)
from api.email import enviar_email
from api.email_modelo import login_admin
from api.routers.admin import hash_sid, ip_de
from api.security import COOKIE_SECURE, VIA_GOOGLE, hash_senha

router = APIRouter(prefix="/auth/google", tags=["auth"])

URL_AUTORIZAR = "https://accounts.google.com/o/oauth2/v2/auth"
URL_TOKEN = "https://oauth2.googleapis.com/token"
EMISSORES = {"accounts.google.com", "https://accounts.google.com"}
COOKIE_STATE = "conduta_google_state"
STATE_VALIDO_S = 600
DESTINO_PADRAO = "/painel"


def _config():
    """(client_id, client_secret, redirect_uri), ou None se não configurado.
    Lido a cada pedido, e não no import, para o teste poder ligar e desligar."""
    client_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    client_secret = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
    if not client_id or not client_secret:
        return None
    redirect = os.environ.get("GOOGLE_REDIRECT_URI", "").strip() or f"{APP_URL}/api/auth/google/retorno"
    return client_id, client_secret, redirect


def _destino_seguro(proximo: str | None) -> str:
    """Só caminho do próprio app: `//outro.site` e `https://...` viram o
    Painel, senão o botão de login viraria um redirecionador aberto."""
    if proximo and proximo.startswith("/") and not proximo.startswith("//") and "\\" not in proximo:
        return proximo
    return DESTINO_PADRAO


def _falhou(motivo: str = "erro") -> RedirectResponse:
    resposta = RedirectResponse(f"{APP_URL}/login?google={motivo}", status_code=status.HTTP_303_SEE_OTHER)
    resposta.delete_cookie(COOKIE_STATE, path="/")
    return resposta


@router.get("")
def disponivel():
    """O front pergunta antes de mostrar o botão."""
    return {"ativo": _config() is not None}


@router.get("/iniciar")
def iniciar(proximo: str | None = None):
    config = _config()
    if config is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entrar com o Google não está ligado.")
    client_id, _, redirect = config
    state = secrets.token_urlsafe(24)
    url = URL_AUTORIZAR + "?" + urlencode({
        "client_id": client_id,
        "redirect_uri": redirect,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "prompt": "select_account",
    })
    resposta = RedirectResponse(url, status_code=status.HTTP_303_SEE_OTHER)
    # `lax`: o cookie volta na navegação de topo que o Google faz de volta para
    # cá. O destino vai junto no cookie, e não no `state`, para o `state` ser só
    # um segredo a comparar.
    resposta.set_cookie(
        COOKIE_STATE, f"{state}|{int(time.time())}|{_destino_seguro(proximo)}",
        httponly=True, samesite="lax", secure=COOKIE_SECURE, max_age=STATE_VALIDO_S, path="/",
    )
    return resposta


def _trocar_codigo(code: str, config) -> dict | None:
    """Troca o `code` pelo `id_token` e devolve as claims, ou None.

    A assinatura do `id_token` não é conferida, e pode não ser: ele veio do
    próprio Google, nesta conexão HTTPS autenticada com o segredo do cliente,
    e não pelo navegador (é o que a documentação do Google diz para este
    fluxo). O que se confere é para quem ele foi emitido, por quem, e se vale."""
    client_id, client_secret, redirect = config
    try:
        r = httpx.post(URL_TOKEN, data={
            "code": code,
            "client_id": client_id,
            "client_secret": client_secret,
            "redirect_uri": redirect,
            "grant_type": "authorization_code",
        }, timeout=10)
        if r.status_code != 200:
            return None
        claims = jwt.decode(r.json()["id_token"], options={"verify_signature": False})
    except (httpx.HTTPError, KeyError, ValueError, jwt.PyJWTError):
        return None
    if claims.get("aud") != client_id or claims.get("iss") not in EMISSORES:
        return None
    if int(claims.get("exp", 0)) < time.time():
        return None
    if not claims.get("sub") or not claims.get("email") or claims.get("email_verified") is not True:
        return None
    return claims


@router.get("/retorno")
def retorno(request: Request, tarefas: BackgroundTasks, code: str | None = None, state: str | None = None,
            error: str | None = None):
    config = _config()
    if config is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entrar com o Google não está ligado.")
    # Ela clicou em "Cancelar" no Google: volta ao login sem mensagem de erro.
    if error:
        return _falhou("cancelado")
    guardado = (request.cookies.get(COOKIE_STATE) or "").split("|", 2)
    if len(guardado) != 3 or not code or not state:
        return _falhou()
    state_cookie, criado, destino = guardado
    if not hmac.compare_digest(state_cookie, state) or time.time() - int(criado or 0) > STATE_VALIDO_S:
        return _falhou()

    claims = _trocar_codigo(code, config)
    if claims is None:
        return _falhou()

    # Conta nova pelo Google também conta no limite de cadastros por IP; quem
    # já tem conta entra sempre.
    chave = _chave_ip(request)
    if (not db.conta_do_google_existe(claims["sub"], claims["email"])
            and _bloqueado(chave, MAX_SIGNUPS_IP, JANELA_SIGNUP_S)):
        return _falhou("limite")
    try:
        usuario, criada = db.entrar_com_google(
            claims["sub"], claims["email"], hash_senha(secrets.token_urlsafe(32)),
            nome=claims.get("given_name"),
        )
    except Exception:
        # Duas abas criando a mesma conta ao mesmo tempo esbarram no UNIQUE.
        return _falhou()
    if criada:
        _registrar_tentativa(chave)

    # Quem está no ADMIN_EMAILS ganha também a sessão de admin (api/routers/
    # admin.py), e um e-mail avisando da entrada: é o que faz uma entrada que
    # não foi dela aparecer na hora, e não no próximo relatório.
    sid = None
    if usuario["email"].strip().lower() in db.emails_admin():
        sid = secrets.token_urlsafe(32)
        ip = ip_de(request)
        db.abrir_sessao_admin(usuario["id"], hash_sid(sid), email=usuario["email"], ip=ip)
        assunto, texto, html = login_admin(quando=db.agora_br(), ip=ip)
        tarefas.add_task(enviar_email, usuario["email"], assunto, texto, html)

    resposta = RedirectResponse(f"{APP_URL}{_destino_seguro(destino)}", status_code=status.HTTP_303_SEE_OTHER)
    resposta.delete_cookie(COOKIE_STATE, path="/")
    _definir_cookie_sessao(resposta, usuario["id"], usuario["token_version"], via=VIA_GOOGLE, sid=sid)
    return resposta
