import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

from conduta import db


# --- Auth / usuário -----------------------------------------------------

class CredenciaisIn(BaseModel):
    # `EmailStr` (email-validator) rejeita domínios reservados/especiais
    # (.local, .test, example.com...) por padrão — validação exigente
    # demais para um cadastro real e que barraria até os e-mails de teste.
    # Mesmo critério que `auth.py::render_login_signup` já usa hoje.
    email: str = Field(min_length=3)
    # 8 caracteres, não 6: com o login agora limitado a 10 tentativas por
    # janela, o gargalho volta a ser o tamanho da senha.
    senha: str = Field(min_length=8)

    @field_validator("email")
    @classmethod
    def _validar_email(cls, v: str) -> str:
        if "@" not in v:
            raise ValueError("Informe um e-mail válido.")
        return v.strip().lower()


class EsqueciSenhaIn(BaseModel):
    """Só o e-mail. A resposta do endpoint é a mesma exista ou não a conta,
    então este schema não valida nada além do formato."""

    email: str = Field(min_length=3)

    @field_validator("email")
    @classmethod
    def _validar_email(cls, v: str) -> str:
        if "@" not in v:
            raise ValueError("Informe um e-mail válido.")
        return v.strip().lower()


class ConfirmarEmailIn(BaseModel):
    token: str


class RedefinirSenhaIn(BaseModel):
    # Mesmo mínimo do cadastro (CredenciaisIn): trocar a senha não pode ser
    # uma porta para uma senha mais fraca do que a que o signup aceita.
    token: str = Field(min_length=20)
    senha: str = Field(min_length=8)


class MeOut(BaseModel):
    id: int
    email: str
    is_admin: bool
    # NULL no banco vira False aqui: a tela só precisa saber se libera ou não.
    email_confirmado: bool
    tema: str
    prova_alvo: Optional[str] = None
    ofensiva_dias: int
    respondeu_hoje: bool
    respondidas_hoje: int
    total_questoes: int
    meta_revisao_diaria: int
    novidades_vistas: Optional[str] = None
    nome: Optional[str] = None
    cor_perfil: str
    # Muda quando a foto muda: é o que entra na URL da imagem e faz a nova
    # aparecer na hora, sem esperar o cache vencer. NULL = sem foto.
    foto_versao: Optional[str] = None
    # Cartões vencidos somando todos os baralhos: o número da aba, como o da
    # Revisão. Sem ele, a aluna só descobre que tem cartões esperando se
    # lembrar de entrar lá.
    cartoes_hoje: int = 0
    # Lembrete de revisão por e-mail: opcional, desligado por padrão (Perfil).
    lembrete_revisao: bool = False
    # Roteiro da brincadeira de boas-vindas: só a conta que tem um recebe, as
    # outras recebem None. Vem no /me, que a tela já espera antes de aparecer;
    # numa rota à parte, seria uma ida a mais ao servidor antes de qualquer
    # tela abrir, para todo mundo.
    brincadeira: Optional[dict] = None
    # Nível, patente e quanto falta (progressao.progresso_do_xp): o anel da barra
    # e o menu da conta. Vem sem consulta a mais: o saldo está na linha do usuário.
    progresso: dict
    moedas: int = 0
    # A moldura (id) e o título (nome) em uso: progressao.equipados_de.
    equipados: dict
    protecoes_ofensiva: int = 0
    # Ontem foi um dia sem estudo que uma proteção segurou: a faixa do Painel avisa.
    ofensiva_protegida_ontem: bool = False
    xp_dobro_ate: Optional[datetime.datetime] = None
    # Conduta+ (conduta/plano.resumo): se a cobrança está ligada, se a conta é
    # assinante, até quando, os limites da conta grátis e os preços.
    plano: dict


class EquiparIn(BaseModel):
    tipo: str
    item: Optional[str] = None


class TemaIn(BaseModel):
    tema: str = Field(pattern="^(light|dark)$")


class PastaIn(BaseModel):
    nome: str = Field(default="", max_length=db.LIMITE_NOME_PASTA)
    # Passa por `db.normalizar_cor` lá dentro: valor de fora da paleta vira CSS
    # na tela, então cai no padrão em vez de passar.
    cor: str = Field(default=db.COR_PASTA_PADRAO, max_length=20)


class BaralhoIn(BaseModel):
    nome: str = Field(default="", max_length=db.LIMITE_NOME_PASTA)
    # Na criação é a pasta onde nasce; no PATCH, para onde vai (mover).
    pasta_id: Optional[int] = None


class CartaoIn(BaseModel):
    frente: str = Field(default="", max_length=db.LIMITE_TEXTO_CARTAO)
    verso: str = Field(default="", max_length=db.LIMITE_TEXTO_CARTAO)
    baralho_id: Optional[int] = None
    # De qual caso o cartão nasceu, quando veio da discussão de um.
    questao_id: Optional[int] = None


class NotaCartaoIn(BaseModel):
    # 1 = errei; 3, 4, 5 = com esforço, lembrei, fácil. A mesma escala da
    # Revisão de casos (repeticao_espacada.NOTAS_ACERTO).
    qualidade: int = Field(ge=0, le=5)
    envio: Optional[str] = Field(default=None, max_length=64)


