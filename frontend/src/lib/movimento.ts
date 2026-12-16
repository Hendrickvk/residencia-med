import { useEffect, useRef, useState } from "react";

// Movimento da interface (DESIGN_TRIAGEM.md §3). As animações em si são
// classes do Tailwind (`animate-entrar`, `animate-surgir`...); aqui fica só o
// que precisa de JavaScript.

export function prefereMenosMovimento(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Duração de `animate-sumir` / `animate-desvanecer-saida` (tailwind.config.js).
const SAIDA_MS = 160;

// Mantém uma camada (menu, diálogo) montada durante a animação de saída.
// `saindo` diz qual classe usar: entrada enquanto aberta, saída ao fechar.
export function usePresenca(aberto: boolean) {
  const [montado, setMontado] = useState(aberto);
  if (aberto && !montado) setMontado(true);

  useEffect(() => {
    if (aberto || !montado) return;
    const timer = setTimeout(() => setMontado(false), SAIDA_MS);
    return () => clearTimeout(timer);
  }, [aberto, montado]);

  return { montado: aberto || montado, saindo: !aberto && montado };
}

// Último valor exibido de cada contador, por sessão da aba: voltar ao Painel
// depois de uma sessão anima o número do valor antigo até o novo, e voltar
// sem mudança nenhuma não reanima nada.
const ultimoExibido = new Map<string, number>();

// Número que conta até `valor`. Sem `chave`, parte sempre do zero.
export function useContagem(valor: number, chave?: string, duracaoMs = 900): number {
  const inicio = chave !== undefined ? (ultimoExibido.get(chave) ?? 0) : 0;
  const [exibido, setExibido] = useState(() => (prefereMenosMovimento() ? valor : inicio));
  const exibidoRef = useRef(exibido);

  useEffect(() => {
    const de = exibidoRef.current;
    if (chave !== undefined) ultimoExibido.set(chave, valor);
    if (de === valor || prefereMenosMovimento()) {
      exibidoRef.current = valor;
      setExibido(valor);
      return;
    }
    const t0 = performance.now();
    let quadro = 0;
    function passo(agora: number) {
      const t = Math.min(1, (agora - t0) / duracaoMs);
      // Desacelera no fim (ease-out cúbico), como a curva `suave`.
      const atual = de + (valor - de) * (1 - (1 - t) ** 3);
      exibidoRef.current = atual;
      setExibido(atual);
      if (t < 1) quadro = requestAnimationFrame(passo);
    }
    quadro = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(quadro);
  }, [valor, chave, duracaoMs]);

  return exibido;
}

// Leva o topo da página à vista ao trocar de caso: sem isso, depois de ler uma
// discussão longa o próximo caso abria no meio. Salto, não rolagem suave: o
// conteúdo é trocado de qualquer jeito, e uma rolagem por baixo do caso que
// desliza era um segundo movimento num gesto feito centenas de vezes por dia.
export function rolarParaTopo() {
  if (window.scrollY === 0) return;
  window.scrollTo(0, 0);
}

// Atraso de escalonamento para listas que entram em sequência, com teto para
// uma lista longa não demorar a aparecer inteira.
export function atraso(indice: number, passoMs = 35, tetoMs = 420): React.CSSProperties {
  return { animationDelay: `${Math.min(indice * passoMs, tetoMs)}ms` };
}

// A sombra sob a barra de cima só aparece depois que a página rola, como na
// página inicial: parada no topo, a barra e a página são uma coisa só.
export function useRolou() {
  const [rolou, setRolou] = useState(false);
  useEffect(() => {
    const medir = () => setRolou(window.scrollY > 4);
    medir();
    window.addEventListener("scroll", medir, { passive: true });
    return () => window.removeEventListener("scroll", medir);
  }, []);
  return rolou;
}

// "revela" quando a tela chegou depois de um esqueleto, e nada quando os dados
// já estavam guardados: assim o conteúdo é descoberto no mesmo sentido do brilho
// do esqueleto (`.esqueleto` e `.revela`, no theme.css), em vez de trocar de
// uma vez. Vídeo de transições que o Hendrick mandou em 16/12: "skeleton handoff".
export function useRevelaAoCarregar(carregando: boolean): string {
  const [comecouCarregando] = useState(carregando);
  return comecouCarregando && !carregando ? "revela" : "";
}
