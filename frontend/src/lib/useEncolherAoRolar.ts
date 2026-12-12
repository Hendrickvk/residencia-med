import { useCallback, useEffect, useRef, useState } from "react";
import { aoRolar, estadoInicial, expandir, type EstadoRolagem } from "./encolherAoRolar";

// Lê a rolagem da janela e diz se a pílula do rodapé está encolhida
// (lib/encolherAoRolar.ts tem a regra). Com `ativo` falso (modo foco) ela fica
// sempre inteira. Uma leitura por quadro, no máximo, e um render só quando o
// estado muda. Tela nova (`chave`, o caminho) começa com a pílula inteira: o
// estado guarda a tela em que foi lido, e o de outra tela não vale.
export function useEncolherAoRolar(ativo: boolean, chave: string) {
  const [lido, setLido] = useState({ encolhida: false, chave });
  const estado = useRef<EstadoRolagem>(estadoInicial());

  useEffect(() => {
    estado.current = estadoInicial(window.scrollY);
    if (!ativo) return;
    let quadro = 0;
    function ler() {
      quadro = 0;
      const maxY = document.documentElement.scrollHeight - window.innerHeight;
      const novo = aoRolar(estado.current, window.scrollY, maxY);
      estado.current = novo;
      setLido((s) => (s.encolhida === novo.encolhida && s.chave === chave ? s : { encolhida: novo.encolhida, chave }));
    }
    function onScroll() {
      if (!quadro) quadro = requestAnimationFrame(ler);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (quadro) cancelAnimationFrame(quadro);
    };
  }, [ativo, chave]);

  const abrir = useCallback(() => {
    estado.current = expandir(estado.current);
    setLido((s) => (s.encolhida ? { ...s, encolhida: false } : s));
  }, []);

  return { encolhida: ativo && lido.chave === chave && lido.encolhida, abrir };
}
