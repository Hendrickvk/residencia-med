from fastapi import APIRouter, Depends, HTTPException, Query, status

from conduta import db
from conduta import plano
from conduta import progressao
from conduta import repeticao_espacada as sr
from api.deps import exigir_conduta_mais, usuario_atual, usuario_confirmado
from api.schemas import RespostaSimuladoIn, SimuladoIn, SimuladoOficialIn, TempoSimuladoIn
from api.serialize import questoes_publicas

router = APIRouter(prefix="/simulados", tags=["simulados"])


def _consolidar_no_historico(simulado_id, usuario_id):
    """As respostas no histórico e na revisão espaçada, e o que a prova rendeu.
    Devolve os ganhos."""
    ganho = sr.registrar_simulado(simulado_id, usuario_id=usuario_id)
    return progressao.fechar_simulado(simulado_id, usuario_id=usuario_id, ganhos=[ganho], agora=db.agora_br())


def _liberar_simulado(usuario, quantidade, *, prova_inteira=False):
    """O que o Conduta+ decide antes de criar: a conta grátis faz um simulado
    por semana, de até 25 questões, e nunca a prova oficial inteira. O dela não
    gasta os casos grátis do dia: o limite semanal já segura o quanto sai."""
    if plano.eh_assinante(usuario):
        _cobrar_cota(usuario["id"], quantidade)
        return
    if prova_inteira:
        raise exigir_conduta_mais(
            "A prova oficial inteira, com a nota de corte, é do Conduta+. Na conta grátis, "
            f"dá para fazer um bloco de até {plano.QUESTOES_SIMULADO_GRATIS} questões por semana."
        )
    if quantidade > plano.QUESTOES_SIMULADO_GRATIS:
        raise exigir_conduta_mais(
            f"Na conta grátis, o simulado vai até {plano.QUESTOES_SIMULADO_GRATIS} questões. "
            "Simulados maiores são do Conduta+."
        )
    if db.contar_simulados_recentes(usuario_id=usuario["id"]) >= plano.SIMULADOS_GRATIS_POR_SEMANA:
        raise exigir_conduta_mais(
            "O simulado grátis desta semana já foi feito. Ele volta 7 dias depois do último, "
            "e no Conduta+ os simulados não têm limite."
        )


def _cobrar_cota(usuario_id, quantidade):
    """O resultado entrega gabarito e explicação de cada questão, então o
    simulado gasta a cota diária do Praticar. Cobra-se ao criar, inteiro, para
    não deixar a aluna descobrir no fim de uma prova que o resultado não sai."""
    if not db.consumir_cota_pratica(usuario_id=usuario_id, quantidade=quantidade, inteiro=True):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"Os {quantidade} casos deste simulado não cabem no que resta da cota de hoje "
            f"({db.TETO_DIARIO_PRATICA} casos por dia). Ele volta amanhã — a revisão espaçada "
            "continua disponível.",
        )


@router.get("")
def historico(limite: int = Query(default=10, ge=1, le=100), usuario=Depends(usuario_atual)):
    return db.listar_simulados(limite, usuario_id=usuario["id"])


# As rotas GET de caminho fixo ficam antes de `/{simulado_id}` de propósito —
# senão o FastAPI tenta converter o texto pra int e devolve 422 em vez de
# bater nelas.
@router.get("/disponiveis")
def disponiveis(area_id: int | None = None, banca: str | None = None, usuario=Depends(usuario_atual)):
    return {"total": db.contar_questoes_disponiveis(area_id, banca)}


@router.get("/edicoes")
def edicoes(usuario=Depends(usuario_atual)):
    return db.edicoes_oficiais_do_aluno(usuario_id=usuario["id"])


@router.get("/em-andamento")
def em_andamento(usuario=Depends(usuario_atual)):
    """`null` quando não há simulado em andamento dentro do tempo limite."""
    return db.simulado_em_andamento(usuario_id=usuario["id"])


@router.post("", status_code=status.HTTP_201_CREATED)
def criar(dados: SimuladoIn, usuario=Depends(usuario_confirmado)):
    disponiveis = db.contar_questoes_disponiveis(dados.area_id, dados.banca)
    if disponiveis < dados.num_questoes:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            f"Só há {disponiveis} questão(ões) disponível(is) para esse filtro.",
        )
    questoes = db.questoes_aleatorias(dados.area_id, dados.banca, limite=dados.num_questoes)
    ids = [q["id"] for q in questoes]
    _liberar_simulado(usuario, len(ids))
    simulado_id = db.criar_simulado(
        dados.area_id, dados.banca, len(ids), dados.tempo_limite_min, ids, usuario_id=usuario["id"],
    )
    return {"id": simulado_id}


