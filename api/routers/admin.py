"""
Admin no app (`/api/admin`), no lugar do Streamlit — etapa 1: a porta.

Quem passa, conferido aqui no router, para nenhuma rota de admin depender de
lembrar de pôr a checagem (o `tests/test_admin_acesso.py` percorre toda rota
`/admin` do app e cobra isso):

1. Sessão válida (token assinado, `token_version` em dia).
2. E-mail no `ADMIN_EMAILS` **e** sessão aberta pelo Google, com `sid` de
   admin. Senha nunca abre o admin, nem a certa.
3. Sessão de admin usada há menos de 2 h (`db.ADMIN_OCIOSIDADE`).

Quem falha em 1 ou 2 recebe **404**, igual a uma rota que não existe: daqui
não se descobre nem que há admin. Quem falha em 3 já provou ser a admin (e-mail
da lista, sessão do Google), então recebe 401 com o motivo, para a tela pedir
um novo login em vez de fingir que a página sumiu.

Gravações (tudo que não é GET/HEAD) exigem ainda `Origin` igual ao do app
(`APP_URL`): o cookie é SameSite=Lax, que já barra POST vindo de outro site,
e isto é a segunda tranca, que não depende do navegador acertar o SameSite.

Limites por conta: 120 leituras e 30 gravações por minuto; ações pesadas
(arquivar, importar) somam o seu próprio limite com `limite_extra`. Contam na
memória do processo, como os do login — a API roda num processo só.
"""

import datetime
import hashlib
import json
import time
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from conduta import db
from api.routers.auth import APP_URL
from api.security import COOKIE_NOME, VIA_GOOGLE, ler_sessao
from api.serialize import questao_publica

LEITURAS_POR_MINUTO = 120
GRAVACOES_POR_MINUTO = 30
QUESTOES_POR_PAGINA = 50
METODOS_DE_LEITURA = {"GET", "HEAD", "OPTIONS"}

# ponytail: contador na memória do processo, como o do login (auth.py).
_USOS: dict[str, list[float]] = {}


def hash_sid(sid: str) -> str:
    return hashlib.sha256(sid.encode("utf-8")).hexdigest()


def _nao_encontrado() -> HTTPException:
    # A mesma resposta de uma rota inexistente no FastAPI.
    return HTTPException(status.HTTP_404_NOT_FOUND, "Not Found")


def _origem(url: str) -> str:
    partes = urlsplit(url)
    return f"{partes.scheme}://{partes.netloc}".lower()


def _contar(chave: str, maximo: int, janela_s: float) -> None:
    agora = time.monotonic()
    recentes = [t for t in _USOS.get(chave, []) if agora - t < janela_s]
    if len(recentes) >= maximo:
        _USOS[chave] = recentes
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Muitas ações em pouco tempo. Espere um pouco e tente de novo.",
        )
    recentes.append(agora)
    _USOS[chave] = recentes


def ip_de(request: Request) -> str | None:
    return request.client.host if request.client else None


def exigir_admin(request: Request) -> dict:
    token = request.cookies.get(COOKIE_NOME)
    sessao = ler_sessao(token) if token else None
    if sessao is None or sessao["via"] != VIA_GOOGLE or not sessao["sid"]:
        raise _nao_encontrado()
    usuario = db.obter_usuario(sessao["id"])
    if (usuario is None or usuario["token_version"] != sessao["tv"]
            or usuario["email"].strip().lower() not in db.emails_admin()):
        raise _nao_encontrado()

    if not db.usar_sessao_admin(hash_sid(sessao["sid"]), usuario["id"]):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "A sessão de admin expirou. Entre de novo com o Google.",
        )

    gravacao = request.method.upper() not in METODOS_DE_LEITURA
    if gravacao:
        origem = request.headers.get("origin")
        if not origem or _origem(origem) != _origem(APP_URL):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Origem não permitida.")

    if gravacao:
        _contar(f"{usuario['id']}|gravacao", GRAVACOES_POR_MINUTO, 60)
    else:
        _contar(f"{usuario['id']}|leitura", LEITURAS_POR_MINUTO, 60)

    admin = {"id": usuario["id"], "email": usuario["email"], "sid": sessao["sid"], "ip": ip_de(request)}
    request.state.admin = admin
    return admin