class ProvaAlvoIn(BaseModel):
    # `None` limpa a data e desliga a contagem regressiva.
    data: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class FotoIn(BaseModel):
    # A imagem chega em base64 dentro do JSON, e não como multipart: evita a
    # dependência `python-multipart` e casa com o `canvas.toDataURL()` que o
    # navegador já produz ao redimensionar. O limite aqui é do texto em base64
    # (~4/3 do binário); o limite que vale é o dos bytes decodificados, no
    # endpoint.
    dados: str = Field(max_length=4 * db.FOTO_MAX_BYTES)
    mime: str = Field(max_length=20)


class PerfilIn(BaseModel):
    # Nome vazio é permitido: é como a pessoa volta a não ter nome.
    nome: str = Field(default="", max_length=db.LIMITE_NOME)
    # A cor é validada contra a lista do `db` (e não um hex livre): valor de
    # fora da lista viraria CSS arbitrário vindo do cliente.
    cor: str = Field(default=db.COR_PERFIL_PADRAO, max_length=20)


class LembreteIn(BaseModel):
    ativo: bool


class ErroFrontIn(BaseModel):
    # Tetos largos só para barrar corpo absurdo na porta; o db corta de novo
    # nos tamanhos que guarda (500 / 4000 / 300).
    mensagem: str = Field(max_length=2000)
    pilha: Optional[str] = Field(default=None, max_length=20000)
    url: Optional[str] = Field(default=None, max_length=2000)


class NovidadesIn(BaseModel):
    # O id da entrada, não um booleano: "já viu" só faz sentido em relação a
    # uma versão, senão a próxima novidade nunca apareceria.
    visto: str = Field(max_length=40)


class MetaRevisaoIn(BaseModel):
    # Casos por dia na tela de Revisão (repeticao_espacada.plano_revisao).
    meta: int = Field(ge=5, le=200)


# --- Praticar / respostas ---------------------------------------------------

class RespostaIn(BaseModel):
    questao_id: int
    alternativa: str
    confianca: Optional[str] = Field(default=None, pattern="^(seguro|chute)$")
    tempo_ms: Optional[int] = None
    envio: Optional[str] = Field(default=None, max_length=64)


class MarcarRevisaoIn(BaseModel):
    qualidade: int = Field(ge=0, le=5)
    # A Revisão responde de novo: com a alternativa, o gabarito decide se foi
    # erro (repeticao_espacada.avaliar_revisao), não a nota enviada.
    alternativa: Optional[str] = Field(default=None, pattern="^[A-E]$")
    tempo_ms: Optional[int] = Field(default=None, ge=0)
    envio: Optional[str] = Field(default=None, max_length=64)


# --- Simulados ----------------------------------------------------------

class SimuladoIn(BaseModel):
    area_id: Optional[int] = None
    banca: Optional[str] = None
    num_questoes: int = Field(ge=1, le=200)
    tempo_limite_min: int = Field(ge=1, le=600)


class SimuladoOficialIn(BaseModel):
    banca: str
    edicao: str
    bloco: int | None = Field(default=None, ge=1)  # None = a prova inteira


class RespostaSimuladoIn(BaseModel):
    questao_id: int
    alternativa: str


class TempoSimuladoIn(BaseModel):
    questao_id: int
    # Uma passagem pela questão: no máximo o simulado mais longo (600 min).
    tempo_ms: int = Field(ge=0, le=600 * 60_000)


# --- Admin: questão -----------------------------------------------------------

# 2 MB de figura viram no máximo isto em base64.
IMAGEM_MAX_BYTES = 2 * 1024 * 1024
IMAGEM_MAX_BASE64 = (IMAGEM_MAX_BYTES + 2) // 3 * 4


class QuestaoAdminIn(BaseModel):
    area_id: int
    especialidade_id: Optional[int] = None
    subtopico_id: Optional[int] = None
    enunciado: str = Field(max_length=20_000)
    alternativas: dict[str, str]
    resposta_correta: str = Field(max_length=1)
    explicacao: str = Field("", max_length=30_000)
    banca: str = Field("", max_length=40)
    ano: Optional[int] = Field(None, ge=1990, le=2100)
    tipo_pergunta: str = Field(max_length=40)
    imagem_base64: Optional[str] = Field(None, max_length=IMAGEM_MAX_BASE64)
    remover_imagem: bool = False


# --- Relato de erro em questão ----------------------------------------------

class RelatoIn(BaseModel):
    # `parte` é validado contra db.PARTES_RELATO no router, para a lista viver
    # num lugar só (db.py) e não ser duplicada aqui como um pattern.
    parte: str
    comentario: Optional[str] = Field(default=None, max_length=1000)


class MarcaExplicacaoIn(BaseModel):
    status: Literal["ok", "ajustar"]
    nota: str = Field("", max_length=2000)


class CortesiaIn(BaseModel):
    # Admin: Conduta+ de cortesia para uma conta, por e-mail.
    email: str = Field(min_length=3, max_length=254)
    dias: int = Field(ge=1, le=3660)

