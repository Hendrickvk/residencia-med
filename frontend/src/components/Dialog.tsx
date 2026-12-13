import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { deveFechar, posicaoArrastada } from "../lib/folha";
import { criarMola, type Mola } from "../lib/mola";
import { usePresenca } from "../lib/movimento";
import { useCelular, useTravaRolagem } from "../lib/travaRolagem";

// Ordem de tabulação de dentro da caixa. `[tabindex="-1"]` fica fora: é
// focável por código, não pelo Tab.
const FOCAVEIS = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface Props {
  titulo: string;
  aberto: boolean;
  onFechar: () => void;
  children: React.ReactNode;
  // A troca de patente põe o crachá ao lado do texto, o que não cabe na caixa padrão.
  larga?: boolean;
}

// Esc ou clique fora fecha qualquer camada sobreposta, e enquanto está aberta
// o foco fica preso dentro dela: sem isso o Tab passeava pela página atrás, que
// para quem navega por teclado ou leitor de tela é o diálogo não existir.
//
// No celular (abaixo de 640px) a caixa vira folha que sobe de baixo, ao
// alcance do polegar, como no iOS: arrastar pela alça desce e fecha, e a mola
// parte do ponto e da velocidade em que o dedo soltou. Em qualquer tamanho a
// página de trás para de rolar enquanto o diálogo está aberto.
export function Dialog({ titulo, aberto, onFechar, children, larga = false }: Props) {
  const idTitulo = useId();
  const celular = useCelular();
  const presenca = usePresenca(aberto);
  // A folha leva mais que os 160ms da saída da caixa para descer, e quanto
  // depende de onde o dedo soltou: fica montada até a mola parar embaixo.
  const [descendo, setDescendo] = useState(false);
  const montado = presenca.montado || descendo;
  const saindo = !aberto && montado;
  useTravaRolagem(montado);
  // Durante a saída mostra o último conteúdo aberto: quem abre o diálogo
  // costuma limpar o estado que o preenche (ex.: a prova escolhida) ao fechar,
  // e o texto trocaria enquanto a caixa some.
  const [ultimoAberto, setUltimoAberto] = useState({ titulo, children });
  if (aberto && (ultimoAberto.titulo !== titulo || ultimoAberto.children !== children)) {
    setUltimoAberto({ titulo, children });
  }
  const conteudo = aberto ? { titulo, children } : ultimoAberto;

  const caixa = useRef<HTMLDivElement>(null);
  // `onFechar` normalmente é uma função nova em cada render do pai. Guardada em
  // ref, o efeito depende só de `aberto` — senão ele se remontaria a cada
  // render e devolveria o foco ao primeiro campo no meio da digitação.
  const fechar = useRef(onFechar);
  useEffect(() => {
    fechar.current = onFechar;
  }, [onFechar]);

  useEffect(() => {
    if (!aberto) return;
    const anterior = document.activeElement as HTMLElement | null;
    const focaveis = () =>
      [...(caixa.current?.querySelectorAll<HTMLElement>(FOCAVEIS) ?? [])].filter(
        (el) => el.offsetParent !== null,
      );
    // `data-autofocus` escolhe onde o foco cai; sem ele, no primeiro focável. Onde
    // o primeiro botão dispara algo que não se desfaz (começar uma prova com tempo
    // correndo), o foco vai para a saída e um Enter distraído não custa nada.
    (caixa.current?.querySelector<HTMLElement>("[data-autofocus]") ?? focaveis()[0] ?? caixa.current)?.focus();

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        fechar.current();
        return;
      }
      if (e.key !== "Tab" || !caixa.current) return;
      const lista = focaveis();
      if (!lista.length) return;
      const primeiro = lista[0];
      const ultimo = lista[lista.length - 1];
      const foco = document.activeElement;
      const fora = !caixa.current.contains(foco);
      if (e.shiftKey ? fora || foco === primeiro : fora || foco === ultimo) {
        e.preventDefault();
        (e.shiftKey ? ultimo : primeiro).focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      // Devolve o foco a quem abriu: o botão continua sendo o lugar de onde a
      // pessoa saiu.
      anterior?.focus?.();
    };
  }, [aberto]);

  // ---------- Folha (celular) ----------
  // A mola mexe direto no `transform` da caixa e na opacidade do fundo, fora
  // do React: um setState por quadro travaria o celular no meio do arrasto.
  const fundo = useRef<HTMLDivElement>(null);
  const mola = useRef<Mola | null>(null);
  const abertoRef = useRef(aberto);
  useLayoutEffect(() => {
    abertoRef.current = aberto;
  }, [aberto]);
  // Para onde a mola foi mandada ao fechar e com que velocidade o dedo soltou.
  const alvoFechada = useRef(0);
  const soltura = useRef(0);

  const altura = () => caixa.current?.offsetHeight ?? 0;
  function aplicar(y: number) {
    const el = caixa.current;
    if (!el) return;
    // Parada no lugar, sem transform nenhum: um `translateY(0)` residual
    // viraria bloco de contenção para algo `fixed` lá dentro.
    el.style.transform = y === 0 ? "" : `translateY(${y}px)`;
    const h = altura();
    if (fundo.current) fundo.current.style.opacity = String(h ? Math.max(0, Math.min(1, 1 - y / h)) : 1);
  }

  useLayoutEffect(() => {
    if (!celular || !montado) {
      // Virou a tela (ou fechou de vez): a caixa do computador não leva a
      // posição da folha junto.
      mola.current?.parar();
      mola.current = null;
      if (caixa.current) caixa.current.style.transform = "";
      if (fundo.current) fundo.current.style.opacity = "";
      if (descendo) setDescendo(false);
      return;
    }
    if (!mola.current) {
      mola.current = criarMola(altura(), (y) => {
        aplicar(y);
        if (!abertoRef.current && y === alvoFechada.current) setDescendo(false);
      });
      // Nasce fora da tela, antes da primeira pintura, e sobe dali.
      mola.current.fixar(altura());
    }
    if (aberto) {
      mola.current.para(0, { response: 0.32 });
    } else {
      setDescendo(true);
      alvoFechada.current = altura();
      mola.current.para(alvoFechada.current, { response: 0.3, velocity: soltura.current });
      soltura.current = 0;
    }
    // `descendo` fica de fora: é a própria mola que o desliga ao parar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [celular, montado, aberto]);

  useEffect(() => () => mola.current?.parar(), []);

  // Arrasto pela alça: 1:1 com o ponto em que o dedo pegou, elástico para
  // cima, e ao soltar a parada projetada decide se fecha ou volta.
  const arrasto = useRef<{ id: number; deslocado: number; inicio: number; moveu: boolean; amostras: [number, number][] } | null>(
    null,
  );
  function aoPressionar(e: React.PointerEvent) {
    if (!celular || !aberto || !mola.current || e.button !== 0) return;
    if ((e.target as Element).closest("button, a, input, textarea, select")) return;
    mola.current.parar(); // pega a folha no meio do caminho, onde está na tela
    e.currentTarget.setPointerCapture(e.pointerId);
    arrasto.current = {
      id: e.pointerId,
      deslocado: e.clientY - mola.current.valor,
      inicio: e.clientY,
      moveu: false,
      amostras: [[e.clientY, e.timeStamp]],
    };
  }
  function aoMover(e: React.PointerEvent) {
    const a = arrasto.current;
    if (!a || a.id !== e.pointerId || !mola.current) return;
    if (!a.moveu && Math.abs(e.clientY - a.inicio) < 4) return;
    a.moveu = true;
    a.amostras.push([e.clientY, e.timeStamp]);
    while (a.amostras.length > 2 && e.timeStamp - a.amostras[0][1] > 100) a.amostras.shift();
    mola.current.fixar(posicaoArrastada(e.clientY - a.deslocado, altura()));
  }
  function aoSoltar(e: React.PointerEvent) {
    const a = arrasto.current;
    if (!a || a.id !== e.pointerId || !mola.current) return;
    arrasto.current = null;
    // O ponto da soltura entra na conta: dedo que parou e depois levantou
    // solta parado, por mais rápido que tenha vindo antes.
    a.amostras.push([e.clientY, e.timeStamp]);
    while (a.amostras.length > 2 && e.timeStamp - a.amostras[0][1] > 100) a.amostras.shift();
    const [p0, t0] = a.amostras[0];
    const [p1, t1] = a.amostras[a.amostras.length - 1];
    const v = e.type === "pointercancel" || t1 <= t0 ? 0 : ((p1 - p0) / (t1 - t0)) * 1000;
    const y = mola.current.valor;
    if (a.moveu && deveFechar(y, v, altura())) {
      soltura.current = v;
      fechar.current();
    } else {
      mola.current.para(0, { response: 0.3, damping: Math.abs(v) > 300 ? 0.8 : 1, velocity: v });
    }
  }

  if (!montado) return null;

  return (
    <div
      className={`fixed inset-0 z-50 flex overscroll-contain ${
        celular ? "items-end" : "items-center justify-center p-4"
      } ${saindo ? "pointer-events-none" : ""}`}
    >
      <div
        ref={fundo}
        className={`absolute inset-0 touch-none bg-black/50 ${
          celular ? "" : saindo ? "animate-desvanecer-saida" : "animate-desvanecer"
        }`}
        onClick={onFechar}
        aria-hidden="true"
      />
      <div
        ref={caixa}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        tabIndex={-1}
        className={`elevada relative flex w-full flex-col overflow-hidden bg-surface shadow-flutua focus:outline-none ${
          celular
            ? "max-h-[92dvh] rounded-t-caso will-change-transform dark:border-t dark:border-line"
            : `max-h-[calc(100dvh-2rem)] rounded-caso dark:border dark:border-line ${larga ? "max-w-[760px]" : "max-w-md"} ${
                saindo ? "animate-sumir" : "animate-surgir"
              }`
        }`}
      >
        <div
          className={celular ? "shrink-0 touch-none select-none px-6 pb-3" : "shrink-0 px-6 pb-3 pt-6"}
          onPointerDown={aoPressionar}
          onPointerMove={aoMover}
          onPointerUp={aoSoltar}
          onPointerCancel={aoSoltar}
        >
          {celular && (
            // A alça: mostra que dá para puxar. Fica com 20px de altura de
            // toque, e o título embaixo dela também pega o arrasto.
            <div aria-hidden="true" className="flex h-5 items-center justify-center">
              <span className="h-1.5 w-10 rounded-pill bg-line" />
            </div>
          )}
          <h2 id={idTitulo} className={`text-subtitulo ${celular ? "pt-1" : ""}`}>
            {conteudo.titulo}
          </h2>
        </div>
        <div
          className={`min-h-0 overflow-y-auto overscroll-contain px-6 ${
            celular ? "pb-[calc(1.5rem+env(safe-area-inset-bottom))]" : "pb-6"
          }`}
        >
          {conteudo.children}
        </div>
      </div>
    </div>
  );
}
