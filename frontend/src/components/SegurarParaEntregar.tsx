import { useEffect, useRef, useState } from "react";
import { prefereMenosMovimento } from "../lib/movimento";

interface Props {
  onEntregar: () => void;
  disabled?: boolean;
  rotulo?: string;
  // id do texto que explica o que segurar faz (aria-describedby).
  descritoPor?: string;
  className?: string;
}

// Quanto tempo segurar, em ms. O mesmo da página inicial (pages/inicio/movimento.ts).
const DURACAO = 1100;

// "Segure para entregar", como na página inicial: o preenchimento cresce
// enquanto o dedo (ou Espaço/Enter) segura, e entrega ao chegar ao fim. Soltar
// antes devolve o preenchimento a partir de onde parou, e segurar de novo no
// meio da volta continua dali: tudo num só valor animado por quadro, nunca
// por transição CSS, que não daria para pegar no meio.
export function SegurarParaEntregar({ onEntregar, disabled = false, rotulo = "Segure para entregar", descritoPor, className = "" }: Props) {
  const preenchimento = useRef<HTMLSpanElement>(null);
  const progresso = useRef(0); // 0 a 1
  const segurando = useRef(false);
  const quadro = useRef(0);
  const anterior = useRef(0);
  const [entregue, setEntregue] = useState(false);
  const entregar = useRef(onEntregar);
  useEffect(() => {
    entregar.current = onEntregar;
  }, [onEntregar]);

  useEffect(() => () => cancelAnimationFrame(quadro.current), []);

  function pintar() {
    if (preenchimento.current) preenchimento.current.style.transform = `scaleX(${progresso.current})`;
  }

  function passo(agora: number) {
    const dt = Math.min(64, agora - anterior.current);
    anterior.current = agora;
    if (segurando.current) {
      progresso.current = Math.min(1, progresso.current + dt / DURACAO);
      pintar();
      if (progresso.current >= 1) {
        segurando.current = false;
        setEntregue(true);
        if (navigator.vibrate && !prefereMenosMovimento()) navigator.vibrate(20);
        entregar.current();
        return;
      }
    } else {
      // Volta amortecida, sem passar do zero: cerca de 0,3 s, como a mola da home.
      progresso.current = prefereMenosMovimento() ? 0 : progresso.current * Math.exp(-dt / 70);
      if (progresso.current < 0.002) progresso.current = 0;
      pintar();
      if (progresso.current === 0) return;
    }
    quadro.current = requestAnimationFrame(passo);
  }

  function comecar() {
    if (disabled || entregue || segurando.current) return;
    segurando.current = true;
    cancelAnimationFrame(quadro.current);
    anterior.current = performance.now();
    quadro.current = requestAnimationFrame(passo);
  }

  function soltar() {
    if (!segurando.current) return;
    segurando.current = false;
    cancelAnimationFrame(quadro.current);
    anterior.current = performance.now();
    quadro.current = requestAnimationFrame(passo);
  }

  return (
    <button
      type="button"
      disabled={disabled}
      aria-describedby={descritoPor}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        comecar();
      }}
      onPointerUp={soltar}
      onPointerCancel={soltar}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          comecar();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          soltar();
        }
      }}
      onBlur={soltar}
      className={`relative isolate inline-flex h-11 select-none items-center justify-center overflow-hidden rounded-btn px-5 text-[15px] font-semibold transition-colors duration-hover ease-brand [-webkit-touch-callout:none] [touch-action:none] disabled:cursor-not-allowed disabled:text-faint ${
        entregue ? "bg-t4 text-t4-on" : "bg-line-soft text-ink"
      } ${className}`}
    >
      <span
        ref={preenchimento}
        aria-hidden="true"
        className={`absolute inset-0 -z-10 origin-left bg-ink ${entregue ? "opacity-0" : ""}`}
        style={{ transform: "scaleX(0)" }}
      />
      {/* O rótulo inverte onde o preenchimento passa, como na home. */}
      <span className={entregue ? "" : "text-white mix-blend-difference"}>{entregue ? "✓ Entregue" : rotulo}</span>
    </button>
  );
}
