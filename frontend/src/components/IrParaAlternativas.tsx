import { ArrowDown } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { prefereMenosMovimento } from "../lib/movimento";

interface Props {
  // O bloco das alternativas.
  alvo: RefObject<HTMLElement | null>;
  // Antes de confirmar. Depois, quem rola está lendo a discussão.
  ativo: boolean;
}

// Enunciado de mais de uma tela empurrava as alternativas para baixo da dobra, e o
// "Confirmar" apagado no pé não dizia por quê (auditoria de 11/12). O botão só
// existe enquanto as alternativas estão abaixo da tela: some sozinho quando elas
// entram, e não aparece num caso curto.
export function IrParaAlternativas({ alvo, ativo }: Props) {
  const [abaixo, setAbaixo] = useState(false);

  useEffect(() => {
    const el = alvo.current;
    if (!ativo || !el) return;
    // Abaixo da tela, e não só fora dela: depois de passar pelas alternativas,
    // quem rolou para cima de novo está relendo o enunciado de propósito.
    const observador = new IntersectionObserver(([entrada]) => {
      setAbaixo(!entrada.isIntersecting && entrada.boundingClientRect.top > 0);
    });
    observador.observe(el);
    return () => observador.disconnect();
  }, [alvo, ativo]);

  // Desligado, o último valor medido não vale: o observador o refaz ao ligar.
  if (!ativo || !abaixo) return null;

  function ir() {
    const el = alvo.current;
    if (!el) return;
    el.scrollIntoView({ block: "start", behavior: prefereMenosMovimento() ? "auto" : "smooth" });
    // Teclado e leitor de tela seguem junto: o foco vai à primeira alternativa.
    el.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus({ preventScroll: true });
  }

  // Acima da faixa da ação da vez, que no celular gruda no pé da tela. No `body`, e não
  // dentro do caso: o caso entra com `transform`, e `fixed` dentro dele deixaria de ser
  // relativo à tela durante a entrada.
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem_+_env(safe-area-inset-bottom))] z-20 flex justify-center sm:bottom-8">
      <button
        type="button"
        onClick={ir}
        className="pointer-events-auto inline-flex h-10 animate-surgir items-center gap-2 rounded-full border border-line bg-surface px-4 text-[14px] font-semibold text-ink shadow-cartao transition duration-hover ease-brand hover:border-muted active:scale-[0.97]"
      >
        <ArrowDown size={16} strokeWidth={2} aria-hidden="true" />
        Ir para as alternativas
      </button>
    </div>,
    document.body,
  );
}
