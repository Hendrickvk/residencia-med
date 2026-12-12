import { memo, useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useMe } from "../lib/auth";
import { formatarInteiro, slugProva, useResumoPublico, type EdicaoPublica } from "../lib/publico";
import { BANCAS_OFICIAIS } from "../lib/simulados";
import { corDaBarra, pintarBarra } from "../lib/theme";
import "./inicio/landing.css";
import { ligarMovimento } from "./inicio/movimento";

// Página pública (`/`): o que quem recebeu o link vê antes de ter conta.
//
// Versão D, "fluida", aprovada pelo usuário em 08/12/2026: veio de um protótipo
// feito com a skill apple-design (molas, arrasto 1:1, vidro) e com os textos
// enxutos pela stop-slop. O CSS (inicio/landing.css) e o movimento
// (inicio/movimento.ts) são os do protótipo; o que mudou no porte:
// - a questão de exemplo usa o texto do banco (Revalida 2022/1, questão 46) e o
//   começo da discussão que está no banco, no lugar dos comentários escritos
//   para o protótipo. A discussão inteira segue só no app, como nas páginas
//   públicas das provas (scripts/gerar_paginas_publicas.py);
// - a tela de cada banca lista os cadernos de verdade (`/publico/resumo`) e
//   leva às páginas públicas de cada prova;
// - contato, responsável e links legais só aparecem quando preenchidos abaixo.
//
// Quem já tem sessão vai direto ao Painel, e o app instalado abre em /painel.

const TITULO = "Conduta — as provas oficiais do Revalida e do ENAMED, comentadas";

// Rodapé: vazio, a linha não aparece. O contato@ recebe desde 08/12/2026: o
// domínio tem MX no ImprovMX, que repassa para o Gmail do dono.
const CONTATO_EMAIL = "contato@qualaconduta.com.br";
const RESPONSAVEL = "Hendrick van Kampen"; // CNPJ ou nome do responsável
const LINKS_LEGAIS: { rotulo: string; href: string }[] = [{ rotulo: "Privacidade", href: "/privacidade" }];

const COR_PAPEL = "#F3F2EE";

export default function Inicio() {
  const { data: me, isLoading } = useMe();
  // Quem tem sessão costuma receber o /me em poucos décimos e vai ao Painel sem
  // ver esta página piscar; se o /me demorar (API fora, rede lenta), a página
  // aparece mesmo assim — ela é pública e não depende dele.
  const [esperou, setEsperou] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setEsperou(true), 800);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const antes = document.title;
    document.title = TITULO;
    return () => {
      document.title = antes;
    };
  }, []);

  if (me) return <Navigate to="/painel" replace />;
  if (isLoading && !esperou) return <div className="min-h-screen" style={{ background: COR_PAPEL }} />;
  return <Pagina />;
}

