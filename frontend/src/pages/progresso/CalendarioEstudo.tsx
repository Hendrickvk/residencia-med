import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CARTAO, CARTAO_CASO } from "../../lib/estilos";
import { DIAS_SEMANA, descreverData, descreverDia, montarGrade } from "../../lib/calendario";
import { useElastico } from "../../lib/elastico";
import { usePontasEsmaecidas } from "../../lib/usePontasEsmaecidas";
import type { DiaEstudo } from "../../lib/types";

// O calendário de estudo: 26 semanas que fecham no sábado desta, uma coluna por
// semana, de domingo a sábado (como no GitHub e no Anki). Cada dia tem o tom do
// XP que rendeu. Tocar num dia mostra o que você fez nele; as setas andam uma
// semana (←→) ou um dia (↑↓). No celular a grade rola de lado e abre no fim,
// onde está hoje, com os dias grandes o bastante para o dedo.

// Em tons de tinta: t1–t5 só dizem nível de triagem (DESIGN_TRIAGEM.md §1). Classes
// inteiras, porque o Tailwind só gera o que encontra escrito por extenso. A opacidade
// fica num miolo dentro do botão, para o contorno do dia escolhido não esmaecer junto.
const TONS = ["bg-line-soft", "bg-ink opacity-[.22]", "bg-ink opacity-[.42]", "bg-ink opacity-[.68]", "bg-ink"];

function tomDoDia(xp: number): string {
  if (xp <= 0) return TONS[0];
  if (xp < 50) return TONS[1];
  if (xp < 150) return TONS[2];
  if (xp < 300) return TONS[3];
  return TONS[4];
}

interface Props {
  hoje: string;
  dias: DiaEstudo[];
  maiorSequencia: number;
  ofensiva: number;
}

export function CalendarioEstudo({ hoje, dias, maiorSequencia, ofensiva }: Props) {
  const { celulas, meses, indiceHoje } = useMemo(() => montarGrade(hoje, dias), [hoje, dias]);
  const [escolhido, setEscolhido] = useState(indiceHoje);
  const rolagem = useRef<HTMLDivElement>(null);
  const grade = useRef<HTMLDivElement>(null);
  const celula = celulas[escolhido] ?? celulas[indiceHoje];

  // Abre no fim, onde está hoje.
  useLayoutEffect(() => {
    const el = rolagem.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);
  useElastico(rolagem);
  usePontasEsmaecidas(rolagem);

  function escolher(i: number, focar = false) {
    if (i < 0 || i >= celulas.length || celulas[i].futuro) return;
    setEscolhido(i);
    if (focar) (grade.current?.children[i] as HTMLElement | undefined)?.focus();
  }

  function teclas(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const passo = { ArrowRight: 7, ArrowLeft: -7, ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (passo === undefined) return;
    e.preventDefault();
    escolher(i + passo, true);
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-bloco">Calendário de estudo</h2>
      <div className="grid grid-cols-3 gap-2">
        {[
          { valor: dias.length, rotulo: "dias nos últimos 6 meses" },
          { valor: ofensiva, rotulo: ofensiva === 1 ? "dia de ofensiva agora" : "dias de ofensiva agora" },
          { valor: maiorSequencia, rotulo: "dias na maior sequência" },
        ].map((n) => (
          <div key={n.rotulo} className={`flex flex-col gap-1 px-3.5 py-3 ${CARTAO}`}>
            <span className="font-mono text-[26px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink">
              {n.valor}
            </span>
            <span className="text-apoio leading-snug text-muted">{n.rotulo}</span>
          </div>
        ))}
      </div>

      <div className={`flex flex-col gap-3 p-4 md:p-5 ${CARTAO_CASO}`}>
        <div ref={rolagem} className="pontas-esmaecidas -mx-1 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]">
          <div className="grid w-full min-w-[440px] grid-cols-[14px_minmax(0,1fr)] gap-x-1.5 gap-y-1">
            <span />
            <div className="grid grid-cols-[repeat(26,minmax(0,1fr))] gap-[3px] text-[12px] leading-none text-muted" aria-hidden="true">
              {meses.map((m, s) => (
                <span key={s} className="whitespace-nowrap">
                  {m}
                </span>
              ))}
            </div>
            <div className="grid grid-rows-7 gap-[3px] text-[12px] leading-none text-faint" aria-hidden="true">
              {DIAS_SEMANA.map((d, i) => (
                <span key={i} className="flex items-center">
                  {i % 2 === 1 ? d : ""}
                </span>
              ))}
            </div>
            <div
              ref={grade}
              role="group"
              aria-label={`Calendário de estudo: ${dias.length} dias nos últimos 6 meses`}
              className="grid grid-flow-col grid-cols-[repeat(26,minmax(0,1fr))] grid-rows-7 gap-[3px]"
            >
              {celulas.map((c, i) => {
                const ativo = i === escolhido;
                const coluna = Math.floor(i / 7);
                if (c.futuro) return <span key={c.iso} className="aspect-square" />;
                return (
                  <button
                    key={c.iso}
                    type="button"
                    tabIndex={ativo ? 0 : -1}
                    aria-pressed={ativo}
                    aria-label={`${descreverData(c.data, hoje)}: ${descreverDia(c.registro)}`}
                    onClick={() => escolher(i)}
                    onKeyDown={(e) => teclas(e, i)}
                    style={{ animationDelay: `${coluna * 14}ms` }}
                    className={`relative aspect-square animate-desvanecer rounded-[3px] transition-transform duration-toggle ease-suave focus-visible:outline-none active:scale-90 ${
                      ativo ? "outline outline-2 outline-offset-1 outline-ink" : i === indiceHoje ? "outline outline-1 outline-offset-1 outline-muted" : ""
                    }`}
                  >
                    <span className={`absolute inset-0 rounded-[3px] ${tomDoDia(c.registro?.xp ?? 0)}`} />
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line-soft pt-3">
          <p key={celula.iso} className="flex animate-desvanecer flex-col gap-0.5" aria-live="polite">
            <span className="text-corpo font-semibold text-ink">{descreverData(celula.data, hoje)}</span>
            <span className="text-apoio tabular-nums text-ink-2">{descreverDia(celula.registro)}</span>
          </p>
          <div className="flex items-center gap-1 text-apoio text-muted" aria-hidden="true">
            Menos
            {TONS.map((tom) => (
              <span key={tom} className={`h-[11px] w-[11px] rounded-[2px] first:ml-1 last:mr-1 ${tom}`} />
            ))}
            Mais
          </div>
        </div>
      </div>
    </section>
  );
}
