"""
Páginas estáticas das provas oficiais, para o Google achar o Conduta.

O app é uma página só: o Google recebe um HTML vazio e só a home entrava no
sitemap. Quem procura "Revalida 2025/1 questão 42" não tinha como cair aqui.
Este script lê o banco e escreve, dentro de `frontend/dist/`:

- `provas/index.html` — a lista de provas oficiais;
- `provas/<prova>/index.html` — uma prova, questão por questão;
- `provas/<prova>/<numero>/index.html` — uma questão: enunciado, alternativas,
  a resposta oficial e o começo da discussão, com o botão para responder no
  app (`/experimentar?q=<id>`), onde está a discussão inteira;
- `sitemap.xml` — a home, o `/experimentar` e todas as páginas acima.

**A discussão inteira não vai para a página pública**: ela é o conteúdo próprio
do Conduta, e o caminho dela continua sendo o app, com teto diário
(`/praticar/sessao`, `/publico/caso`). A página mostra o primeiro parágrafo.
O enunciado, as alternativas e o gabarito já são públicos: o INEP, a FUVEST e
a COMVEST publicam os cadernos.

O Caddy serve isto sem mudança nenhuma: `try_files {path}` encontra a pasta
quando o endereço termina em barra, e todos os links daqui terminam em barra.
Sem a barra, o app (rota `/provas/*`) acrescenta e recarrega.

Uso, depois do `npm run build` e antes de empacotar o `dist/` (DEPLOY.md §8):

    python scripts/gerar_paginas_publicas.py            # escreve em frontend/dist
    python scripts/gerar_paginas_publicas.py --saida X  # noutra pasta

Só lê o banco.
"""

import argparse
import html
import json
import re
import sys
import unicodedata
from datetime import date
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

SITE = "https://qualaconduta.com.br"
NOME_BANCA = {"REVALIDA": "Revalida", "ENAMED": "ENAMED", "USP": "USP", "UNICAMP": "UNICAMP"}
ORGAO_BANCA = {"REVALIDA": "INEP", "ENAMED": "INEP", "USP": "FUVEST", "UNICAMP": "COMVEST"}
LETRAS = "ABCDE"
# O começo da discussão: até o fim da frase que passa deste tamanho.
TAMANHO_PREVIA = 320


def esc(texto) -> str:
    return html.escape(str(texto or ""), quote=True)


def nome_prova(banca: str, edicao: str) -> str:
    return f"{NOME_BANCA.get(banca.upper(), banca)} {edicao}"


def slug_prova(banca: str, edicao: str) -> str:
    """"REVALIDA", "2025/1" -> "revalida-2025-1". Estável: é endereço público."""
    bruto = unicodedata.normalize("NFKD", f"{banca}-{edicao}").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", bruto.lower()).strip("-")


def url_prova(banca, edicao) -> str:
    return f"/provas/{slug_prova(banca, edicao)}/"


def url_questao(banca, edicao, numero) -> str:
    return f"{url_prova(banca, edicao)}{int(numero)}/"


def blocos_enunciado(enunciado: str) -> str:
    """O mesmo que `lib/enunciado.ts`: linhas `| a | b |` viram tabela, o resto
    vira parágrafo. Uma linha só com `|` continua texto."""
    saida, tabela = [], []

    def fechar():
        if len(tabela) >= 2:
            cab = "".join(f"<th>{esc(c)}</th>" for c in tabela[0])
            corpo = "".join("<tr>" + "".join(f"<td>{esc(c)}</td>" for c in linha) + "</tr>" for linha in tabela[1:])
            saida.append(f'<div class="tabela"><table><thead><tr>{cab}</tr></thead><tbody>{corpo}</tbody></table></div>')
        elif tabela:
            saida.append(f"<p>{esc(' | '.join(tabela[0]))}</p>")
        tabela.clear()

    for linha in (enunciado or "").split("\n"):
        if linha.strip().startswith("|"):
            tabela.append([c.strip() for c in linha.strip().strip("|").split("|")])
            continue
        fechar()
        if linha.strip():
            saida.append(f"<p>{esc(linha.strip())}</p>")
    fechar()
    return "\n".join(saida)


