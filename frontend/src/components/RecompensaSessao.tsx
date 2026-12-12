import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMe } from "../lib/auth";
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CARTAO_CASO } from "../lib/estilos";
import { formatarNumeroBR } from "../lib/format";
import { resumirGanhos, useGanhos } from "../lib/ganhos";
import { verificarConquistas } from "../lib/progresso";
import { useRespostasPendentes } from "../lib/respostasQueue";
import type { ConquistaNova, ResumoGanhos } from "../lib/types";
import { BarraNivel } from "./BarraNivel";
import { LinhaConquista } from "./Conquista";
import { Cracha } from "./Cracha";
import { Dialog } from "./Dialog";
import { Moeda } from "./Moeda";
import { NumeroAnimado } from "./NumeroAnimado";

// O bloco do fim da sessão: é aqui que a progressão aparece com força, porque o
// caso em si fica sóbrio (DESIGN_TRIAGEM.md §6). Subir de nível acontece quase todo
// dia no começo, então o número só carimba; a troca de patente, que são sete na
// carreira inteira, é a única que abre um diálogo.
export function RecompensaSessao({ resumo }: { resumo: ResumoGanhos }) {
  const { xp, moedas, areas, antes, depois } = resumo;
  const subiu = depois.nivel > antes.nivel;
  const meta = resumo.meta === true;
  const proxima = depois.proxima_patente;
  const [fechouDialogo, setFechouDialogo] = useState(false);
  const CLASSE_LINK =
    "text-apoio font-semibold text-ink underline decoration-line underline-offset-[3px] transition-colors duration-hover hover:decoration-ink";

  return (
    <>
      <section
        aria-label="O que esta sessão rendeu"
        className={`flex animate-entrar flex-col gap-5 ${CARTAO_CASO} p-6`}
      >
        {/* A chave refaz o momento se o nível subir de novo com o resumo aberto. */}
        {(subiu || meta) && <MomentoDoDia key={depois.nivel} subiu={subiu} meta={meta} nivel={depois.nivel} />}
        <AnuncioDoMomento subiu={subiu} meta={meta} nivel={depois.nivel} />

        <div className="flex flex-col gap-2.5">
          <div className="flex items-baseline gap-2">
            <NumeroAnimado className="num-lg" valor={xp} formatar={(v) => `+${formatarNumeroBR(Math.round(v))}`} />
            <span className="text-subtitulo">XP</span>
          </div>
          {moedas > 0 && (
            <span className="flex items-center gap-2 text-bloco tabular-nums">
              <Moeda tamanho={18} />+{formatarNumeroBR(moedas)} moeda{moedas !== 1 ? "s" : ""}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            {/* A chave faz o número carimbar quando o nível sobe. */}
            <span key={depois.nivel} className={`text-bloco ${subiu ? "inline-block animate-marcar" : ""}`}>
              Nível {depois.nivel} · {depois.patente}
            </span>
            <span className="text-apoio tabular-nums text-muted">
              Faltam {formatarNumeroBR(depois.falta)} XP para o nível {depois.nivel + 1}
            </span>
          </div>
          {/* Subiu de nível: a barra recomeça do zero do nível novo. */}
          <BarraNivel
            de={subiu ? 0 : antes.pct}
            pct={depois.pct}
            rotulo={`${Math.round(depois.pct)}% do caminho até o nível ${depois.nivel + 1}`}
          />
        </div>

        {areas.length > 0 && (
          <div className="flex flex-wrap gap-x-5 gap-y-1.5">
            {areas.map((area) => (
              <span key={area.nome} className="text-apoio text-muted">
                {area.nome} <strong className="font-bold tabular-nums text-ink">+{area.xp}</strong>
              </span>
            ))}
          </div>
        )}

        <ConquistasDaSessao />

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line-soft pt-4">
          {depois.libera ? (
            <>
              <span className="text-apoio text-ink-2">
                No nível {depois.libera.nivel} você libera {depois.libera.frase}.
              </span>
              <Link to="/progresso/loja" className={CLASSE_LINK}>
                Ver na loja
              </Link>
            </>
          ) : (
            <Link to="/progresso" className={CLASSE_LINK}>
              Ver meu progresso
            </Link>
          )}
        </div>
      </section>

      <TrocaDePatente
        aberto={antes.patente !== depois.patente && !fechouDialogo}
        nivel={depois.nivel}
        patente={depois.patente}
        proxima={proxima}
        onFechar={() => setFechouDialogo(true)}
      />
    </>
  );
}

// O único momento de festa do resumo, e só nos dias que pedem: subiu de nível ou
// cumpriu a meta de revisão de hoje (auditoria de 11/12: "é a tela de celebração e
// tem o mesmo peso visual das outras"). Nos outros dias o bloco fica como sempre.
// Um anel fecha e o número do nível conta até o novo; na meta, o check se desenha
// no centro. Com "reduzir movimento", tudo já aparece pronto (theme.css zera as
// animações, e a contagem pula para o valor final).
function MomentoDoDia({ subiu, meta, nivel }: { subiu: boolean; meta: boolean; nivel: number }) {
  const titulo = subiu ? `Você chegou ao nível ${nivel}.` : "Meta de revisão cumprida.";
  const apoio = subiu
    ? meta
      ? "E a meta de revisão de hoje está cumprida."
      : "O nível novo já vale no seu crachá."
    : "O bônus da meta já entrou no seu XP.";
  return (
    <div aria-hidden="true" className="flex items-center gap-5 border-b border-line-soft pb-5">
      <span className="relative flex h-[88px] w-[88px] shrink-0 items-center justify-center">
        <span className={`anel-pulso absolute inset-0 rounded-full ${subiu ? "bg-ouro" : "bg-t4"}`} />
        <svg viewBox="0 0 88 88" className="absolute inset-0 h-full w-full -rotate-90">
          <circle cx="44" cy="44" r="40" fill="none" strokeWidth="6" className="stroke-line-soft" />
          <circle
            cx="44"
            cy="44"
            r="40"
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            pathLength={100}
            className={`anel-fecha ${subiu ? "stroke-ouro" : "stroke-t4"}`}
          />
        </svg>
        {subiu ? (
          <NumeroAnimado className="num-md relative" valor={nivel} formatar={(v) => `${Math.round(v)}`} />
        ) : (
          <svg viewBox="0 0 20 20" className="relative h-9 w-9">
            <path
              d="M5.8 10.4l2.8 2.8 5.6-6"
              pathLength={1}
              fill="none"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="check-desenha check-no-anel stroke-t4"
            />
          </svg>
        )}
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="rotulo text-muted">{subiu ? "Nível novo" : "Meta de hoje"}</span>
        <span className="text-subtitulo">{titulo}</span>
        <span className="text-apoio text-ink-2">{apoio}</span>
      </div>
    </div>
  );
}

// O momento é desenho (aria-hidden); quem usa leitor de tela ouve uma frase só.
// A região existe desde que o bloco abre e o texto chega um instante depois:
// região viva que já nasce com texto, muitos leitores não leem.
function AnuncioDoMomento({ subiu, meta, nivel }: { subiu: boolean; meta: boolean; nivel: number }) {
  const frase = [subiu ? `Você chegou ao nível ${nivel}.` : null, meta ? "Meta de revisão de hoje cumprida." : null]
    .filter(Boolean)
    .join(" ");
  const [dito, setDito] = useState("");
  useEffect(() => {
    if (!frase) return;
    const espera = setTimeout(() => setDito(frase), 150);
    return () => clearTimeout(espera);
  }, [frase]);
  return (
    <span role="status" className="sr-only">
      {dito}
    </span>
  );
}

// A conquista sai aqui e não durante o caso, que fica sóbrio. Só pergunta depois de a
// fila de respostas esvaziar: antes disso a última resposta ainda não conta.
function ConquistasDaSessao() {
  const livre = useRespostasPendentes() === 0;
  const [novos, setNovos] = useState<ConquistaNova[]>([]);

  useEffect(() => {
    if (!livre) return;
    let ativo = true;
    verificarConquistas()
      .then((chegaram) => {
        if (!ativo || !chegaram.length) return;
        setNovos((atuais) => [...atuais, ...chegaram.filter((c) => !atuais.some((a) => a.id === c.id))]);
      })
      .catch(() => {
        // Sem conquista agora: a página confere de novo ao abrir, e nada se perde.
      });
    return () => {
      ativo = false;
    };
  }, [livre]);

  const moedas = novos.reduce((soma, c) => soma + c.moedas, 0);
  return (
    <div aria-live="polite">
      {novos.length > 0 && (
        <div className="flex flex-col gap-3 border-t border-line-soft pt-4">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
            {novos.map((c) => (
              <LinhaConquista key={c.id} nome={c.nome} grau={c.grau} obtidaEm={c.obtida_em} nova />
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <span className="flex items-center gap-1.5 text-apoio font-semibold tabular-nums text-ink">
              <Moeda tamanho={14} />+{moedas} moeda{moedas !== 1 ? "s" : ""}
            </span>
            <Link
              to="/progresso/conquistas"
              className="text-apoio font-semibold text-ink underline decoration-line underline-offset-[3px] transition-colors duration-hover hover:decoration-ink"
            >
              Ver as conquistas
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function TrocaDePatente({
  aberto, nivel, patente, proxima, onFechar,
}: {
  aberto: boolean;
  nivel: number;
  patente: string;
  proxima: ResumoGanhos["depois"]["proxima_patente"];
  onFechar: () => void;
}) {
  const { data: me } = useMe();
  return (
    <Dialog titulo="Nova patente" aberto={aberto} onFechar={onFechar} larga>
      <div className="flex flex-wrap justify-center gap-7">
        <div className="w-[300px] max-w-full shrink-0">
          <Cracha me={me} nivel={nivel} patente={patente} />
        </div>
        <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-4">
          <h3 className="text-titulo">
            Nível {nivel}. {patente}.
          </h3>
          <p className="text-corpo text-ink-2">
            {proxima ? `Próxima patente: ${proxima.nome}, no nível ${proxima.nivel}.` : "Você chegou à última patente."}
          </p>
          <div className="mt-auto flex flex-wrap gap-2.5">
            <button type="button" onClick={onFechar} className={BOTAO_PRIMARIO}>
              Continuar
            </button>
            <Link to="/progresso/loja" onClick={onFechar} className={BOTAO_SECUNDARIO}>
              Ver a loja
            </Link>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

// A versão para as sessões que acumulam ganho a ganho: Praticar, Revisão e Baralhos.
export function RecompensaDaSessao() {
  const resumo = resumirGanhos(useGanhos());
  return resumo ? <RecompensaSessao resumo={resumo} /> : null;
}