// `memo` e sem props: o movimento mexe direto nas classes e nos textos da
// questão, e um re-render por cima disso não pode desfazer o estado da tela.
const Pagina = memo(function Pagina() {
  const raiz = useRef<HTMLDivElement>(null);
  const [banca, setBanca] = useState<string>("REVALIDA");

  useEffect(() => {
    if (!raiz.current) return;
    return ligarMovimento(raiz.current, { abrirProva: setBanca });
  }, []);

  // A barra do navegador no celular segue a cor da página, e não a do tema do
  // app: esta página é sempre clara.
  useEffect(() => {
    const antes = corDaBarra();
    pintarBarra(COR_PAPEL);
    return () => {
      if (antes) pintarBarra(antes);
    };
  }, []);

  return (
    <div className="lp" ref={raiz}>
      <header className="top" id="lp-top">
        <div className="wrap">
          <a href="#" className="logo" aria-label="Conduta, início">
            <Barras />
            <b>Conduta</b>
          </a>
          <nav className="nav" aria-label="Principal">
            <a href="#caso" className="opt">
              Questões
            </a>
            <a href="#painel" className="opt">
              Painel
            </a>
            <a href="#provas" className="opt">
              Provas
            </a>
            <Link to="/login">Entrar</Link>
            <Link to="/login?criar" className="btn btn-dark press">
              Criar conta
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="wrap hero-grid">
            <div className="hero-copy">
              <h1 className="display hero-h">As provas oficiais do Revalida e do ENAMED, comentadas.</h1>
              <p className="lead" style={{ marginTop: "1.5rem" }}>
                Todas as alternativas comentadas, e um painel que mostra primeiro as áreas em que você mais erra.
              </p>
              <div className="acts" id="hero-acts">
                <Link to="/login?criar" className="btn press">
                  Criar conta grátis
                </Link>
                <a href="#caso" className="btn btn-ghost press">
                  Testar uma questão
                </a>
              </div>
              <ul className="bancas" aria-label="Provas disponíveis">
                {BANCAS_OFICIAIS.map((b) => (
                  <li key={b.banca}>
                    <b>{b.nome}</b> · {b.orgao}
                  </li>
                ))}
              </ul>
            </div>
            <Cena />
          </div>
        </section>

        <section className="case-sec" id="caso">
          <div className="wrap case-grid">
            <div style={{ display: "flex", flexDirection: "column", gap: "1rem", paddingTop: ".5rem" }}>
              <h2 className="h2">Faça uma questão agora.</h2>
            </div>
            <figure className="case" id="caso-cartao" aria-label="Questão do Revalida 2022/1, questão 46" style={{ margin: 0 }}>
              <div className="case-h">
                <span>Urgente · Clínica Médica</span>
                <span className="mono" style={{ fontSize: ".8125rem", fontWeight: 600 }}>
                  Revalida 2022/1 · Q46
                </span>
              </div>
              <p className="case-q">{ENUNCIADO}</p>
              <ul className="alts" role="list">
                {ALTERNATIVAS.map((a) => (
                  <li key={a.letra}>
                    <button className="alt press" data-k={a.letra} type="button">
                      <span className="k">{a.letra}</span>
                      <span>{a.texto}</span>
                      <span className="st" />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="case-f">
                <span className="small" id="case-msg" aria-live="polite">
                  Escolha uma alternativa.
                </span>
                <span style={{ display: "flex", gap: ".5rem" }}>
                  <button className="btn btn-ghost press" id="reset" type="button" hidden>
                    Refazer
                  </button>
                  <button className="btn btn-dark press is-off" id="open" type="button" aria-disabled="true" aria-describedby="why-off">
                    Ver conduta
                  </button>
                </span>
              </div>
              <p className="why-off" id="why-off" aria-live="polite" aria-hidden="true">
                <span>Responda primeiro.</span>
              </p>
              {/* Aqui a resposta vale no toque; no app ela pede escolher e confirmar.
                  Dito antes, quem cria a conta não estranha o gesto novo. */}
              <p className="small" style={{ margin: 0, padding: "0 1.25rem 1.1rem" }}>
                No app, você escolhe a alternativa e depois confirma.
              </p>
            </figure>
          </div>
        </section>

        <section className="panel-sec" id="painel" aria-label="Exemplo do painel de triagem">
          <div className="wrap">
            <div className="panel-top">
              <div style={{ display: "flex", flexDirection: "column", gap: ".6rem" }}>
                <span className="mono small" style={{ color: "#A8A59D" }}>
                  Exemplo · 128 de 222 acertos · prova em 71 dias
                </span>
                <h2 className="h2">Clínica Médica é a sua emergência.</h2>
              </div>
              <div className="arrows">
                <button className="arr press" id="prev" type="button" aria-label="Área anterior">
                  ←
                </button>
                <button className="arr press" id="next" type="button" aria-label="Próxima área">
                  →
                </button>
              </div>
            </div>
            <div
              className="rail"
              id="rail"
              tabIndex={0}
              aria-roledescription="carrossel"
              aria-label="Áreas classificadas por triagem; use as setas para navegar"
            >
              <div className="track" id="track">
                {AREAS.map((a) => (
                  <div
                    key={a.area}
                    className="tile"
                    style={{ "--c": a.cor } as React.CSSProperties}
                    role="group"
                    aria-label={`${a.nivel}: ${a.area}, ${a.pct} de acertos`}
                  >
                    <div className="tile-h" style={{ background: a.cor, color: a.texto }}>
                      {a.nivel}
                    </div>
                    <div className="tile-b">
                      <span className="n">{a.pct}</span>
                      <span className="a">{a.area}</span>
                      <span className="meter">
                        <i style={{ width: a.pct.replace(",", ".") }} />
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="how" id="como">
          <div className="wrap how-grid">
            <h2 className="h2">Estude primeiro onde você mais erra.</h2>
            <ol className="steps">
              {PASSOS.map((p) => (
                <li key={p.num}>
                  <span className="num">{p.num}</span>
                  <div>
                    <span className="chip" style={{ background: p.cor, color: p.texto }}>
                      {p.chip}
                    </span>
                    <h3 className="h3">{p.titulo}</h3>
                    <p className="body" style={{ marginTop: ".4rem" }}>
                      {p.corpo}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="rev" id="revisao">
          <div className="wrap rev-grid">
            <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
              <h2 className="h2">Revisão espaçada.</h2>
              <p className="body" style={{ fontSize: "1.0625rem", maxWidth: "28rem" }}>
                Errou, revê em 10 minutos. Acertou, revê daqui a dias. Como foi?
              </p>
            </div>
            <div>
              <div className="seg" id="seg" role="radiogroup" aria-label="Como foi lembrar desse caso">
                <span className="pill" id="pill" aria-hidden="true" />
                <button type="button" role="radio" aria-checked="false" data-d="2 dias">
                  Com esforço
                </button>
                <button type="button" role="radio" aria-checked="true" data-d="6 dias">
                  Lembrei
                </button>
                <button type="button" role="radio" aria-checked="false" data-d="11 dias">
                  Fácil
                </button>
              </div>
              <div className="out" aria-live="polite">
                <span className="body">Volta em</span>
                <span className="mono" id="days">
                  6 dias
                </span>
              </div>
              <div className="sim" id="simulados">
                <h3 className="h3">Simulados no tempo da prova.</h3>
                <p className="body" style={{ marginTop: ".5rem" }}>
                  Caderno completo, na ordem original. No fim, você vê a nota e o que revisar.
                </p>
                <p className="mono small" style={{ margin: ".75rem 0 0" }}>
                  Revalida 2025/1 · questão 97 de 97 · 3:12:08
                </p>
                <button className="hold" id="hold" type="button" aria-describedby="hold-msg">
                  <span className="hold-fill" id="hold-fill" />
                  <span className="hold-l" id="hold-l">
                    Segure para entregar
                  </span>
                </button>
                <p className="small" id="hold-msg" aria-live="polite" style={{ margin: ".5rem 0 0" }}>
                  Não dá para desfazer.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="provas" id="provas">
          <div className="wrap how-grid">
            <div style={{ display: "flex", flexDirection: "column", gap: ".9rem" }}>
              <h2 className="h2">Provas oficiais, questão por questão.</h2>
              <p className="body">Cadernos completos, sem as anuladas.</p>
            </div>
            <div style={{ borderTop: "2px solid var(--ink)" }}>
              {BANCAS_OFICIAIS.map((b) => (
                <button key={b.banca} type="button" className="prow press" data-banca={b.banca}>
                  <b>{b.nome}</b>
                  <span className="mono small c2">{b.orgao}</span>
                  <span className="body c3" style={{ fontSize: ".9375rem" }}>
                    {TIPO_BANCA[b.banca]}
                  </span>
                  <span className="c4" aria-hidden="true" style={{ textAlign: "right" }}>
                    →
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="cta">
          <div className="stripe" aria-hidden="true">
            {CORES.map((c) => (
              <span key={c} style={{ background: c }} />
            ))}
          </div>
          <div className="wrap">
            <div style={{ display: "flex", flexDirection: "column", gap: "1rem", maxWidth: "40rem" }}>
              <h2 className="display" style={{ fontSize: "clamp(2.25rem,4.8vw,4rem)" }}>
                Descubra onde você perde pontos.
              </h2>
              <p style={{ margin: 0, fontSize: "1.125rem", color: "#C9C6BE" }}>Responda algumas questões e veja por onde começar.</p>
            </div>
            <div style={{ display: "flex", gap: ".75rem", flexWrap: "wrap" }}>
              <Link to="/login" className="btn btn-ghost press">
                Entrar
              </Link>
              <Link to="/login?criar" className="btn press">
                Criar conta grátis
              </Link>
            </div>
          </div>
        </section>
      </main>

      <Rodape />

      <TelaDaBanca banca={banca} />

      <div className="dock" id="dock" aria-hidden="true">
        <Link to="/login?criar" className="btn press" tabIndex={-1}>
          Criar conta grátis
        </Link>
      </div>

      <div className="scrim" id="scrim" />
      <section className="sheet" id="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-t">
        <div className="grab" id="grab">
          <span className="bar" aria-hidden="true" />
          <div className="row">
            <div>
              <h3 className="h3" id="sheet-t" tabIndex={-1}>
                Conduta
              </h3>
              <span className="mono small">Revalida 2022/1 · Q46 · começo da discussão</span>
            </div>
            <button className="x press" id="close" type="button">
              Fechar
            </button>
          </div>
        </div>
        <div className="sheet-b">
          <p className="body" style={{ padding: ".25rem 0 1rem", color: "var(--ink)" }}>
            {DISCUSSAO}
          </p>
          {ALTERNATIVAS.map((a) => (
            <div key={a.letra} className="why">
              <h4>
                <span className="mono">{a.letra}</span> {a.texto.replace(/\.$/, "")}{" "}
                {a.letra === "D" ? (
                  <span className="tag" style={{ background: "#E9F4EA", color: "#256B29" }}>
                    Correta
                  </span>
                ) : (
                  <span className="tag" style={{ background: "#FBEDED", color: "#A32020" }}>
                    Errada
                  </span>
                )}
              </h4>
            </div>
          ))}
          <Link to="/experimentar" className="sheet-link">
            Responder outro caso, sem cadastro
          </Link>
        </div>
        <div className="sheet-f">
          <button className="btn btn-ghost press morph" id="copy" type="button">
            <span className="m-a">Copiar link</span>
            <span className="m-b" aria-hidden="true">
              ✓ Copiado
            </span>
          </button>
          <button className="btn press morph" id="save" type="button">
            <span className="m-a">Revisar depois</span>
            <span className="m-s" aria-hidden="true">
              <i className="spin" />
            </span>
            <span className="m-b" aria-hidden="true" id="save-done">
              ✓ Volta em 10 min
            </span>
          </button>
        </div>
      </section>
    </div>
  );
});

// ---------- Conteúdo ----------

const CORES = ["#C62828", "#E8710A", "#F2B705", "#2E7D32", "#1F5FBF"];

// Questão real do banco (Revalida 2022/1, questão 46), com o começo da
// discussão que está no banco. Se a explicação for reescrita, atualizar aqui.
const ENUNCIADO =
  "Uma paciente com 30 anos de idade, sem comorbidades, compareceu à Unidade Básica de Saúde com queixas de disúria, tenesmo vesical, polaciúria e ardência miccional há 2 dias. […] Diante desses dados, a principal hipótese diagnóstica é";
const ALTERNATIVAS = [
  { letra: "A", texto: "pielonefrite grave." },
  { letra: "B", texto: "sepse de foco urinário." },
  { letra: "C", texto: "bacteriúria assintomática." },
  { letra: "D", texto: "infecção de trato urinário não complicada." },
];
const DISCUSSAO =
  "Disúria, polaciúria, ardência e tenesmo vesical de início recente, sem febre nem dor lombar, em uma mulher jovem, não gestante, sem comorbidades e sem alteração conhecida do trato urinário, é cistite — infecção do trato urinário não complicada, a alternativa D. […]";

// O painel de exemplo: as cinco áreas em cinco níveis, a escala inteira de uma vez.
const AREAS = [
  { nivel: "Emergência", area: "Clínica Médica", pct: "32,6%", cor: "#C62828", texto: "#fff" },
  { nivel: "Muito urgente", area: "Ginecologia e Obstetrícia", pct: "46,0%", cor: "#E8710A", texto: "#141414" },
  { nivel: "Urgente", area: "Pediatria", pct: "58,3%", cor: "#F2B705", texto: "#141414" },
  { nivel: "Pouco urgente", area: "Cirurgia", pct: "64,3%", cor: "#2E7D32", texto: "#fff" },
  { nivel: "Não urgente", area: "Preventiva e Social", pct: "86,2%", cor: "#1F5FBF", texto: "#fff" },
];

const PASSOS = [
  { num: "01", chip: "Triagem", cor: "#C62828", texto: "#fff", titulo: "Responda casos reais", corpo: "Filtre por banca, ano e área." },
  {
    num: "02",
    chip: "Conduta",
    cor: "#F2B705",
    texto: "#141414",
    titulo: "Entenda cada alternativa",
    corpo: "Por que a certa está certa e cada errada está errada.",
  },
  {
    num: "03",
    chip: "Reavaliação",
    cor: "#1F5FBF",
    texto: "#fff",
    titulo: "Revise no dia certo",
    corpo: "Você revê cada questão antes de esquecer.",
  },
];

const TIPO_BANCA: Record<string, string> = {
  REVALIDA: "Cadernos oficiais",
  ENAMED: "Cadernos oficiais",
  USP: "Residência médica",
  UNICAMP: "Residência médica",
};

function Barras() {
  const alturas = [20, 16, 12, 8, 5];
  return (
    <span aria-hidden="true" style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 20 }}>
      {CORES.map((c, i) => (
        <span key={c} style={{ width: 4, height: alturas[i], background: c }} />
      ))}
    </span>
  );
}

// ---------- Cena do produto no topo ----------
// A janela é ilustração (aria-hidden); a legenda diz o que ela mostra.
function Cena() {
  return (
    <figure
      className="scene"
      id="scene"
      aria-label="Demonstração: o estudante erra uma questão, vê a resposta correta, abre o comentário e o painel passa Clínica Médica para emergência."
      style={{ margin: 0 }}
    >
      <div className="scene-box" id="scene-box">
        <div className="win" id="win" aria-hidden="true">
          <div className="w-top">
            <span className="w-logo">
              {CORES.map((c, i) => (
                <i key={c} style={{ height: 12 - i * 2, background: c }} />
              ))}
            </span>
            <span className="ph" style={{ width: 64 }} />
            <span style={{ flex: 1 }} />
            <span className="ph" style={{ width: 90 }} />
            <span className="w-av" />
          </div>
          <div className="w-body">
            <div className="w-side">
              <span className="ph" style={{ width: "70%" }} />
              <span className="w-nav on">
                <span className="ph" style={{ width: "62%", background: "#141414", opacity: 0.75 }} />
              </span>
              {["48%", "56%", "40%"].map((w) => (
                <span key={w} className="w-nav">
                  <span className="ph" style={{ width: w }} />
                </span>
              ))}
              <div className="w-tri" id="w-tri">
                <span className="w-tri-l">Clínica Médica</span>
                <span className="w-badge" id="w-badge">
                  <b className="b1">Urgente</b>
                  <b className="b2">Emergência</b>
                </span>
                <span className="w-meter">
                  <i id="w-fill" />
                </span>
              </div>
            </div>
            <div className="w-main" id="w-main">
              <div className="w-q">
                <span className="w-tag">Revalida 2022/1 · Q46</span>
                <span className="ph" style={{ width: "96%", marginTop: 14 }} />
                <span className="ph" style={{ width: "88%" }} />
                <span className="ph" style={{ width: "54%" }} />
                <div className="w-alts">
                  <div className="w-alt" data-a="A">
                    <span className="k">A</span>
                    <span className="ph" style={{ width: "44%" }} />
                  </div>
                  <div className="w-alt" data-a="B">
                    <span className="k">B</span>
                    <span className="ph" style={{ width: "52%" }} />
                  </div>
                  <div className="w-alt" data-a="C" id="w-c">
                    <span className="k">C</span>
                    <span className="t">Bacteriúria assintomática</span>
                  </div>
                  <div className="w-alt" data-a="D" id="w-d">
                    <span className="k">D</span>
                    <span className="t">ITU não complicada</span>
                    <span className="w-ok">Correta</span>
                  </div>
                </div>
              </div>
              <div className="w-card" id="w-card">
                <span className="w-card-t">Conduta</span>
                <span className="ph" style={{ width: "94%", marginTop: 12 }} />
                <span className="ph" style={{ width: "86%" }} />
                <span className="ph" style={{ width: "90%" }} />
                <span className="ph" style={{ width: "62%" }} />
                <span className="w-next" id="w-next">
                  →
                </span>
              </div>
            </div>
          </div>
          <svg className="cursor" id="cursor" width="22" height="22" viewBox="0 0 22 22">
            <path d="M3 2l14 8.2-6.1 1.3-3 5.6z" fill="#141414" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
          </svg>
        </div>
      </div>
      <button className="scene-pause press" id="scene-pause" type="button" aria-pressed="false">
        Pausar animação
      </button>
    </figure>
  );
}

// ---------- Tela cheia de uma banca ----------
// Os cadernos vêm do servidor. Sem resposta (API fora, ainda carregando),
// ficam as barras cinza do protótipo e o botão leva ao "responder sem conta".
function TelaDaBanca({ banca }: { banca: string }) {
  const { data } = useResumoPublico();
  const info = BANCAS_OFICIAIS.find((b) => b.banca === banca) ?? BANCAS_OFICIAIS[0];
  const edicoes: EdicaoPublica[] = (data?.edicoes ?? []).filter((e) => e.banca.toUpperCase() === info.banca);
  const primeira = edicoes[0];
  return (
    <div className="grow" id="grow" role="dialog" aria-modal="true" aria-labelledby="grow-t" hidden>
      <div className="grow-in" id="grow-in">
        <div className="wrap" style={{ paddingTop: "1.25rem", paddingBottom: "3rem" }}>
          <button className="x press" id="grow-back" type="button">
            ← Voltar
          </button>
          <p className="mono small" style={{ margin: "2.5rem 0 .5rem" }}>
            {info.orgao}
          </p>
          <h2 className="display" id="grow-t" tabIndex={-1} style={{ fontSize: "clamp(2.6rem,9vw,5rem)" }}>
            {info.nome}
          </h2>
          <p className="lead" style={{ marginTop: ".75rem" }}>
            {TIPO_BANCA[info.banca]}, questão por questão.
          </p>
          <div className="grow-list">
            {edicoes.length
              ? edicoes.map((e) => (
                  // `<a>` e não `<Link>`: as páginas das provas são HTML
                  // estático gerado no deploy, fora do app.
                  <a key={e.edicao} className="grow-row" href={`/provas/${slugProva(e.banca, e.edicao)}/`}>
                    <b>
                      {info.nome} {e.edicao}
                    </b>
                    <span className="mono small">{formatarInteiro(e.total)} questões</span>
                  </a>
                ))
              : [30, 26, 34].map((w) => (
                  <div key={w} className="grow-row">
                    <span className="ph-d" style={{ width: `${w}%` }} />
                    <span className="ph-d" style={{ width: "16%" }} />
                  </div>
                ))}
          </div>
          <p className="small" style={{ margin: "1rem 0 1.75rem", minHeight: "1.3em" }}>
            {edicoes.length > 0 && `${edicoes.length} ${edicoes.length === 1 ? "caderno" : "cadernos"}`}
          </p>
          {primeira ? (
            <a href={`/provas/${slugProva(primeira.banca, primeira.edicao)}/1/`} className="btn press">
              Começar pela questão 1
            </a>
          ) : (
            <Link to="/experimentar" className="btn press">
              Começar pela questão 1
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- Rodapé ----------
function Rodape() {
  const titulo = { fontSize: 14, fontWeight: 700, color: "#141414", marginBottom: 4 };
  const coluna = { display: "flex", flexDirection: "column" as const, gap: 8 };
  return (
    <footer className="foot" style={{ background: "#EDEBE5", borderTop: "1px solid #DAD7CF" }}>
      <div
        style={{
          maxWidth: 1280,
          margin: "0 auto",
          padding: "64px 32px 32px",
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 170px), 1fr))",
          gap: 40,
          boxSizing: "border-box",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 360 }}>
          <span style={{ fontFamily: "Archivo, sans-serif", fontWeight: 800, fontSize: 20, letterSpacing: "-0.02em" }}>Conduta</span>
          <p style={{ margin: 0, fontSize: 14, color: "#55534E" }}>Provas oficiais comentadas do Revalida, ENAMED, USP e UNICAMP.</p>
          {CONTATO_EMAIL && (
            <p style={{ margin: 0, fontSize: 14, color: "#55534E" }}>
              Contato: <a href={`mailto:${CONTATO_EMAIL}`}>{CONTATO_EMAIL}</a>
            </p>
          )}
        </div>
        <div style={coluna}>
          <span style={titulo}>Plataforma</span>
          <a href="#como">Como funciona</a>
          {/* `<a>` para /provas/: HTML estático gerado no deploy, e o caminho
              por onde o Google chega às provas a partir da home. */}
          <a href="/provas/">Provas</a>
          <a href="#revisao">Revisão espaçada</a>
          <a href="#simulados">Simulados</a>
        </div>
        <div style={coluna}>
          <span style={titulo}>Conta</span>
          <Link to="/login">Entrar</Link>
          <Link to="/login?criar">Criar conta</Link>
          <Link to="/experimentar">Responder sem cadastro</Link>
        </div>
        {LINKS_LEGAIS.length > 0 && (
          <div style={coluna}>
            <span style={titulo}>Legal</span>
            {LINKS_LEGAIS.map((l) => (
              <a key={l.href} href={l.href}>
                {l.rotulo}
              </a>
            ))}
          </div>
        )}
      </div>
      <div
        style={{
          maxWidth: 1280,
          margin: "0 auto",
          padding: "20px 32px 40px",
          borderTop: "1px solid #DAD7CF",
          display: "flex",
          justifyContent: "space-between",
          gap: 16,
          flexWrap: "wrap",
          fontSize: 13,
          color: "#6B6963",
          boxSizing: "border-box",
        }}
      >
        <span>
          © {new Date().getFullYear()} Conduta{RESPONSAVEL ? ` · ${RESPONSAVEL}` : ""}
        </span>
        <span style={{ maxWidth: 640 }}>Questões publicadas pelo INEP, pela FUVEST e pela COMVEST. Comentários do Conduta.</span>
      </div>
    </footer>
  );
}