def previa_discussao(explicacao: str, tamanho=TAMANHO_PREVIA) -> str:
    """Primeiro parágrafo, cortado no fim da frase depois de `tamanho`."""
    paragrafo = next((p.strip() for p in re.split(r"\n\s*\n|\n", explicacao or "") if p.strip()), "")
    if len(paragrafo) <= tamanho:
        return paragrafo
    corte = re.search(r"[.!?](\s|$)", paragrafo[tamanho:])
    return paragrafo[: tamanho + corte.end()].strip() if corte else paragrafo[:tamanho].rstrip() + "…"


def resumo(texto: str, tamanho=155) -> str:
    """Uma linha para `<meta description>` e para a lista da prova."""
    limpo = " ".join(l.strip() for l in (texto or "").split("\n") if l.strip() and not l.strip().startswith("|"))
    return limpo if len(limpo) <= tamanho else limpo[:tamanho].rsplit(" ", 1)[0] + "…"


# A Archivo servida pelo próprio Conduta (frontend/public/fonts/, que o build
# copia para o dist/), como no app (frontend/src/styles/fontes.css): sem Google
# Fonts, que pedia outro servidor antes do texto e mandava o IP de quem lê ao
# Google. O latin tem preload no <head>; o latin-ext só baixa se a página usar.
FONTES = """
@font-face{font-family:Archivo;font-style:normal;font-display:swap;font-weight:100 900;font-stretch:62% 125%;src:url(/fonts/archivo-latin-wdth-normal.woff2) format("woff2-variations"),url(/fonts/archivo-latin-wdth-normal.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:Archivo;font-style:normal;font-display:swap;font-weight:100 900;font-stretch:62% 125%;src:url(/fonts/archivo-latin-ext-wdth-normal.woff2) format("woff2-variations"),url(/fonts/archivo-latin-ext-wdth-normal.woff2) format("woff2");unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
"""

CSS = FONTES + """
:root{--ground:#f2f3ef;--surface:#fff;--ink:#111315;--ink-2:#3e4247;--muted:#6c7178;--line:#dfe1dc;--line-soft:#ecede9;--t1:#cf3328;--t2:#f17c1b;--t3:#edbb1c;--t4:#23804a;--t4-soft:#e1f2e7;--t5:#2d6cd2;--t3-soft:#fbf2d3}
@media (prefers-color-scheme:dark){:root{--ground:#0e1012;--surface:#16191c;--ink:#ecedea;--ink-2:#c3c6c2;--muted:#8e949a;--line:#2a2e32;--line-soft:#1f2326;--t4-soft:#14301f;--t3-soft:#3a3113}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--ground);color:var(--ink);font-family:Archivo,"Arial Narrow",Arial,sans-serif;font-size:16px;line-height:1.5}
a{color:inherit}
.topo{max-width:1200px;margin:0 auto;height:64px;display:flex;align-items:center;justify-content:space-between;padding:0 16px}
.marca{display:flex;align-items:center;gap:10px;text-decoration:none;font-weight:800;font-size:21px;font-stretch:115%;letter-spacing:-.02em}
.barras{display:flex;align-items:flex-end;gap:2px;height:20px}.barras i{display:block;width:4px;border-radius:1px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:44px;padding:0 20px;border-radius:10px;background:var(--ink);color:var(--surface);font-weight:600;font-size:15px;text-decoration:none}
.btn.sec{background:var(--surface);color:var(--ink-2);border:1px solid var(--line);font-weight:500}
.btn.peq{height:40px;padding:0 16px}
main{max-width:720px;margin:0 auto;padding:8px 16px 64px}
.trilha{font-size:14px;color:var(--muted);margin:8px 0 20px}.trilha a{text-decoration:none}.trilha a:hover{color:var(--ink);text-decoration:underline}
h1{font-size:32px;line-height:1.08;letter-spacing:-.03em;font-weight:800;margin:0 0 8px}
h2{font-size:22px;letter-spacing:-.02em;font-weight:800;margin:0 0 8px}
.sub{color:var(--ink-2);font-size:17px;margin:0 0 24px}
.rotulo{font-size:13px;font-weight:700;font-stretch:70%;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.caso{background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:24px;display:flex;flex-direction:column;gap:20px}
.caso p{margin:0}.enunciado p{font-size:17.5px;line-height:1.75;font-stretch:108%;margin:0 0 14px}
.tabela{overflow-x:auto;border:1px solid var(--line);border-radius:10px;margin:0 0 14px}
table{border-collapse:collapse;width:100%;font-size:15px}th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--line-soft);vertical-align:top}th{background:var(--ground)}
ol.alts{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
ol.alts li{display:grid;grid-template-columns:32px 1fr;gap:14px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:12px}
ol.alts b{display:flex;width:32px;height:32px;align-items:center;justify-content:center;border-radius:7px;background:var(--ground);color:var(--muted);font-weight:800}
details{border-top:1px solid var(--line-soft);padding-top:20px}summary{cursor:pointer;font-weight:700;font-size:16px}
.resp{font-size:22px;font-weight:800;letter-spacing:-.02em;margin:16px 0 8px}
.disc{color:var(--ink-2);font-size:16.5px;line-height:1.75}
.aviso{background:var(--t3-soft);border-radius:10px;padding:10px 14px;font-size:15px;margin:8px 0}
.cta{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:16px}
.nota{color:var(--muted);font-size:14px}
.nav{display:flex;justify-content:space-between;gap:12px;margin-top:24px;font-size:15px}
.lista{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.lista a{display:block;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px 16px;text-decoration:none}
.lista a:hover{border-color:var(--muted)}.lista .n{font-weight:800;margin-right:8px}.lista .meta{display:block;color:var(--muted);font-size:14px;margin-top:2px}
.grupo{margin:28px 0 10px}
footer{max-width:720px;margin:0 auto;padding:24px 16px 48px;color:var(--muted);font-size:14px}
@media (min-width:768px){.topo{padding:0 40px}h1{font-size:40px}.caso{padding:36px 44px}}
"""

