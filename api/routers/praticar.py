import random

from fastapi import APIRouter, Depends, HTTPException, Query, status

from conduta import db
from conduta import plano
from conduta import progressao
from conduta import repeticao_espacada as sr
from api.deps import exigir_conduta_mais, usuario_atual, usuario_confirmado
from api.schemas import RespostaIn
from api.serialize import questoes_publicas

router = APIRouter(tags=["praticar"])

COTA_ACABOU = "A cota de casos de hoje acabou. Ela volta amanhã."


@router.get("/praticar/sessao")
def obter_sessao_pratica(
    area_id: int | None = None,
    especialidade_id: int | None = None,
    subtopico_id: int | None = None,
    tipo_pergunta: str | None = None,
    banca: str | None = None,
    ano: int | None = None,
    apenas_erros: bool = False,
    excluir_respondidas: bool = False,
    apenas_marcadas: bool = False,
    quantidade: int = Query(default=20, ge=1, le=200),
    usuario=Depends(usuario_confirmado),
):
    """O endpoint que define o sucesso da migração (MIGRACAO.md §0/§2):
    devolve o lote inteiro de questões já com gabarito, comentário e estado
    'marcada' embutidos, para que o cliente nunca precise perguntar nada ao
    servidor entre uma resposta e a próxima."""
    if plano.filtros_bloqueados(usuario, {
        "especialidade_id": especialidade_id, "subtopico_id": subtopico_id, "tipo_pergunta": tipo_pergunta,
        "ano": ano, "apenas_erros": apenas_erros, "excluir_respondidas": excluir_respondidas,
        "apenas_marcadas": apenas_marcadas,
    }):
        raise exigir_conduta_mais(
            "Na conta grátis, o Praticar filtra por área e banca. Os outros filtros são do Conduta+."
        )
    ids = db.ids_questoes_filtro_pratica(
        usuario_id=usuario["id"], area_id=area_id, subtopico_id=subtopico_id,
        banca=banca, ano=ano, apenas_erros=apenas_erros,
        excluir_respondidas=excluir_respondidas, especialidade_id=especialidade_id,
        tipo_pergunta=tipo_pergunta, apenas_marcadas=apenas_marcadas,
    )
    random.shuffle(ids)
    ids = ids[:quantidade]
    if ids:
        # Teto diário por conta (HISTORICO.md, item 2): como este endpoint
        # entrega gabarito e explicação embutidos, sem teto o banco inteiro
        # cabe em 6 requisições. Cobra-se depois do corte, para que um recorte
        # de 12 casos gaste 12 e não os 20 pedidos.
        teto = plano.teto_pratica(usuario)
        liberados = db.consumir_cota_pratica(usuario_id=usuario["id"], quantidade=len(ids), teto=teto)
        if liberados == 0:
            if teto < db.TETO_DIARIO_PRATICA:
                raise exigir_conduta_mais(
                    f"Os {teto} casos grátis de hoje acabaram. Eles voltam amanhã, e a Revisão continua "
                    "liberada. No Conduta+ o Praticar não tem limite diário."
                )
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS,
                f"Você já recebeu {db.TETO_DIARIO_PRATICA} casos hoje. "
                "A prática volta amanhã — a revisão espaçada continua disponível.",
            )
        ids = ids[:liberados]
        db.registrar_casos_entregues(usuario_id=usuario["id"], ids=ids)
    questoes = db.obter_questoes_por_ids(ids, usuario_id=usuario["id"])
    # O `+10 XP` da discussão: a resposta só é gravada ao ir para o próximo caso.
    recompensas = progressao.prever_casos(ids, usuario_id=usuario["id"])
    return {"questoes": [{**q, "recompensa": recompensas.get(q["id"])} for q in questoes_publicas(questoes)]}


@router.get("/praticar/contagem")
def contar_casos_pratica(
    area_id: int | None = None,
    especialidade_id: int | None = None,
    subtopico_id: int | None = None,
    tipo_pergunta: str | None = None,
    banca: str | None = None,
    ano: int | None = None,
    apenas_erros: bool = False,
    excluir_respondidas: bool = False,
    apenas_marcadas: bool = False,
    usuario=Depends(usuario_atual),
):
    """Quantos casos o recorte do Configurador tem, para ele responder enquanto
    o aluno mexe nos filtros em vez de só no "nenhum caso encontrado" depois
    de começar a sessão.

    Conta pela mesma função que monta a sessão: um `count(*)` próprio aqui
    duplicaria o WHERE e sairia da sincronia na primeira mudança de filtro.
    """
    # ponytail: traz os ids e conta em Python, porque o banco tem 1 074 questões
    # e é o que o /praticar/sessao já faz a cada sessão. Se o banco crescer uma
    # ordem de grandeza, virar count(*) dentro de db.py.
    ids = db.ids_questoes_filtro_pratica(
        usuario_id=usuario["id"], area_id=area_id, subtopico_id=subtopico_id,
        banca=banca, ano=ano, apenas_erros=apenas_erros,
        excluir_respondidas=excluir_respondidas, especialidade_id=especialidade_id,
        tipo_pergunta=tipo_pergunta, apenas_marcadas=apenas_marcadas,
    )
    return {"total": len(ids)}


@router.post("/respostas")
def registrar_resposta(dados: RespostaIn, usuario=Depends(usuario_atual)):
    """Grava a resposta E aciona o SM-2 na mesma chamada — no app Streamlit
    essas duas escritas sempre acontecem juntas (app.py, `_concluir_pratica`),
    nunca isoladas; tratá-las como endpoints separados quebraria a repetição
    espaçada silenciosamente."""
    q = db.obter_questao(dados.questao_id)
    if q is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Questão não encontrada.")
    # A fila do aparelho reenvia quando não sabe se gravou (respostasQueue.ts).
    if dados.envio and db.envio_ja_registrado(usuario["id"], dados.envio):
        return {"correta": dados.alternativa == q["resposta_correta"], "resposta_correta": q["resposta_correta"], "ganho": None}
    # A resposta diz o gabarito: para caso que não saiu para ela, isto era um
    # caminho sem cota para o banco inteiro. 403 e não 429, para a fila do
    # aparelho desistir desta resposta em vez de tentar para sempre.
    if not db.caso_entregue_ou_cobrar(usuario_id=usuario["id"], questao_id=dados.questao_id,
                                      teto=plano.teto_pratica(usuario)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, COTA_ACABOU)

    correta = dados.alternativa == q["resposta_correta"]
    if correta:
        qualidade = 5 if dados.confianca == "seguro" else 3
    else:
        qualidade = 1

    db.registrar_resposta(
        dados.questao_id, dados.alternativa, correta,
        usuario_id=usuario["id"], confianca=dados.confianca, tempo_ms=dados.tempo_ms,
    )
    novo = sr.registrar_revisao(
        dados.questao_id, qualidade, usuario_id=usuario["id"], origem="pratica",
        correta=correta, alternativa=dados.alternativa, tempo_ms=dados.tempo_ms,
    )
    if dados.envio:
        db.registrar_envio(usuario["id"], dados.envio)
    return {"correta": correta, "resposta_correta": q["resposta_correta"], "ganho": novo["ganho"]}
