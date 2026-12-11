import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { criarMola, type Mola } from "../lib/mola";

// O seletor da página inicial ("Com esforço · Lembrei · Fácil"): trilho cinza e
// uma pílula branca que desliza em mola até a opção escolhida. A escolha vale
// no toque (pointerdown), não na soltura, e a pílula sai de onde está na tela,
// então trocar de ideia no meio do caminho não dá salto. Setas mudam a opção.

export interface OpcaoSegmentado<T> {
  valor: T;
  rotulo: ReactNode;
}

interface Props<T> {
  opcoes: OpcaoSegmentado<T>[];
  valor: T;
  onMudar: (valor: T) => void;
  rotulo: string;
  // Números (quantidade de casos) alinham pela largura dos algarismos.
  numerico?: boolean;
  className?: string;
}

export function Segmentado<T extends string | number | boolean>({
  opcoes,
  valor,
  onMudar,
  rotulo,
  numerico = false,
  className = "",
}: Props<T>) {
  const trilho = useRef<HTMLDivElement>(null);
  const pilula = useRef<HTMLSpanElement>(null);
  const molas = useRef<{ x: Mola; w: Mola } | null>(null);
  const primeira = useRef(true);
  const indice = Math.max(
    0,
    opcoes.findIndex((o) => o.valor === valor),
  );

  useLayoutEffect(() => {
    const el = pilula.current;
    if (!el) return;
    const x = criarMola(0, (v) => (el.style.transform = `translateX(${v}px)`));
    const w = criarMola(0, (v) => (el.style.width = `${v}px`));
    molas.current = { x, w };
    return () => {
      x.parar();
      w.parar();
      molas.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    function colocar(animar: boolean) {
      const botao = trilho.current?.children[indice + 1] as HTMLElement | undefined;
      const m = molas.current;
      if (!botao || !m) return;
      if (animar) {
        m.x.para(botao.offsetLeft);
        m.w.para(botao.offsetWidth);
      } else {
        m.x.fixar(botao.offsetLeft);
        m.w.fixar(botao.offsetWidth);
      }
    }
    colocar(!primeira.current);
    primeira.current = false;
    const reposicionar = () => colocar(false);
    const obs = new ResizeObserver(reposicionar);
    if (trilho.current) obs.observe(trilho.current);
    void document.fonts?.ready.then(reposicionar);
    return () => obs.disconnect();
  }, [indice]);

  function teclas(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const j =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? (i + 1) % opcoes.length
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? (i - 1 + opcoes.length) % opcoes.length
          : -1;
    if (j < 0) return;
    e.preventDefault();
    onMudar(opcoes[j].valor);
    (trilho.current?.children[j + 1] as HTMLElement | undefined)?.focus();
  }

  return (
    <div
      ref={trilho}
      role="radiogroup"
      aria-label={rotulo}
      className={`relative inline-flex max-w-full gap-0.5 self-start rounded-[12px] bg-line-soft p-1 ${className}`}
    >
      <span
        ref={pilula}
        aria-hidden="true"
        className="absolute inset-y-1 left-0 rounded-[9px] bg-surface shadow-[0_1px_3px_rgb(20_20_20/0.14),0_1px_1px_rgb(20_20_20/0.06)] dark:border dark:border-line dark:shadow-none"
      />
      {opcoes.map((o, i) => {
        const ativo = i === indice;
        return (
          <button
            key={String(o.valor)}
            type="button"
            role="radio"
            aria-checked={ativo}
            tabIndex={ativo ? 0 : -1}
            onPointerDown={(e) => {
              if (e.button === 0) onMudar(o.valor);
            }}
            onClick={() => onMudar(o.valor)}
            onKeyDown={(e) => teclas(e, i)}
            className={`relative flex h-10 min-w-[52px] flex-1 items-center justify-center whitespace-nowrap rounded-[9px] px-3.5 text-[15px] font-semibold transition-[color,transform] duration-toggle active:scale-[0.97] ${
              numerico ? "tabular-nums" : ""
            } ${ativo ? "text-ink" : "text-ink-2 hover:text-ink"}`}
          >
            {o.rotulo}
          </button>
        );
      })}
    </div>
  );
}