BARRAS = "".join(
    f'<i style="height:{h}px;background:var(--{c})"></i>' for h, c in ((20, "t1"), (16, "t2"), (12, "t3"), (8, "t4"), (4, "t5"))
)


def pagina(*, titulo, descricao, caminho, corpo, json_ld=None) -> str:
    ld = ""
    if json_ld:
        # `</` dentro do JSON fecharia o <script>: um enunciado pode ter "</".
        dados = json.dumps(json_ld, ensure_ascii=False).replace("</", "<\\/")
        ld = f'<script type="application/ld+json">{dados}</script>'
    return f"""<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>{esc(titulo)}</title>
<meta name="description" content="{esc(descricao)}" />
<link rel="canonical" href="{SITE}{caminho}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Conduta" />
<meta property="og:locale" content="pt_BR" />
<meta property="og:url" content="{SITE}{caminho}" />
<meta property="og:title" content="{esc(titulo)}" />
<meta property="og:description" content="{esc(descricao)}" />
<meta property="og:image" content="{SITE}/compartilhar.png" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<link rel="preload" href="/fonts/archivo-latin-wdth-normal.woff2" as="font" type="font/woff2" crossorigin />
<style>{CSS}</style>
{ld}
</head>
<body>
<header class="topo">
<a class="marca" href="/"><span class="barras" aria-hidden="true">{BARRAS}</span>Conduta</a>
<a class="btn peq" href="/login?criar">Criar conta grátis</a>
</header>
<main>
{corpo}
</main>
<footer>As questões são das provas oficiais publicadas pelo INEP, pela FUVEST e pela COMVEST. As explicações são próprias do Conduta.</footer>
</body>
</html>
"""


