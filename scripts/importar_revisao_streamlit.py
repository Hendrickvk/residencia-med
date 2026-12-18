"""
Traz para o banco as marcas da revisão das explicações feitas no admin antigo
em Streamlit. Ele gravava num arquivo do servidor, `backups/revisao_explicacoes.json`
(`{"<questao_id>": {"status": "ok"|"ajustar", "nota": "...", "em": "AAAA-MM-DDTHH:MM:SS"}}`);
o admin no app grava na tabela `revisao_explicacoes`, e sem isto as marcas antigas
ficariam para trás quando o Streamlit sair.

Uma marca por questão, a última vale, como no admin: a do arquivo só entra se a
questão não tem marca no banco ou se a do banco é mais antiga. Questão que não
existe mais fica de fora. Rodar de novo não muda nada.

Não grava em `admin_acoes`: o script não tem uma conta de admin por trás, e a
auditoria é das ações feitas pelo app.

Por padrão simula numa transação que é desfeita no fim. Grava com --aplicar.

    python scripts/importar_revisao_streamlit.py                 # simula
    python scripts/importar_revisao_streamlit.py --aplicar       # grava
    python scripts/importar_revisao_streamlit.py outro.json      # outro arquivo
"""

import argparse
import datetime
import json
import pathlib
import sys

RAIZ = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

from conduta import db  # noqa: E402

ARQUIVO_PADRAO = RAIZ / "backups" / "revisao_explicacoes.json"


class Simulacao(Exception):
    """Levantada no fim da simulação para o `get_conn` desfazer a transação."""


def ler_marcas(caminho):
    """[(questao_id, status, nota, em)] válidas e a lista do que foi recusado."""
    with open(caminho, encoding="utf-8") as f:
        bruto = json.load(f)
    if not isinstance(bruto, dict):
        raise SystemExit(f"{caminho}: esperava um objeto JSON com uma chave por questão.")
    marcas, recusadas = [], []
    for chave, m in bruto.items():
        try:
            questao_id = int(chave)
            status = m["status"]
            if status not in ("ok", "ajustar"):
                raise ValueError(f"status {status!r}")
            nota = (m.get("nota") or "").strip()
            em = datetime.datetime.fromisoformat(m["em"]).replace(tzinfo=None)
        except (ValueError, KeyError, TypeError, AttributeError) as erro:
            recusadas.append((chave, str(erro)))
            continue
        marcas.append((questao_id, status, nota, em))
    return marcas, recusadas


def importar(marcas, *, aplicar):
    contagem = {"novas": 0, "atualizadas": 0, "mantidas": 0, "sem_questao": 0}
    try:
        with db.get_conn() as conn:
            ids = [m[0] for m in marcas]
            existentes = {
                l["id"] for l in conn.execute(
                    "SELECT id FROM questoes WHERE id = ANY(?)", (ids,)
                ).fetchall()
            } if ids else set()
            atuais = {
                l["questao_id"]: l["em"] for l in conn.execute(
                    "SELECT questao_id, em FROM revisao_explicacoes WHERE questao_id = ANY(?)", (ids,)
                ).fetchall()
            } if ids else {}
            for questao_id, status, nota, em in marcas:
                if questao_id not in existentes:
                    contagem["sem_questao"] += 1
                    continue
                if questao_id in atuais and atuais[questao_id] >= em:
                    contagem["mantidas"] += 1
                    continue
                conn.execute("""
                    INSERT INTO revisao_explicacoes (questao_id, status, nota, em) VALUES (?, ?, ?, ?)
                    ON CONFLICT (questao_id) DO UPDATE
                        SET status = excluded.status, nota = excluded.nota, em = excluded.em
                        WHERE revisao_explicacoes.em < excluded.em
                """, (questao_id, status, nota, em))
                contagem["atualizadas" if questao_id in atuais else "novas"] += 1
            if not aplicar:
                raise Simulacao
    except Simulacao:
        pass
    return contagem


def main():
    p = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    p.add_argument("arquivo", nargs="?", default=str(ARQUIVO_PADRAO))
    p.add_argument("--aplicar", action="store_true", help="grava (sem isto, só simula)")
    args = p.parse_args()

    marcas, recusadas = ler_marcas(args.arquivo)
    for chave, motivo in recusadas:
        print(f"recusada: {chave} ({motivo})")
    contagem = importar(marcas, aplicar=args.aplicar)
    modo = "gravado" if args.aplicar else "simulação, nada gravado"
    print(
        f"{len(marcas)} marca(s) no arquivo ({modo}): "
        f"{contagem['novas']} nova(s), {contagem['atualizadas']} atualizada(s), "
        f"{contagem['mantidas']} mantida(s) (o banco já tem uma igual ou mais nova), "
        f"{contagem['sem_questao']} de questão que não existe mais, "
        f"{len(recusadas)} recusada(s)."
    )


if __name__ == "__main__":
    main()