def limite_extra(nome: str, maximo: int, janela_s: float):
    """Limite próprio de uma ação pesada, somado ao geral de gravações. Uso:
    `dependencies=[Depends(limite_extra("arquivar", 10, 3600))]` na rota."""
    def _dependencia(request: Request):
        admin = getattr(request.state, "admin", None)
        if admin is None:  # rota fora deste router: falha fechada
            raise _nao_encontrado()
        _contar(f"{admin['id']}|{nome}", maximo, janela_s)
    return _dependencia


router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(exigir_admin)])


def admin_da_requisicao(request: Request) -> dict:
    return request.state.admin


@router.get("/sessao")
def sessao_admin(admin=Depends(admin_da_requisicao)):
    """Quem está no admin e por quanto tempo a sessão aguenta sem uso. A tela
    usa isto para saber se mostra o admin ou pede o login pelo Google."""
    return {
        "email": admin["email"],
        "ociosidade_minutos": int(db.ADMIN_OCIOSIDADE.total_seconds() // 60),
    }


@router.get("/uso")
def uso_da_plataforma():
    """Quem estuda, quanto e com o quê, as questões suspeitas e os erros que o
    app mandou. É a tela "Uso da plataforma" do Streamlit; as contas dos testes
    ficam de fora."""
    metricas = db.metricas_uso()
    # Os 14 dias inteiros, também os sem ninguém: dia vazio é informação.
    por_dia = {d["dia"]: d["ativas"] for d in metricas["ativas_por_dia"]}
    hoje = db.hoje_br()
    dias = [hoje - datetime.timedelta(days=n) for n in range(13, -1, -1)]
    return {
        **metricas,
        "ativas_por_dia": [{"dia": d, "ativas": por_dia.get(d, 0)} for d in dias],
        "suspeitas": db.questoes_suspeitas(),
        "erros": [dict(e) for e in db.erros_front_recentes()],
    }


@router.get("/relatos")
def relatos_pendentes():
    """Os relatos de erro ainda abertos, cada um com a questão inteira, para
    julgar sem sair da tela. A lista traz os 200 mais recentes; `total` diz
    quantos há."""
    return {
        "total": db.contar_relatos_pendentes(),
        "relatos": [
            {**dict(r), "alternativas": json.loads(r["alternativas"])}
            for r in db.listar_relatos(pendentes=True)
        ],
    }


@router.post("/relatos/{relato_id}/resolver")
def resolver_relato(relato_id: int, admin=Depends(admin_da_requisicao)):
    # 409 e não 404: neste router, 404 quer dizer "você não é admin".
    if not db.resolver_relato(relato_id, admin=admin):
        raise HTTPException(status.HTTP_409_CONFLICT, "Este relato já foi resolvido ou não existe mais.")
    return {"ok": True}


@router.get("/questoes")
def banco_de_questoes(
    area_id: int | None = None,
    especialidade_id: int | None = None,
    banca: str | None = Query(None, max_length=40),
    edicao: str | None = Query(None, max_length=40),
    busca: str | None = Query(None, max_length=200),
    pagina: int = Query(1, ge=1, le=10_000),
):
    total, linhas = db.listar_questoes_admin(
        area_id=area_id, especialidade_id=especialidade_id, banca=banca, edicao=edicao, busca=busca,
        limite=QUESTOES_POR_PAGINA, offset=(pagina - 1) * QUESTOES_POR_PAGINA,
    )
    return {"total": total, "por_pagina": QUESTOES_POR_PAGINA, "questoes": [dict(q) for q in linhas]}


@router.get("/questoes/filtros")
def filtros_do_banco():
    return {
        "areas": [{"id": a["id"], "nome": a["nome"]} for a in db.listar_areas()],
        "especialidades": [dict(e) for e in db.listar_especialidades() if e["total_questoes"]],
        "edicoes": [{"banca": e["banca"], "edicao": e["edicao"], "total": e["total"]}
                    for e in db.listar_edicoes_oficiais()],
    }


@router.get("/questoes/{questao_id}")
def questao_do_banco(questao_id: int):
    questao = db.obter_questao(questao_id)
    if questao is None:
        # 410 e não 404: neste router, 404 quer dizer "você não é admin".
        raise HTTPException(status.HTTP_410_GONE, "Não há questão com este id.")
    return questao_publica(questao, db.provas_das_questoes([questao_id]))


@router.post("/sair")
def sair_do_admin(admin=Depends(admin_da_requisicao)):
    """Encerra só o admin: a conta continua logada no app como aluna."""
    db.encerrar_sessao_admin(hash_sid(admin["sid"]))
    db.registrar_acao_admin(usuario_id=admin["id"], email=admin["email"], acao="logout", ip=admin["ip"])
    return {"ok": True}
