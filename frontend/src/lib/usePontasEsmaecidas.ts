import { useEffect, type RefObject } from "react";
import { medirPontas } from "./pontasEsmaecidas";

// Liga as pontas esmaecidas (lib/pontasEsmaecidas.ts) a uma fileira que rola de
// lado. Escreve direto no elemento (`data-rola`, `--ponta-ini`, `--ponta-fim`),
// sem render: a classe `.pontas-esmaecidas` do theme.css faz o resto. Uma
// leitura por quadro, no máximo; o ResizeObserver cobre a virada do celular e
// a fileira que só passa a rolar abaixo de `sm`.
export function usePontasEsmaecidas(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let quadro = 0;
    function ler() {
      quadro = 0;
      if (!el) return;
      const p = medirPontas(el.scrollLeft, el.scrollWidth, el.clientWidth);
      if (p.rola) el.setAttribute("data-rola", "");
      else el.removeAttribute("data-rola");
      el.style.setProperty("--ponta-ini", `${p.inicio}px`);
      el.style.setProperty("--ponta-fim", `${p.fim}px`);
    }
    function agendar() {
      if (!quadro) quadro = requestAnimationFrame(ler);
    }
    ler();
    el.addEventListener("scroll", agendar, { passive: true });
    const obs = new ResizeObserver(agendar);
    obs.observe(el);
    if (el.firstElementChild) obs.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", agendar);
      obs.disconnect();
      if (quadro) cancelAnimationFrame(quadro);
    };
  }, [ref]);
}
