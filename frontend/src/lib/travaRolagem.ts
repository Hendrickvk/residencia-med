import { useEffect, useSyncExternalStore } from "react";

// Enquanto um diálogo está aberto a página de trás não rola. Contada, porque
// um diálogo pode abrir outro (a imagem ampliada dentro de uma questão) e o
// primeiro a fechar não pode destravar o que continua aberto.
let travas = 0;
let anterior: { overflow: string; gutter: string } | null = null;

function travar() {
  if (travas++ > 0) return;
  const html = document.documentElement;
  anterior = { overflow: html.style.overflow, gutter: html.style.scrollbarGutter };
  // Sem a barra de rolagem a página alarga e tudo pula para o lado; onde havia
  // barra, o espaço dela fica reservado. Onde não havia (celular), nada muda.
  if (window.innerWidth - html.clientWidth > 0) html.style.scrollbarGutter = "stable";
  html.style.overflow = "hidden";
}

function destravar() {
  if (--travas > 0 || !anterior) return;
  const html = document.documentElement;
  html.style.overflow = anterior.overflow;
  html.style.scrollbarGutter = anterior.gutter;
  anterior = null;
}

export function useTravaRolagem(ativa: boolean) {
  useEffect(() => {
    if (!ativa) return;
    travar();
    return destravar;
  }, [ativa]);
}

// Abaixo do `sm` do Tailwind (640px) os diálogos viram folha.
const CELULAR = "(max-width: 639px)";

function assinar(aviso: () => void) {
  const mq = window.matchMedia(CELULAR);
  mq.addEventListener("change", aviso);
  return () => mq.removeEventListener("change", aviso);
}

export function useCelular(): boolean {
  return useSyncExternalStore(
    assinar,
    () => window.matchMedia(CELULAR).matches,
    () => false,
  );
}
