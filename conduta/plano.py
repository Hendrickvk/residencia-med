"""
Conduta+, a assinatura (plano de monetização aprovado em 2026-12-13).

Aqui mora a regra: quem é assinante e o que a conta grátis pode. As rotas da
API perguntam a este módulo; nenhuma decide sozinha.

**A cobrança nasce desligada.** Enquanto `COBRANCA_CONDUTA` não for `ligada`,
toda conta conta como assinante e nada muda para ninguém. Ligar é pôr
`COBRANCA_CONDUTA=ligada` no `.env` de produção e reiniciar a API; desligar é
tirar a linha. A variável é lida a cada chamada, como o `ADMIN_EMAILS`.

Assinante = `usuarios.plano_ate` no futuro. Ainda não há provedor de pagamento:
o acesso vem do teste de 7 dias (dado na primeira visita com a cobrança
ligada) ou de cortesia dada no admin. Cada concessão fica em `plano_eventos`.

O que a conta grátis tem (o resto é do Conduta+):
- 20 casos por dia no Praticar, com a discussão inteira;
- a Revisão de tudo o que já respondeu;
- os filtros de área e banca;
- um simulado por semana, de até 25 questões (um bloco da prova oficial ou um
  montado), que não gasta os 20 casos do dia;
- o Painel por área, sem prioridades, nota projetada e tipo de pergunta;
- baralhos feitos à mão (importar é do Conduta+).
"""

import os

from conduta import db

CODIGO = "conduta_mais"

TETO_GRATIS_PRATICA = 20
QUESTOES_SIMULADO_GRATIS = 25
SIMULADOS_GRATIS_POR_SEMANA = 1
DIAS_TESTE = 7

# Preços do plano aprovado, em centavos. A tela de planos mostra estes; quem
# cobra de verdade, quando houver, é o provedor de pagamento.
PRECO_MENSAL_CENTAVOS = 1990
PRECO_ANUAL_CENTAVOS = 14990

# Filtros do Praticar que são do Conduta+. Área e banca ficam livres.
FILTROS_ASSINANTE = (
    "especialidade_id", "subtopico_id", "tipo_pergunta", "ano",
    "apenas_erros", "excluir_respondidas", "apenas_marcadas",
)


def cobranca_ligada() -> bool:
    return os.environ.get("COBRANCA_CONDUTA", "").strip().lower() == "ligada"


def assinatura_ativa(usuario) -> bool:
    """O Conduta+ vale agora para esta conta, com ou sem cobrança ligada."""
    ate = usuario["plano_ate"]
    return ate is not None and ate > db.agora_br()


def eh_assinante(usuario) -> bool:
    """Tem o que o Conduta+ dá. Com a cobrança desligada, todo mundo tem."""
    return not cobranca_ligada() or assinatura_ativa(usuario)


def teto_pratica(usuario) -> int:
    return db.TETO_DIARIO_PRATICA if eh_assinante(usuario) else TETO_GRATIS_PRATICA


def filtros_bloqueados(usuario, filtros: dict) -> list[str]:
    """Os filtros pedidos que a conta não pode usar (vazio = pode todos)."""
    if eh_assinante(usuario):
        return []
    return [nome for nome in FILTROS_ASSINANTE if filtros.get(nome)]


def garantir_teste(usuario):
    """Dá o teste de 7 dias na primeira visita com a cobrança ligada, uma vez
    por conta. Vale para quem já tinha conta quando a cobrança ligou e para quem
    chega depois. Devolve a linha do usuário atualizada (ou a mesma)."""
    if not cobranca_ligada() or usuario["teste_plano_em"] is not None:
        return usuario
    if db.dar_teste_plano(usuario["id"], dias=DIAS_TESTE) is None:
        return usuario
    return db.obter_usuario(usuario["id"]) or usuario


def resumo(usuario) -> dict:
    """O que o app precisa saber do plano da conta: vai no `/me`."""
    ativa = assinatura_ativa(usuario)
    return {
        "cobranca": cobranca_ligada(),
        "assinante": eh_assinante(usuario),
        "ate": usuario["plano_ate"] if ativa else None,
        "origem": usuario["plano_origem"] if ativa else None,
        "teste_usado": usuario["teste_plano_em"] is not None,
        "limites": {
            "casos_por_dia": teto_pratica(usuario),
            "questoes_simulado": None if eh_assinante(usuario) else QUESTOES_SIMULADO_GRATIS,
            "simulados_por_semana": None if eh_assinante(usuario) else SIMULADOS_GRATIS_POR_SEMANA,
        },
        "precos": {"mensal": PRECO_MENSAL_CENTAVOS, "anual": PRECO_ANUAL_CENTAVOS},
        "dias_teste": DIAS_TESTE,
    }
