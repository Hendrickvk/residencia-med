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

import base64
import binascii
import datetime
import hashlib
import json
import time
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from starlette.concurrency import run_in_threadpool

from conduta import db, importador_questoes, plano
from api.routers.auth import APP_URL
from api.schemas import IMAGEM_MAX_BYTES, CortesiaIn, MarcaExplicacaoIn, QuestaoAdminIn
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


@router.get("/assinantes")
def listar_assinantes():
    """Quem tem o Conduta+ agora, e se a cobrança está ligada (com ela
    desligada, todo mundo tem o que o plano dá, mas só estes têm data)."""
    return {"cobranca": plano.cobranca_ligada(), "assinantes": db.listar_assinantes()}


@router.post("/assinantes")
def dar_cortesia(dados: CortesiaIn, admin=Depends(admin_da_requisicao)):
    """Conduta+ de cortesia por `dias`, somado ao que a conta já tem."""
    usuario = db.obter_usuario_por_email(dados.email)
    # 409 e não 404: neste router, 404 quer dizer "você não é admin".
    if usuario is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Nenhuma conta com esse e-mail.")
    ate = db.conceder_plano(usuario["id"], dias=dados.dias, origem="cortesia", por=admin["email"])
    return {"id": usuario["id"], "email": usuario["email"], "plano_ate": ate}


