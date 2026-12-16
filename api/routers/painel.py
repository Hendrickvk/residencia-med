from fastapi import APIRouter, Depends

from conduta import db
from conduta import plano
from conduta import progressao
from conduta import repeticao_espacada as sr
from api.deps import usuario_atual

router = APIRouter(prefix="/painel", tags=["painel"])


@router.get("")
def obter_painel(usuario=Depends(usuario_atual)):
    uid = usuario["id"]
    dash = db.desempenho_dashboard_combinado(usuario_id=uid)
    evolucao = db.evolucao_diaria(usuario_id=uid)
    meta = usuario["meta_revisao_diaria"]
    revisao_hoje = sr.resumo_revisao_hoje(usuario_id=uid, meta=meta)

    por_area = dash["por_area"]
    total_respostas = sum(r["total"] for r in por_area)
    total_acertos = sum(r["acertos"] for r in por_area)
    pct_geral = round(100 * total_acertos / total_respostas, 1) if total_respostas else 0.0

    # Prioridades, nota projetada e tipo de pergunta são do Conduta+: a conta
    # grátis recebe as listas vazias e `conduta_mais: false`, e a tela mostra o
    # convite no lugar. Nem são calculadas, então não custam nada a ela.
    assinante = plano.eh_assinante(usuario)

    return {
        "conduta_mais": assinante,
        "totais": {
            "respostas": total_respostas,
            "acertos": total_acertos,
            "acertos_no_chute": sum(r["acertos_no_chute"] for r in por_area),
            "pct_acerto_geral": pct_geral,
        },
        "por_area": por_area,
        "por_banca": dash["por_banca"],
        "evolucao_14_dias": evolucao[-14:] if evolucao else [],
        "respondidas_hoje": db.contar_respondidas_hoje(usuario_id=uid),
        # Casos que a tela de Revisão abre agora (vencidas + marcadas, cortadas
        # pela meta diária): a aba e o Painel não podem mostrar um número e a
        # Revisão outro.
        "revisoes_hoje": revisao_hoje["hoje"],
        "revisao": {**revisao_hoje, "proximos_dias": sr.previsao_revisoes(usuario_id=uid, meta=meta)},
        "memoria": sr.evolucao_memoria(usuario_id=uid),
        "prioridades": db.prioridades_estudo(usuario_id=uid) if assinante else [],
        # ponytail: repete as consultas de prioridades_estudo (~90 ms medidos fora do
        # servidor); juntar as duas numa função só se o Painel ficar lento.
        "nota_projetada": db.nota_projetada(usuario_id=uid) if assinante else None,
        "simulados_oficiais": db.simulados_oficiais_feitos(usuario_id=uid),
        "corte_revalida": db.corte_de_referencia(),
        "semana": db.progresso_semana(usuario_id=uid),
        "por_tipo": db.desempenho_por_tipo(usuario_id=uid) if assinante else [],
        "bonus_do_dia": progressao.bonus_do_dia(usuario_id=uid),
    }
