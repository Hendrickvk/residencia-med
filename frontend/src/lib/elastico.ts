import { useEffect, type RefObject } from "react";
import { bandaElastica, naBorda } from "./bandaElastica";
import { criarMola } from "./mola";
import { prefereMenosMovimento } from "./movimento";

// Elástico na borda (dica "rubber band past the edge" dos vídeos de design que
// o Hendrick mandou). Numa faixa que rola de lado (calendário, trilha de
// níveis, loja e triagem no celular), puxar além do fim estica o conteúdo um
// pouco e ele volta em mola ao soltar: a borda responde, em vez de só parar.
//
// - O elástico nativo do navegador fica desligado nessas faixas
//   (`overscroll-behavior-x: none`), para não haver dois ao mesmo tempo, e
//   assim um gesto na borda também não volta a página no histórico.
// - Mexe só em `translate` dos filhos diretos: não briga com o `transform`
//   que eles já tenham, e volta a vazio no repouso (um `translate` preso
//   viraria bloco de contenção para os `fixed` de dentro).
// - Gesto mais vertical que horizontal é da página: não estica nada.
// - Com "reduzir movimento", não liga.

const PAUSA_RODA_MS = 90;

export function useElastico(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el || prefereMenosMovimento()) return;
    const anterior = el.style.overscrollBehaviorX;
    el.style.overscrollBehaviorX = "none";

    let puxado = 0; // quanto o gesto passou do fim, antes da banda
    // Em tela larga a mesma faixa vira grade e não rola: aí não estica.
    const rola = () => el.scrollWidth > el.clientWidth + 1;
    const mola = criarMola(0, (x) => {
      const v = Math.abs(x) < 0.25 ? "" : `${x}px 0`;
      for (const filho of el.children) (filho as HTMLElement).style.translate = v;
    });

    function esticar(excesso: number) {
      puxado = excesso;
      mola.fixar(bandaElastica(excesso, el!.clientWidth));
    }
    function soltar() {
      if (puxado === 0 && mola.valor === 0) return;
      puxado = 0;
      mola.para(0, { response: 0.42, damping: 0.86 });
    }

    // Trackpad: a roda de lado chega em rajadas; a faixa volta quando param.
    let pausa = 0;
    function roda(e: WheelEvent) {
      if (!rola() || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      const borda = naBorda(el!.scrollLeft, el!.scrollWidth, el!.clientWidth);
      const indo = puxado + e.deltaX;
      const passa = (borda.inicio && indo < 0) || (borda.fim && indo > 0);
      if (!passa && puxado === 0) return;
      esticar(passa ? indo : 0);
      clearTimeout(pausa);
      pausa = window.setTimeout(soltar, PAUSA_RODA_MS);
    }

    // Toque: só conta o que o dedo anda além do ponto em que a faixa parou.
    let x0 = 0,
      y0 = 0,
      ref0 = 0,
      sentido: "x" | "y" | null = null;
    function tocar(e: TouchEvent) {
      if (e.touches.length !== 1) return;
      mola.parar();
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
      ref0 = x0;
      sentido = null;
    }
    function mover(e: TouchEvent) {
      if (e.touches.length !== 1) return;
      const { clientX: x, clientY: y } = e.touches[0];
      if (!sentido) {
        if (Math.abs(x - x0) < 6 && Math.abs(y - y0) < 6) return;
        sentido = Math.abs(x - x0) > Math.abs(y - y0) ? "x" : "y";
      }
      if (sentido !== "x" || !rola()) return;
      const borda = naBorda(el!.scrollLeft, el!.scrollWidth, el!.clientWidth);
      const excesso = ref0 - x; // dedo para a esquerda = rolar para o fim
      if ((borda.fim && excesso > 0) || (borda.inicio && excesso < 0)) esticar(excesso);
      else {
        ref0 = x; // ainda rolando: a borda conta a partir daqui
        if (puxado !== 0) esticar(0);
      }
    }

    el.addEventListener("wheel", roda, { passive: true });
    el.addEventListener("touchstart", tocar, { passive: true });
    el.addEventListener("touchmove", mover, { passive: true });
    el.addEventListener("touchend", soltar);
    el.addEventListener("touchcancel", soltar);
    return () => {
      clearTimeout(pausa);
      mola.fixar(0);
      el.style.overscrollBehaviorX = anterior;
      el.removeEventListener("wheel", roda);
      el.removeEventListener("touchstart", tocar);
      el.removeEventListener("touchmove", mover);
      el.removeEventListener("touchend", soltar);
      el.removeEventListener("touchcancel", soltar);
    };
  }, [ref]);
}