@router.delete("/assinantes/{usuario_id}", status_code=status.HTTP_204_NO_CONTENT)
def tirar_plano(usuario_id: int, admin=Depends(admin_da_requisicao)):
    if not db.remover_plano(usuario_id, por=admin["email"]):
        raise HTTPException(status.HTTP_409_CONFLICT, "Conta não encontrada.")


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
    arquivadas: bool = False,
    pagina: int = Query(1, ge=1, le=10_000),
):
    total, linhas = db.listar_questoes_admin(
        area_id=area_id, especialidade_id=especialidade_id, banca=banca, edicao=edicao, busca=busca,
        arquivadas=arquivadas, limite=QUESTOES_POR_PAGINA, offset=(pagina - 1) * QUESTOES_POR_PAGINA,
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


@router.get("/questoes/formulario")
def opcoes_do_formulario():
    """As escolhas do formulário de questão. Grande área, especialidade e tema
    são fixos (db.TAXONOMIA e db.TEMAS) e não se criam pela tela."""
    return {
        "areas": [{"id": a["id"], "nome": a["nome"]} for a in db.listar_areas()],
        "especialidades": [{"id": e["id"], "area_id": e["area_id"], "nome": e["nome"]}
                           for e in db.listar_especialidades()],
        "temas": [dict(t) for t in db.listar_todos_os_temas()],
        "tipos": list(db.TIPOS_PERGUNTA),
    }


def _invalida(mensagem: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, mensagem)


def _ler_imagem(texto: str) -> tuple[bytes, str]:
    """A figura enviada, com o tipo decidido pelo conteúdo: o que o navegador
    diz sobre o arquivo não conta. SVG e GIF ficam de fora."""
    try:
        dados = base64.b64decode(texto, validate=True)
    except (binascii.Error, ValueError):
        raise _invalida("A imagem chegou corrompida. Escolha o arquivo de novo.")
    if len(dados) > IMAGEM_MAX_BYTES:
        raise _invalida("A imagem passa de 2 MB.")
    if dados.startswith(b"\x89PNG\r\n\x1a\n"):
        return dados, "image/png"
    if dados.startswith(b"\xff\xd8\xff"):
        return dados, "image/jpeg"
    if dados[:4] == b"RIFF" and dados[8:12] == b"WEBP":
        return dados, "image/webp"
    raise _invalida("A imagem precisa ser PNG, JPEG ou WebP.")


def _campos_da_questao(dados: QuestaoAdminIn, atual) -> dict:
    """Valida o formulário e devolve as colunas a gravar. `atual` é a questão
    que está sendo editada, ou None."""
    enunciado = dados.enunciado.strip()
    if not enunciado:
        raise _invalida("Escreva o enunciado.")
    alternativas = {letra: dados.alternativas.get(letra, "").strip() for letra in "ABCDE"}
    alternativas = {letra: texto for letra, texto in alternativas.items() if texto}
    if not set("ABCD") <= alternativas.keys():
        raise _invalida("Preencha as alternativas A a D.")
    if any(len(texto) > 2_000 for texto in alternativas.values()):
        raise _invalida("Uma alternativa passa de 2.000 caracteres.")
    if dados.resposta_correta not in alternativas:
        raise _invalida("O gabarito precisa ser uma das alternativas preenchidas.")
    if dados.tipo_pergunta not in db.TIPOS_PERGUNTA:
        raise _invalida("Escolha o tipo de pergunta.")

    if dados.area_id not in [a["id"] for a in db.listar_areas()]:
        raise _invalida("Escolha a área.")
    if dados.especialidade_id is not None and dados.especialidade_id not in [
            e["id"] for e in db.listar_especialidades(dados.area_id)]:
        raise _invalida("A especialidade não é dessa área.")
    # Uma questão antiga pode apontar para um assunto fora da lista fixa: manter
    # o que já está gravado não é escolher um tema novo.
    mantem_tema = atual is not None and (dados.subtopico_id, dados.area_id) == (atual["subtopico_id"], atual["area_id"])
    if dados.subtopico_id is not None and not mantem_tema and dados.subtopico_id not in [
            t["id"] for t in db.listar_temas(dados.area_id, dados.especialidade_id)]:
        raise _invalida("O tema não é dessa área ou especialidade.")

    banca, ano = dados.banca.strip(), dados.ano
    # Em questão de caderno oficial, banca e ano vêm da prova e não se editam:
    # os filtros leem estas colunas e os cadernos, e os dois têm de concordar.
    if atual is not None and db.provas_das_questoes([atual["id"]]):
        banca, ano = atual["banca"], atual["ano"]

    return {
        "area_id": dados.area_id, "especialidade_id": dados.especialidade_id, "subtopico_id": dados.subtopico_id,
        "enunciado": enunciado, "alternativas": alternativas, "resposta_correta": dados.resposta_correta,
        "explicacao": dados.explicacao.strip(), "banca": banca, "ano": ano, "tipo_pergunta": dados.tipo_pergunta,
    }


@router.post("/questoes", status_code=status.HTTP_201_CREATED)
def criar_questao(dados: QuestaoAdminIn, admin=Depends(admin_da_requisicao)):
    campos = _campos_da_questao(dados, None)
    imagem = _ler_imagem(dados.imagem_base64) if dados.imagem_base64 else None
    if db.questao_ja_existe(campos["area_id"], campos["enunciado"]):
        raise HTTPException(status.HTTP_409_CONFLICT, "Já há uma questão com este enunciado nesta área.")
    return {"id": db.salvar_questao_admin(None, campos, admin=admin, imagem=imagem)}


@router.put("/questoes/{questao_id}")
def editar_questao(questao_id: int, dados: QuestaoAdminIn, admin=Depends(admin_da_requisicao)):
    atual = db.obter_questao(questao_id)
    if atual is None:
        raise HTTPException(status.HTTP_410_GONE, "Não há questão com este id.")
    campos = _campos_da_questao(dados, atual)
    imagem = _ler_imagem(dados.imagem_base64) if dados.imagem_base64 else None
    if db.salvar_questao_admin(questao_id, campos, admin=admin, imagem=imagem,
                               remover_imagem=dados.remover_imagem) is None:
        raise HTTPException(status.HTTP_410_GONE, "Não há questão com este id.")
    return {"id": questao_id}


@router.get("/questoes/{questao_id}")
def questao_do_banco(questao_id: int):
    questao = db.obter_questao(questao_id)
    if questao is None:
        # 410 e não 404: neste router, 404 quer dizer "você não é admin".
        raise HTTPException(status.HTTP_410_GONE, "Não há questão com este id.")
    return {**questao_publica(questao, db.provas_das_questoes([questao_id])), "arquivada_em": questao["arquivada_em"]}


def _mudar_arquivo(questao_id: int, arquivar: bool, admin: dict):
    if not db.arquivar_questao_admin(questao_id, arquivar=arquivar, admin=admin):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Essa questão já está arquivada ou não existe." if arquivar else "Essa questão não está arquivada.",
        )
    return {"ok": True}