@router.post("/oficial", status_code=status.HTTP_201_CREATED)
def criar_oficial(dados: SimuladoOficialIn, usuario=Depends(usuario_confirmado)):
    """Prova de uma edição oficial inteira, ou um bloco dela, na ordem do
    caderno e com o tempo no ritmo oficial — quantidade e tempo não são
    escolhidos pelo aluno."""
    ids = db.ids_questoes_da_edicao(dados.banca, dados.edicao)
    if not ids:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Edição não encontrada no banco de questões.")
    if dados.bloco is not None:
        blocos = db.dividir_em_blocos(ids)
        if dados.bloco > len(blocos):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Bloco não encontrado nesta edição.")
        ids = blocos[dados.bloco - 1]
    _liberar_simulado(usuario, len(ids), prova_inteira=dados.bloco is None)
    simulado_id = db.criar_simulado(
        None, dados.banca, len(ids), len(ids) * db.MINUTOS_POR_QUESTAO_PROVA_OFICIAL, ids,
        usuario_id=usuario["id"], edicao=dados.edicao, bloco=dados.bloco,
    )
    return {"id": simulado_id}


@router.get("/{simulado_id}")
def obter(simulado_id: int, usuario=Depends(usuario_atual)):
    simulado = db.obter_simulado(simulado_id, usuario_id=usuario["id"])
    if simulado is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Simulado não encontrado.")
    # A nota de corte da edição, no resultado da prova inteira (um bloco não é
    # a prova). O corte é público; a nota só existe depois de finalizar. No
    # resultado de um bloco, a prova em blocos, quando todos já foram feitos.
    corte = prova = None
    if simulado["finalizado_em"] and simulado["bloco"] is None:
        corte = db.comparar_com_corte(simulado["banca"], simulado["edicao"], simulado["acertos"] or 0,
                                      simulado["num_questoes"])
    elif simulado["finalizado_em"]:
        prova = db.prova_em_blocos(simulado["banca"], simulado["edicao"], usuario_id=usuario["id"])
    return {**simulado, "corte": corte, "prova_em_blocos": prova,
            "gabarito_preliminar": db.gabarito_preliminar(simulado["banca"], simulado["edicao"])}


@router.get("/{simulado_id}/itens")
def itens(simulado_id: int, usuario=Depends(usuario_atual)):
    """Diferente de Praticar: aqui o gabarito NÃO pode viajar pro cliente
    antes de `POST /simulados/{id}/finalizar` — simulado imita uma prova de
    verdade, sem correção por questão. `resposta_correta`/`explicacao` só
    entram no payload depois de finalizado."""
    simulado = db.obter_simulado(simulado_id, usuario_id=usuario["id"])
    if simulado is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Simulado não encontrado.")
    itens = questoes_publicas(db.listar_itens_simulado(simulado_id, usuario_id=usuario["id"]))
    if simulado["finalizado_em"] is None:
        for item in itens:
            item.pop("resposta_correta", None)
            item.pop("explicacao", None)
    return itens


@router.post("/{simulado_id}/respostas")
def responder(simulado_id: int, dados: RespostaSimuladoIn, usuario=Depends(usuario_atual)):
    try:
        db.registrar_resposta_simulado(simulado_id, dados.questao_id, dados.alternativa, usuario_id=usuario["id"])
    except PermissionError as e:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(e))
    except db.SimuladoEncerrado as e:
        raise HTTPException(status.HTTP_409_CONFLICT, str(e))
    return {"ok": True}


@router.post("/{simulado_id}/tempo")
def somar_tempo(simulado_id: int, dados: TempoSimuladoIn, usuario=Depends(usuario_atual)):
    """Tempo de uma passagem pela questão, mandado pela tela ao sair dela."""
    db.somar_tempo_simulado(simulado_id, dados.questao_id, dados.tempo_ms, usuario_id=usuario["id"])
    return {"ok": True}


@router.post("/{simulado_id}/finalizar")
def finalizar(simulado_id: int, usuario=Depends(usuario_atual)):
    try:
        db.finalizar_simulado(simulado_id, usuario_id=usuario["id"])
    except PermissionError as e:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(e))
    # Sempre, e não só quando acabou de finalizar: se a consolidação falhou da outra
    # vez, tentar de novo a refaz; se já foi feita, não grava nada duas vezes
    # (`consolidacao_pendente`, em sr.registrar_simulado).
    return {"ok": True, "ganhos": _consolidar_no_historico(simulado_id, usuario["id"])}


def _finalizado(simulado_id, usuario):
    """Se o simulado é do aluno e já terminou. Antes disso, o acerto por área ou
    por tema entregaria o gabarito, como os itens."""
    simulado = db.obter_simulado(simulado_id, usuario_id=usuario["id"])
    return simulado is not None and simulado["finalizado_em"] is not None


@router.get("/{simulado_id}/desempenho")
def desempenho(simulado_id: int, usuario=Depends(usuario_atual)):
    if not _finalizado(simulado_id, usuario):
        return []
    return db.desempenho_simulado(simulado_id, usuario_id=usuario["id"])


@router.get("/{simulado_id}/temas")
def temas_errados(simulado_id: int, usuario=Depends(usuario_atual)):
    if not _finalizado(simulado_id, usuario):
        return []
    return db.temas_errados_simulado(simulado_id, usuario_id=usuario["id"])
