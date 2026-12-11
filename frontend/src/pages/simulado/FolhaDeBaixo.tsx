import { X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { bandaElastica } from "../../lib/bandaElastica";
import { PRESSAO } from "../../lib/estilos";
import { criarMola, type Mola } from "../../lib/mola";

const FOCAVEIS = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Puxada além disto (fração da altura), ou solta rápido para baixo, a folha fecha.
const LIMIAR_FRACAO = 0.3;
const LIMIAR_VELOCIDADE = 800; // px/s

interface Props {
  titulo: string;
  aberto: boolean;
  onFechar: () => void;
  children: ReactNode;
}

// Folha que sobe do pé da tela, no celular, para o mapa do simulado. Sobe e desce
// por mola (lib/mola.ts), segue o dedo na alça e fecha se for solta longe ou rápido
// para baixo, como as folhas do iOS. Como o Dialog: Esc fecha, o foco fica preso
// dentro e volta a quem abriu; e a página de trás não rola enquanto ela está aberta.
//
// Fica no Simulado de propósito: os diálogos do app ainda vão virar folha no
// celular, e aí esta deve passar a usar o componente comum.
export function FolhaDeBaixo({ titulo, aberto, onFechar, children }: Props) {
  const idTitulo = useId();
  const [montado, setMontado] = useState(aberto);
  if (aberto && !montado) setMontado(true);

  const painel = useRef<HTMLDivElement>(null);
  const fundo = useRef<HTMLDivElement>(null);
  const mola = useRef<Mola | null>(null);
  const rolagem = useRef<HTMLDivElement>(null);
  const abertoRef = useRef(aberto);
  // Velocidade com que o dedo soltou a folha, para a mola seguir dali.
  const velocidadeSoltura = useRef(0);
  const fechar = useRef(onFechar);
  useEffect(() => {
    fechar.current = onFechar;
  }, [onFechar]);

  useLayoutEffect(() => {
    abertoRef.current = aberto;
  }, [aberto]);

  // Antes da pintura: a folha nasce abaixo da tela e a mola a leva até 0. Fechada,
  // a mola desce até a altura dela e só então a folha desmonta.
  useLayoutEffect(() => {
    if (!montado) return;
    const el = painel.current;
    if (!el) return;
    const altura = () => el.offsetHeight || window.innerHeight;
    if (!mola.current) {
      mola.current = criarMola(altura(), (y) => {
        el.style.transform = `translateY(${y}px)`;
        if (fundo.current) fundo.current.style.opacity = String(Math.min(1, Math.max(0, 1 - y / altura())));
        if (!abertoRef.current && y >= altura() - 0.5) {
          mola.current?.parar();
          mola.current = null;
          setMontado(false);
        }
      });
      el.style.transform = `translateY(${altura()}px)`;
    }
    const velocity = velocidadeSoltura.current;
    velocidadeSoltura.current = 0;
    if (aberto) mola.current.para(0, { response: 0.42, damping: 0.88, velocity });
    else mola.current.para(altura(), { response: 0.32, damping: 1, velocity });
  }, [aberto, montado]);

  useEffect(() => () => mola.current?.parar(), []);

  useEffect(() => {
    if (!aberto) return;
    const anterior = document.activeElement as HTMLElement | null;
    const raiz = document.documentElement;
    const antes = { html: raiz.style.overflow, body: document.body.style.overflow };
    raiz.style.overflow = "hidden";
    document.body.style.overflow = "hidden";

    const focaveis = () =>
      [...(painel.current?.querySelectorAll<HTMLElement>(FOCAVEIS) ?? [])].filter((el) => el.offsetParent !== null);
    // preventScroll: a mola ainda está levando a folha para cima, e o navegador
    // rolaria a página de trás. A questão atual vai para o meio da lista à mão.
    const alvo = painel.current?.querySelector<HTMLElement>("[data-autofocus]");
    (alvo ?? focaveis()[0] ?? painel.current)?.focus({ preventScroll: true });
    const caixa = rolagem.current;
    if (alvo && caixa) caixa.scrollTop = alvo.offsetTop - caixa.clientHeight / 2 + alvo.offsetHeight / 2;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        fechar.current();
        return;
      }
      if (e.key !== "Tab" || !painel.current) return;
      const lista = focaveis();
      if (!lista.length) return;
      const primeiro = lista[0];
      const ultimo = lista[lista.length - 1];
      const foco = document.activeElement;
      const fora = !painel.current.contains(foco);
      if (e.shiftKey ? fora || foco === primeiro : fora || foco === ultimo) {
        e.preventDefault();
        (e.shiftKey ? ultimo : primeiro).focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      raiz.style.overflow = antes.html;
      document.body.style.overflow = antes.body;
      anterior?.focus?.({ preventScroll: true });
    };
  }, [aberto]);

  // Arrastar pela alça: a folha segue o dedo para baixo e resiste para cima.
  const arrasto = useRef<{ id: number; inicioY: number; base: number; y: number; t: number; v: number } | null>(null);

  function aoApertar(e: PointerEvent<HTMLDivElement>) {
    if (!aberto || !mola.current || (e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    mola.current.parar();
    const base = mola.current.valor;
    arrasto.current = { id: e.pointerId, inicioY: e.clientY, base, y: base, t: performance.now(), v: 0 };
  }

  function aoMover(e: PointerEvent<HTMLDivElement>) {
    const a = arrasto.current;
    if (!a || a.id !== e.pointerId || !mola.current || !painel.current) return;
    const bruto = a.base + e.clientY - a.inicioY;
    const y = bruto >= 0 ? bruto : bandaElastica(bruto, painel.current.offsetHeight);
    const agora = performance.now();
    const dt = (agora - a.t) / 1000;
    if (dt > 0) a.v = (y - a.y) / dt;
    a.y = y;
    a.t = agora;
    mola.current.fixar(y);
  }

  function aoSoltar(e: PointerEvent<HTMLDivElement>) {
    const a = arrasto.current;
    if (!a || a.id !== e.pointerId || !mola.current || !painel.current) return;
    arrasto.current = null;
    // Um dedo parado antes de soltar não carrega a velocidade de antes.
    const v = performance.now() - a.t > 80 ? 0 : a.v;
    if (a.y > painel.current.offsetHeight * LIMIAR_FRACAO || v > LIMIAR_VELOCIDADE) {
      velocidadeSoltura.current = v;
      fechar.current();
    } else {
      mola.current.para(0, { response: 0.42, damping: 0.88, velocity: v });
    }
  }

  if (!montado) return null;

  return (
    <div className={`fixed inset-0 z-50 ${aberto ? "" : "pointer-events-none"}`}>
      <div ref={fundo} className="absolute inset-0 bg-black/50" style={{ opacity: 0 }} onClick={onFechar} aria-hidden="true" />
      <div
        ref={painel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        tabIndex={-1}
        style={{ transform: "translateY(100%)" }}
        className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[85dvh] max-w-[680px] flex-col rounded-t-caso bg-surface shadow-flutua will-change-transform focus:outline-none dark:border dark:border-b-0 dark:border-line"
      >
        <div
          className="shrink-0 cursor-grab touch-none select-none px-5 pb-3 pt-2.5 active:cursor-grabbing"
          onPointerDown={aoApertar}
          onPointerMove={aoMover}
          onPointerUp={aoSoltar}
          onPointerCancel={aoSoltar}
        >
          <div className="mx-auto mb-2.5 h-1.5 w-10 rounded-pill bg-line" aria-hidden="true" />
          <div className="flex items-center justify-between gap-3">
            <h2 id={idTitulo} className="text-bloco">
              {titulo}
            </h2>
            <button
              type="button"
              onClick={onFechar}
              aria-label="Fechar"
              className={`-mr-2 flex h-11 w-11 items-center justify-center rounded-btn text-ink-2 transition duration-hover hover:text-ink ${PRESSAO}`}
            >
              <X size={20} strokeWidth={2} />
            </button>
          </div>
        </div>
        {/* `relative`: o offsetTop dos quadrados conta a partir daqui. */}
        <div ref={rolagem} className="relative min-h-0 overflow-y-auto overscroll-contain px-5 pb-[calc(1.25rem_+_env(safe-area-inset-bottom))]">
          {children}
        </div>
      </div>
    </div>
  );
}
