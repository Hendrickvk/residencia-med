import { prefereMenosMovimento } from "./movimento";

// A mola da página inicial (pages/inicio/movimento.ts), separada para o resto
// do app. Modelo da Apple: amortecimento (1 = sem quicar) e resposta em
// segundos. Sempre parte do valor e da velocidade que estão na tela, então
// um toque no meio do caminho redireciona sem salto.

export interface OpcoesMola {
  response?: number;
  damping?: number;
  velocity?: number;
}

export interface Mola {
  readonly valor: number;
  para: (alvo: number, o?: OpcoesMola) => void;
  fixar: (x: number) => void;
  parar: () => void;
}

export function criarMola(inicial: number, aoMudar: (x: number) => void): Mola {
  let x = inicial,
    v = 0,
    alvo = inicial,
    k = 0,
    c = 0,
    raf = 0,
    ultimo = 0;

  function passo(agora: number) {
    const dt = Math.min((agora - ultimo) / 1000, 1 / 30);
    ultimo = agora;
    const n = Math.max(1, Math.ceil(dt / (1 / 240)));
    for (let i = 0; i < n; i++) {
      const h = dt / n;
      v += (-k * (x - alvo) - c * v) * h;
      x += v * h;
    }
    if (Math.abs(v) < 1 && Math.abs(x - alvo) < 0.25) {
      x = alvo;
      v = 0;
      raf = 0;
      aoMudar(x);
      return;
    }
    aoMudar(x);
    raf = requestAnimationFrame(passo);
  }

  const mola: Mola = {
    get valor() {
      return x;
    },
    para(novo, o = {}) {
      alvo = novo;
      if (o.velocity !== undefined) v = o.velocity;
      if (prefereMenosMovimento()) {
        mola.fixar(novo);
        return;
      }
      const resp = o.response ?? 0.3;
      const amort = o.damping ?? 1;
      k = ((2 * Math.PI) / resp) ** 2;
      c = (4 * Math.PI * amort) / resp;
      if (!raf) {
        ultimo = performance.now();
        raf = requestAnimationFrame(passo);
      }
    },
    fixar(novo) {
      mola.parar();
      x = alvo = novo;
      v = 0;
      aoMudar(novo);
    },
    parar() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
  };
  return mola;
}
