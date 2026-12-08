"""
O que um visitante sem conta pode pedir (pedido do usuário em 2026-12-07).

Até aqui ninguém via uma questão antes de criar conta, e quase ninguém criava.
`/publico/caso` dá alguns casos por dia, um de cada vez, com gabarito e
discussão, para quem chegou pela página pública responder antes de decidir.

Este é o único caminho sem sessão que entrega gabarito e explicação, então ele
tem os dois tetos de `db.consumir_cota_visitante`: por IP e por dia, e global
por dia. O caso sai um por requisição, e não em lote como no `/praticar/sessao`,
porque a cota é pequena e cada caso tem de ser contado ao sair.
"""

import hashlib
import time

from fastapi import APIRouter, HTTPException, Query, Request, status

from conduta import db
from api.serialize import questoes_publicas

router = APIRouter(prefix="/publico", tags=["publico"])

# O resumo é o mesmo para todo visitante e muda só quando entra uma prova.
_CACHE_RESUMO_S = 3600
_cache_resumo: dict = {"em": 0.0, "valor": None}


def _chave_visitante(request: Request) -> str:
    """Hash do dia com o IP. O IP vem do Caddy pelo `X-Forwarded-For`, que o
    uvicorn só aceita de 127.0.0.1 (o padrão de `--forwarded-allow-ips`).
    Com o dia no hash, a chave não identifica a mesma pessoa de um dia para o
    outro, e o banco nunca guarda o endereço."""
    ip = request.client.host if request.client else "?"
    return hashlib.sha256(f"visitante|{db.hoje_br().isoformat()}|{ip}".encode()).hexdigest()


@router.get("/resumo")
def resumo():
    agora = time.monotonic()
    if _cache_resumo["valor"] is None or agora - _cache_resumo["em"] > _CACHE_RESUMO_S:
        # `edicoes`: os cadernos de cada banca, para a página inicial listar os
        # anos e levar às páginas públicas das provas (/provas/<slug>/).
        _cache_resumo["valor"] = {
            **db.resumo_publico(),
            "edicoes": [
                {"banca": e["banca"], "edicao": e["edicao"], "total": e["total"]}
                for e in db.listar_edicoes_oficiais()
            ],
        }
        _cache_resumo["em"] = agora
    return {**_cache_resumo["valor"], "casos_por_dia_sem_conta": db.TETO_DIARIO_VISITANTE}


@router.get("/caso")
def caso(
    request: Request,
    visto: str | None = Query(default=None, max_length=400),
    questao: int | None = Query(default=None, ge=1),
):
    """Um caso sorteado, com gabarito e discussão, e quantos ainda restam hoje.

    `visto` são os ids que o visitante já respondeu hoje, separados por
    vírgula, para o sorteio não repetir. Ids que não são número são ignorados.
    `questao` pede um caso certo (o link da página pública da questão); se ele
    não serve para visitante (tem figura), sai um sorteado. Gasta a mesma cota."""
    vistos = [int(v) for v in (visto or "").split(",") if v.strip().isdigit()]
    # Sorteia antes de cobrar: um banco sem caso para dar não gasta a cota.
    questao = (
        (db.sortear_questao_visitante(questao_id=questao) if questao else None)
        or db.sortear_questao_visitante(vistos)
        or db.sortear_questao_visitante()
    )
    if questao is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Nenhum caso disponível agora.")
    restantes = db.consumir_cota_visitante(_chave_visitante(request))
    if restantes is None:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"Os {db.TETO_DIARIO_VISITANTE} casos grátis de hoje acabaram. "
            "Crie sua conta para continuar agora, ou volte amanhã.",
        )
    q = questoes_publicas([questao])[0]
    # Nada da conta de ninguém sai daqui.
    q.pop("marcada", None)
    return {"questao": q, "restantes": restantes, "teto": db.TETO_DIARIO_VISITANTE}
