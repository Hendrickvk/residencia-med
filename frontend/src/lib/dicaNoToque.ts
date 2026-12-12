import { useCallback, useEffect, useRef, useState } from "react";

// Dica de gráfico que abre no toque. No celular não há hover, e o Safari do
// iPhone não dá foco a um elemento só porque ele foi tocado, então a dica que
// dependia de hover ou foco nunca aparecia. Aqui um toque (ou clique) abre a
// dica daquele ponto, outro toque no mesmo ponto fecha, e tocar fora do gráfico
// ou apertar Esc também fecha. O hover (mouse) e o foco pelo teclado continuam
// como antes, no CSS.
export function useDicaNoToque<T extends Element>() {
  const ref = useRef<T>(null);
  const [ativo, setAtivo] = useState<number | null>(null);

  useEffect(() => {
    if (ativo === null) return;
    function fora(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setAtivo(null);
    }
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") setAtivo(null);
    }
    document.addEventListener("pointerdown", fora);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", fora);
      document.removeEventListener("keydown", esc);
    };
  }, [ativo]);

  const alternar = useCallback((i: number) => setAtivo((a) => (a === i ? null : i)), []);

  return { ref, ativo, alternar };
}
