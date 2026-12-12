import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { decidirTroca, eixoDoGesto, posicaoArrastada, type Permitido, type Sentido } from "./arrastoLateral";
import { criarMola, type Mola } from "./mola";

// Arrastar o cartão do caso para o lado para trocar de caso ou de questão,
// como virar a página no iOS: 1:1 com o dedo, elástico para onde não dá para
// ir, e ao soltar o cartão sai da tela em mola, com a velocidade do dedo, ou
// volta para o lugar. Só toque e caneta: com mouse, arrastar é selecionar
// texto. A rolagem vertical continua do navegador (`touch-action: pan-y`),
// então o gesto só pega o que é claramente para o lado.
//
// Devolve uma ref de callback para o elemento que anda. Ele pode ser trocado
// (o caso tem `key`): a troca acontece com o cartão velho já fora da tela, e o
// novo nasce no lugar, com a entrada de sempre. A mola mexe só no `transform`,
// fora do React, e parado no lugar não fica transform nenhum (um
// `translateX(0)` viraria bloco de contenção para o que for `fixed` dentro).
// Com menos movimento pedido o cartão ainda segue o dedo, que é manipulação
// direta, mas não sai voando: criarMola já fixa no alvo.

// Perto da borda da tela o gesto é do sistema (voltar no Safari do iPhone).
const MARGEM_DO_SISTEMA = 20;

export function useArrastoLateral(
  pode: Permitido,
  aoIr: (sentido: Sentido) => void,
): (el: HTMLElement | null) => void {
  const opcoes = useRef({ pode, aoIr });
  useLayoutEffect(() => {
    opcoes.current = { pode, aoIr };
  });
  const desmontar = useRef<(() => void) | null>(null);
  useEffect(() => () => desmontar.current?.(), []);

  return useCallback((el: HTMLElement | null) => {
    desmontar.current?.();
    desmontar.current = el ? ligar(el, opcoes) : null;
  }, []);
}

function ligar(
  el: HTMLElement,
  opcoes: { current: { pode: Permitido; aoIr: (s: Sentido) => void } },
): () => void {
  el.style.touchAction = "pan-y pinch-zoom";
  let saindoPara: { sentido: Sentido; alvo: number } | null = null;
  const mola: Mola = criarMola(0, (x) => {
    el.style.transform = x === 0 ? "" : `translateX(${x}px)`;
    if (saindoPara && x === saindoPara.alvo) {
      const { sentido } = saindoPara;
      saindoPara = null;
      opcoes.current.aoIr(sentido);
      // Se ninguém trocou o cartão (a troca foi recusada), ele volta.
      requestAnimationFrame(() => {
        if (el.isConnected && !saindoPara) mola.para(0, { response: 0.3 });
      });
    }
  });

  let gesto: {
    id: number;
    x0: number;
    y0: number;
    base: number;
    arrastando: boolean;
    amostras: [number, number][];
  } | null = null;
  let engolirClique = false;

  const largura = () => el.getBoundingClientRect().width;

  function aoPressionar(e: PointerEvent) {
    engolirClique = false;
    if (gesto || saindoPara || e.pointerType === "mouse" || !e.isPrimary || e.button !== 0) return;
    const { pode } = opcoes.current;
    if (!pode.frente && !pode.tras) return;
    if ((e.target as Element).closest("input, textarea, select, [contenteditable]")) return;
    if (e.clientX < MARGEM_DO_SISTEMA || e.clientX > window.innerWidth - MARGEM_DO_SISTEMA) return;
    gesto = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      base: mola.valor,
      arrastando: false,
      amostras: [[e.clientX, e.timeStamp]],
    };
  }

  function aoMover(e: PointerEvent) {
    const g = gesto;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x0;
    if (!g.arrastando) {
      const eixo = eixoDoGesto(dx, e.clientY - g.y0);
      if (eixo === null) return;
      if (eixo === "y") {
        gesto = null;
        return;
      }
      g.arrastando = true;
      engolirClique = true;
      mola.parar(); // pega o cartão no meio do caminho, onde está na tela
      g.base = mola.valor;
      el.setPointerCapture(e.pointerId);
    }
    g.amostras.push([e.clientX, e.timeStamp]);
    while (g.amostras.length > 2 && e.timeStamp - g.amostras[0][1] > 100) g.amostras.shift();
    mola.fixar(posicaoArrastada(g.base + dx, largura(), opcoes.current.pode));
  }

  function aoSoltar(e: PointerEvent) {
    const g = gesto;
    if (!g || g.id !== e.pointerId) return;
    gesto = null;
    if (!g.arrastando) return;
    // O ponto da soltura entra na conta: dedo que parou e depois levantou
    // solta parado, por mais rápido que tenha vindo antes.
    g.amostras.push([e.clientX, e.timeStamp]);
    while (g.amostras.length > 2 && e.timeStamp - g.amostras[0][1] > 100) g.amostras.shift();
    const [p0, t0] = g.amostras[0];
    const [p1, t1] = g.amostras[g.amostras.length - 1];
    const v = e.type === "pointercancel" || t1 <= t0 ? 0 : ((p1 - p0) / (t1 - t0)) * 1000;
    const x = mola.valor;
    const sentido = e.type === "pointercancel" ? null : decidirTroca(x, v, largura(), opcoes.current.pode);
    if (sentido) {
      // Até sair inteiro da tela, contando de onde o cartão está.
      const r = el.getBoundingClientRect();
      const alvo = sentido === "frente" ? x - r.right - 24 : x + (window.innerWidth - r.left) + 24;
      saindoPara = { sentido, alvo };
      mola.para(alvo, { response: 0.28, velocity: v });
    } else {
      mola.para(0, { response: 0.3, damping: Math.abs(v) > 300 ? 0.8 : 1, velocity: v });
    }
  }

  // Quem arrastou não queria tocar: o clique que o navegador manda ao soltar
  // em cima de uma alternativa não pode marcá-la.
  function aoClicar(e: MouseEvent) {
    if (!engolirClique) return;
    engolirClique = false;
    e.preventDefault();
    e.stopPropagation();
  }

  el.addEventListener("pointerdown", aoPressionar);
  el.addEventListener("pointermove", aoMover);
  el.addEventListener("pointerup", aoSoltar);
  el.addEventListener("pointercancel", aoSoltar);
  el.addEventListener("click", aoClicar, true);
  return () => {
    mola.parar();
    el.removeEventListener("pointerdown", aoPressionar);
    el.removeEventListener("pointermove", aoMover);
    el.removeEventListener("pointerup", aoSoltar);
    el.removeEventListener("pointercancel", aoSoltar);
    el.removeEventListener("click", aoClicar, true);
  };
}