def pagina_questao(q, prova, anterior, proxima) -> str:
    banca, edicao, numero = prova["banca"], prova["edicao"], prova["numero_prova"]
    nome = nome_prova(banca, edicao)
    caminho = url_questao(banca, edicao, numero)
    alternativas = q["alternativas"]
    if isinstance(alternativas, str):
        alternativas = json.loads(alternativas)
    letras = [l for l in LETRAS if l in alternativas]
    tema = " · ".join(x for x in (q.get("area"), q.get("especialidade"), q.get("subtopico")) if x)
    previa = previa_discussao(q.get("explicacao") or "")
    preliminar = prova.get("gabarito_preliminar")

    # A figura só sai com sessão (`/questoes/{id}/imagem`), então quem não tem
    # conta não responde esta: o botão leva a criar a conta.
    cta = (
        '<div class="cta"><a class="btn" href="/login?criar">Criar conta grátis e responder</a>'
        '<span class="nota">A discussão completa está no app.</span></div>'
        if q.get("tem_imagem") else
        f'<div class="cta"><a class="btn" href="/experimentar?q={int(q["id"])}">Responder e ler a discussão completa</a>'
        '<span class="nota">Grátis, sem cadastro.</span></div>'
    )
    alts = "".join(f"<li><b>{l}</b><span>{esc(alternativas[l])}</span></li>" for l in letras)
    figura = (
        '<p class="nota">Esta questão tem uma figura, que aparece quando você responde no Conduta.</p>'
        if q.get("tem_imagem") else ""
    )
    aviso = (
        '<p class="aviso">Gabarito provisório. O oficial do INEP sai em dezembro.</p>' if preliminar else ""
    )
    nav = '<nav class="nav" aria-label="Questões">'
    nav += f'<a href="{url_questao(banca, edicao, anterior)}">← Questão {anterior}</a>' if anterior else "<span></span>"
    nav += f'<a href="{url_prova(banca, edicao)}">Todas as questões</a>'
    nav += f'<a href="{url_questao(banca, edicao, proxima)}">Questão {proxima} →</a>' if proxima else "<span></span>"
    nav += "</nav>"

    corpo = f"""
<p class="trilha"><a href="/provas/">Provas</a> › <a href="{url_prova(banca, edicao)}">{esc(nome)}</a> › Questão {numero}</p>
<h1>{esc(nome)}, questão {numero}</h1>
<p class="sub">{esc(tema) if tema else "Prova oficial comentada"}</p>
<article class="caso">
<div class="enunciado">{blocos_enunciado(q["enunciado"])}</div>
{figura}
<ol class="alts">{alts}</ol>
<details>
<summary>Ver a resposta oficial</summary>
<p class="resp">Resposta: {esc(q["resposta_correta"])}</p>
{aviso}
{f'<p class="disc">{esc(previa)}</p>' if previa else ""}
</details>
{cta}
</article>
{nav}
"""
    titulo = f"{nome}, questão {numero} comentada — Conduta"
    descricao = f"{nome}, questão {numero}: {resumo(q['enunciado'], 120)} Resposta e discussão de cada alternativa."
    json_ld = {
        "@context": "https://schema.org",
        "@type": "Quiz",
        "name": f"{nome}, questão {numero}",
        "educationalAlignment": {"@type": "AlignmentObject", "alignmentType": "educationalSubject",
                                 "targetName": q.get("area") or "Medicina"},
        "hasPart": {
            "@type": "Question",
            "eduQuestionType": "Multiple choice",
            "text": q["enunciado"],
            "suggestedAnswer": [{"@type": "Answer", "position": i, "text": alternativas[l]}
                                for i, l in enumerate(letras) if l != q["resposta_correta"]],
            "acceptedAnswer": {"@type": "Answer", "position": letras.index(q["resposta_correta"]),
                               "text": alternativas[q["resposta_correta"]],
                               **({"answerExplanation": {"@type": "Comment", "text": previa}} if previa else {})},
        },
    }
    return caminho, pagina(titulo=titulo, descricao=descricao, caminho=caminho, corpo=corpo, json_ld=json_ld)


def pagina_prova(edicao_info, questoes) -> str:
    banca, edicao = edicao_info["banca"], edicao_info["edicao"]
    nome = nome_prova(banca, edicao)
    caminho = url_prova(banca, edicao)
    itens = "".join(
        f'<li><a href="{url_questao(banca, edicao, numero)}"><span class="n">{numero}</span>{esc(resumo(q["enunciado"], 110))}'
        f'<span class="meta">{esc(" · ".join(x for x in (q.get("area"), q.get("especialidade")) if x))}</span></a></li>'
        for numero, q in questoes
    )
    orgao = ORGAO_BANCA.get(banca.upper(), "")
    corpo = f"""
<p class="trilha"><a href="/provas/">Provas</a> › {esc(nome)}</p>
<h1>{esc(nome)} comentada</h1>
<p class="sub">A prova oficial{f" ({esc(orgao)})" if orgao else ""}, questão por questão, na ordem do caderno, com a resposta e a discussão de cada alternativa. As anuladas ficaram de fora.</p>
<div class="cta" style="margin:0 0 24px"><a class="btn" href="/experimentar">Responder um caso agora</a><span class="nota">Grátis, sem cadastro.</span></div>
<ol class="lista">{itens}</ol>
"""
    titulo = f"{nome} comentada, questão por questão — Conduta"
    descricao = f"As questões da prova {nome} comentadas, com a resposta oficial e a discussão de cada alternativa. Grátis."
    return caminho, pagina(titulo=titulo, descricao=descricao, caminho=caminho, corpo=corpo)