@router.post("/questoes/{questao_id}/arquivar", dependencies=[Depends(limite_extra("arquivar", 10, 3600))])
def arquivar_questao(questao_id: int, admin=Depends(admin_da_requisicao)):
    return _mudar_arquivo(questao_id, True, admin)


@router.post("/questoes/{questao_id}/restaurar")
def restaurar_questao(questao_id: int, admin=Depends(admin_da_requisicao)):
    return _mudar_arquivo(questao_id, False, admin)


@router.get("/questoes/importar/modelo")
def modelo_de_planilha():
    return Response(
        importador_questoes.gerar_template_bytes(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="modelo_importacao_questoes.xlsx"'},
    )


async def _arquivo_enviado(request: Request) -> bytes:
    """O corpo é o arquivo cru, lido aos pedaços para parar no teto."""
    maximo = importador_questoes.ARQUIVO_MAX_BYTES
    grande = HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "Arquivo grande demais. O teto é 5 MB.")
    if int(request.headers.get("content-length") or 0) > maximo:
        raise grande
    dados = bytearray()
    async for bloco in request.stream():
        dados += bloco
        if len(dados) > maximo:
            raise grande
    return bytes(dados)


def _analisar(dados: bytes) -> dict:
    try:
        return importador_questoes.analisar(importador_questoes.ler_arquivo(dados))
    except importador_questoes.PlanilhaInvalida as erro:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(erro))


def _resumo(analise: dict) -> dict:
    return {
        "total": analise["total"],
        "novas": len(analise["prontas"]),
        "duplicadas": analise["duplicadas"],
        "erros": [{"linha": linha, "motivo": motivo} for linha, motivo in analise["erros"]],
    }


@router.post("/questoes/importar/previa")
async def previa_da_importacao(request: Request):
    """Lê e confere a planilha sem gravar nada."""
    analise = await run_in_threadpool(_analisar, await _arquivo_enviado(request))
    amostra = [
        {k: q[k] for k in ("linha", "area", "enunciado", "resposta_correta")} for q in analise["prontas"][:20]
    ]
    return {**_resumo(analise), "amostra": amostra}


@router.post("/questoes/importar", dependencies=[Depends(limite_extra("importar", 10, 3600))])
async def importar_planilha(request: Request, admin=Depends(admin_da_requisicao)):
    """Confere de novo (o banco pode ter mudado desde a prévia) e grava."""
    dados = await _arquivo_enviado(request)
    analise = await run_in_threadpool(_analisar, dados)
    if not analise["prontas"]:
        raise HTTPException(status.HTTP_409_CONFLICT, "Não há questão nova para importar nesse arquivo.")
    await run_in_threadpool(
        db.importar_questoes_admin, analise["prontas"], admin=admin, arquivo=hashlib.sha256(dados).hexdigest()
    )
    return _resumo(analise)


@router.get("/revisao/edicoes")
def edicoes_da_revisao():
    return {"edicoes": db.edicoes_para_revisar()}


@router.get("/revisao")
def revisao_da_edicao(banca: str = Query(..., max_length=40), edicao: str = Query(..., max_length=40)):
    return {"questoes": db.marcas_da_edicao(banca, edicao)}


@router.put("/revisao/{questao_id}")
def marcar_explicacao(questao_id: int, dados: MarcaExplicacaoIn, admin=Depends(admin_da_requisicao)):
    nota = dados.nota.replace("\x00", "").strip()
    if not db.marcar_explicacao(questao_id, dados.status, nota, admin=admin):
        raise HTTPException(status.HTTP_410_GONE, "Não há questão com este id.")
    return {"ok": True}


@router.post("/sair")
def sair_do_admin(admin=Depends(admin_da_requisicao)):
    """Encerra só o admin: a conta continua logada no app como aluna."""
    db.encerrar_sessao_admin(hash_sid(admin["sid"]))
    db.registrar_acao_admin(usuario_id=admin["id"], email=admin["email"], acao="logout", ip=admin["ip"])
    return {"ok": True}