def pagina_indice(edicoes) -> str:
    grupos = {}
    for e in edicoes:
        grupos.setdefault(e["banca"].upper(), []).append(e)
    corpo = """
<h1>Provas oficiais comentadas</h1>
<p class="sub">Revalida, ENAMED e provas de residência de São Paulo, questão por questão, com a resposta e a discussão de cada alternativa.</p>
"""
    for banca in ("REVALIDA", "ENAMED", "USP", "UNICAMP", *sorted(set(grupos) - set(NOME_BANCA))):
        if banca not in grupos:
            continue
        corpo += f'<h2 class="grupo">{esc(NOME_BANCA.get(banca, banca))}</h2><ul class="lista">'
        for e in grupos[banca]:
            corpo += (f'<li><a href="{url_prova(e["banca"], e["edicao"])}"><span class="n">{esc(nome_prova(e["banca"], e["edicao"]))}</span>'
                      f'<span class="meta">{e["total"]} questões</span></a></li>')
        corpo += "</ul>"
    return "/provas/", pagina(
        titulo="Provas oficiais do Revalida e do ENAMED comentadas — Conduta",
        descricao="As provas oficiais do Revalida, do ENAMED, da USP e da UNICAMP, comentadas questão por questão. Grátis.",
        caminho="/provas/", corpo=corpo,
    )


def sitemap(caminhos) -> str:
    hoje = date.today().isoformat()
    urls = "".join(f"  <url><loc>{SITE}{esc(c)}</loc><lastmod>{hoje}</lastmod></url>\n" for c in caminhos)
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{urls}</urlset>\n'


def montar(edicoes, questoes_da_edicao):
    """Todas as páginas, como {caminho: html}, mais o sitemap. Separado do banco
    para o teste montar com dados de mentira.

    `questoes_da_edicao(banca, edicao)` devolve [(numero, questao)] na ordem do caderno."""
    paginas = {}
    caminho, conteudo = pagina_indice(edicoes)
    paginas[caminho] = conteudo
    for e in edicoes:
        lista = questoes_da_edicao(e["banca"], e["edicao"])
        caminho, conteudo = pagina_prova(e, lista)
        paginas[caminho] = conteudo
        numeros = [n for n, _ in lista]
        for i, (numero, q) in enumerate(lista):
            prova = {"banca": e["banca"], "edicao": e["edicao"], "numero_prova": numero,
                     "gabarito_preliminar": e.get("gabarito_preliminar")}
            anterior = numeros[i - 1] if i > 0 else None
            proxima = numeros[i + 1] if i + 1 < len(numeros) else None
            caminho, conteudo = pagina_questao(q, prova, anterior, proxima)
            paginas[caminho] = conteudo
    return paginas, sitemap(["/", "/experimentar", *paginas])


def _questoes_do_banco(banca, edicao):
    from conduta import db
    from api.serialize import questao_publica
    with db.get_conn() as conn:
        linhas = conn.execute(
            "SELECT questao_id, numero_prova FROM questoes_provas WHERE banca = ? AND edicao = ? ORDER BY numero_prova",
            (banca, edicao),
        ).fetchall()
    ids = [l["questao_id"] for l in linhas]
    por_id = {q["id"]: questao_publica(q) for q in db.obter_questoes_por_ids(ids, usuario_id=None)}
    return [(l["numero_prova"], por_id[l["questao_id"]]) for l in linhas if l["questao_id"] in por_id]


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--saida", default=str(RAIZ / "frontend" / "dist"))
    args = parser.parse_args()
    saida = Path(args.saida)
    if not (saida / "index.html").exists():
        sys.exit(f"{saida} não tem index.html: rode `npm run build` antes.")

    from conduta import db
    paginas, mapa = montar(db.listar_edicoes_oficiais(), _questoes_do_banco)
    for caminho, conteudo in paginas.items():
        destino = saida / caminho.strip("/") / "index.html"
        destino.parent.mkdir(parents=True, exist_ok=True)
        destino.write_text(conteudo, encoding="utf-8")
    (saida / "sitemap.xml").write_text(mapa, encoding="utf-8")
    print(f"{len(paginas)} páginas em {saida / 'provas'}, sitemap com {len(paginas) + 2} endereços.")


if __name__ == "__main__":
    main()
