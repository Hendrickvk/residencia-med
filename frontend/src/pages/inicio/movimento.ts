// O movimento da página inicial (versão D). É o script do protótipo, portado
// quase linha a linha: molas no modelo da Apple, arrasto 1:1, impulso projetado
// ao soltar. Fica fora do React de propósito: cada quadro mexe direto no
// `transform`, e um setState por quadro travaria o celular.
//
// `ligarMovimento` recebe a raiz da página e devolve a limpeza: tira todo
// ouvinte, para toda mola e o laço da cena, desconecta os observadores e
// devolve o `overflow` do <html>. O StrictMode monta duas vezes em
// desenvolvimento, e quem sai da home para o login não pode levar nada junto.

type Opcoes = { response?: number; damping?: number; velocity?: number; onRest?: (() => void) | null };

interface Mola {
  x: number;
  v: number;
  t: number;
  onUpdate: (x: number) => void;
  to: (t: number, o?: Opcoes) => void;
  stop: () => void;
  set: (x: number) => void;
  readonly animando: boolean;
}

export interface Ganchos {
  // A linha da prova vai abrir: o React troca o conteúdo da tela cheia.
  abrirProva: (banca: string) => void;
}

export function ligarMovimento(raiz: HTMLElement, ganchos: Ganchos): () => void {
  const limpezas: (() => void)[] = [];
  const molas: Mola[] = [];
  const timers = new Set<number>();
  let viva = true;

  function on<K extends keyof HTMLElementEventMap>(
    alvo: EventTarget,
    ev: K | string,
    fn: (e: never) => void,
    opts?: AddEventListenerOptions | boolean,
  ) {
    alvo.addEventListener(ev, fn as EventListener, opts);
    limpezas.push(() => alvo.removeEventListener(ev, fn as EventListener, opts));
  }
  function depois(fn: () => void, ms: number) {
    const id = window.setTimeout(() => {
      timers.delete(id);
      if (viva) fn();
    }, ms);
    timers.add(id);
  }
  function el<T extends HTMLElement = HTMLElement>(id: string): T {
    const achado = raiz.querySelector<T>(`#${id}`);
    if (!achado) throw new Error(`landing: #${id} não existe`);
    return achado;
  }

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Mola no modelo da Apple: amortecimento (1 = sem quicar) e resposta em
  // segundos. Sempre parte do valor e da velocidade atuais, então pode ser
  // interrompida e redirecionada no meio do caminho.
  function Spring(x0: number, onUpdate: (x: number) => void): Mola {
    let k = 0,
      c = 0,
      raf = 0,
      last = 0,
      onRest: (() => void) | null = null;
    const s: Mola = {
      x: x0,
      v: 0,
      t: x0,
      onUpdate,
      get animando() {
        return raf !== 0;
      },
      to(t, o = {}) {
        s.t = t;
        onRest = o.onRest ?? null;
        if (o.velocity !== undefined) s.v = o.velocity;
        if (reduce.matches) {
          s.stop();
          s.x = t;
          s.v = 0;
          s.onUpdate(t);
          onRest?.();
          return;
        }
        const resp = o.response ?? 0.35;
        const damp = o.damping ?? 1;
        k = Math.pow((2 * Math.PI) / resp, 2);
        c = (4 * Math.PI * damp) / resp;
        if (!raf) {
          last = performance.now();
          raf = requestAnimationFrame(step);
        }
      },
      stop() {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      },
      set(x) {
        s.stop();
        s.x = x;
        s.t = x;
        s.v = 0;
        s.onUpdate(x);
      },
    };
    function step(now: number) {
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      const n = Math.max(1, Math.ceil(dt / (1 / 240)));
      for (let i = 0; i < n; i++) {
        const h = dt / n;
        const a = -k * (s.x - s.t) - c * s.v;
        s.v += a * h;
        s.x += s.v * h;
      }
      if (Math.abs(s.v) < 1 && Math.abs(s.x - s.t) < 0.25) {
        s.x = s.t;
        s.v = 0;
        raf = 0;
        s.onUpdate(s.x);
        onRest?.();
        return;
      }
      s.onUpdate(s.x);
      raf = requestAnimationFrame(step);
    }
    molas.push(s);
    return s;
  }
  // Projeção de impulso, a mesma função da Apple.
  const project = (v: number, d = 0.998) => ((v / 1000) * d) / (1 - d);
  // Elástico nas bordas.
  const rubber = (over: number, dim: number) => {
    const c = 0.55;
    return (over * dim * c) / (dim + c * Math.abs(over));
  };
  // Velocidade a partir dos últimos 100 ms de movimento.
  function Tracker() {
    let h: [number, number][] = [];
    return {
      add(p: number) {
        const t = performance.now();
        h.push([p, t]);
        while (h.length && t - h[0][1] > 100) h.shift();
      },
      reset() {
        h = [];
      },
      v() {
        if (h.length < 2) return 0;
        const a = h[0],
          b = h[h.length - 1],
          dt = (b[1] - a[1]) / 1000;
        return dt > 0 ? (b[0] - a[0]) / dt : 0;
      },
    };
  }

  // ---------- Cabeçalho: sombra de rolagem só com conteúdo por baixo ----------
  const top = el("lp-top");
  const onScroll = () => top.classList.toggle("scrolled", window.scrollY > 4);
  on(window, "scroll", onScroll, { passive: true });
  onScroll();

  // Retorno no toque em elementos que não são botões nativos.
  on(raiz, "pointerdown", (e: PointerEvent) => {
    const alvo = (e.target as Element | null)?.closest(".press");
    if (alvo) alvo.classList.add("down");
  });
  const soltar = () => raiz.querySelectorAll(".press.down").forEach((x) => x.classList.remove("down"));
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => on(document, ev, soltar, true));

  // ---------- Questão + folha ----------
  const CORRECT = "D";
  const caseEl = el("caso-cartao"),
    msg = el("case-msg");
  const openBtn = el<HTMLButtonElement>("open"),
    resetBtn = el<HTMLButtonElement>("reset");
  const alts = Array.from(raiz.querySelectorAll<HTMLButtonElement>(".alt"));
  const whyOff = el("why-off");
  const saveDone = el("save-done");
  let answered = false,
    lastRight = false;
  function setOpenEnabled(ligado: boolean) {
    openBtn.classList.toggle("is-off", !ligado);
    if (ligado) {
      openBtn.removeAttribute("aria-disabled");
      openBtn.removeAttribute("aria-describedby");
      // Respondida, a dica não vale mais: fecha e sai do leitor de tela, que
      // ainda a leria mesmo fechada.
      whyOff.classList.remove("on");
      whyOff.setAttribute("aria-hidden", "true");
    } else {
      openBtn.setAttribute("aria-disabled", "true");
      openBtn.setAttribute("aria-describedby", "why-off");
    }
  }
  alts.forEach((b) =>
    on(b, "click", () => {
      if (answered) return;
      answered = true;
      caseEl.classList.add("answered");
      const k = b.dataset.k;
      lastRight = k === CORRECT;
      alts.forEach((x) => {
        const st = x.querySelector(".st")!;
        if (x.dataset.k === CORRECT) {
          x.classList.add("ok");
          st.textContent = "Correta";
        } else if (x.dataset.k === k) {
          x.classList.add("no");
          st.textContent = "Sua resposta";
        }
        x.setAttribute("aria-disabled", "true");
      });
      msg.textContent = lastRight ? "Você acertou." : "A correta era a D.";
      saveDone.textContent = lastRight ? "✓ Volta em 6 dias" : "✓ Volta em 10 min";
      setOpenEnabled(true);
      resetBtn.hidden = false;
      if (!lastRight) {
        // Erro: o item tocado treme, e no mesmo quadro o celular vibra.
        b.classList.remove("shake");
        void b.offsetWidth;
        b.classList.add("shake");
        if (navigator.vibrate && !reduce.matches) navigator.vibrate(35);
        depois(() => {
          b.classList.remove("shake");
          openSheet(openBtn);
        }, 520);
      } else openSheet(openBtn);
    }),
  );
  on(
    openBtn,
    "click",
    (e: MouseEvent) => {
      if (!answered) {
        e.stopImmediatePropagation();
        whyOff.removeAttribute("aria-hidden");
        whyOff.classList.add("on");
        return;
      }
      openSheet(openBtn);
    },
    true,
  );
  on(resetBtn, "click", () => {
    answered = false;
    caseEl.classList.remove("answered");
    alts.forEach((x) => {
      x.classList.remove("ok", "no", "shake");
      x.querySelector(".st")!.textContent = "";
      x.removeAttribute("aria-disabled");
    });
    ["copy", "save"].forEach((id) => el(id).classList.remove("st-s", "st-b"));
    msg.textContent = "Escolha uma alternativa.";
    setOpenEnabled(false);
    resetBtn.hidden = true;
    alts[0].focus();
  });

  const sheet = el("sheet"),
    scrim = el("scrim"),
    grab = el("grab");
  const H = () => sheet.getBoundingClientRect().height;
  let returnTo: HTMLElement | null = null,
    isOpen = false;
  const sy = Spring(1e4, (y) => {
    const h = H();
    sheet.style.transform = `translateY(${y}px)`;
    scrim.style.opacity = String(Math.max(0, Math.min(1, 1 - y / h)));
  });
  function show() {
    sheet.classList.add("on");
    scrim.classList.add("on");
    document.documentElement.style.overflow = "hidden";
    dock();
  }
  function hide() {
    sheet.classList.remove("on");
    scrim.classList.remove("on");
    document.documentElement.style.overflow = "";
    dock();
  }
  function openSheet(from: HTMLElement | null, v?: number) {
    returnTo = from ?? returnTo;
    isOpen = true;
    if (!sheet.classList.contains("on")) {
      show();
      if (sy.x > H()) sy.set(H());
    }
    sy.to(0, { response: 0.32, damping: v ? 0.8 : 1, velocity: v });
    depois(() => el("sheet-t").focus({ preventScroll: true }), 30);
  }
  function closeSheet(v?: number) {
    isOpen = false;
    sy.to(H(), {
      response: 0.3,
      damping: 1,
      velocity: v,
      onRest: () => {
        if (!isOpen) {
          hide();
          returnTo?.focus({ preventScroll: true });
        }
      },
    });
  }
  on(el("close"), "click", () => closeSheet());
  on(scrim, "click", () => closeSheet());
  on(document, "keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape" && isOpen) closeSheet();
  });

  // Arrasto 1:1 com o ponto em que o dedo pegou, elástico para cima, impulso
  // projetado ao soltar.
  {
    let dragging = false,
      grabOff = 0,
      moved = false,
      startY = 0;
    const tr = Tracker();
    on(grab, "pointerdown", (e: PointerEvent) => {
      if ((e.target as Element).closest(".x")) return;
      dragging = true;
      moved = false;
      startY = e.clientY;
      sy.stop(); // pega a folha no meio do caminho, no valor que está na tela
      grab.setPointerCapture(e.pointerId);
      grabOff = e.clientY - sy.x;
      tr.reset();
      tr.add(e.clientY);
    });
    on(grab, "pointermove", (e: PointerEvent) => {
      if (!dragging) return;
      if (!moved && Math.abs(e.clientY - startY) < 4) return;
      moved = true;
      let y = e.clientY - grabOff;
      const h = H();
      if (y < 0) y = rubber(y, h);
      sy.x = y;
      sy.t = y;
      sy.onUpdate(y);
      tr.add(e.clientY);
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      if (!moved) {
        // Toque sem arrasto: a folha estava parada no meio? volta para o lugar.
        if (isOpen && sy.x !== 0) sy.to(0, { response: 0.3 });
        return;
      }
      const v = tr.v(),
        h = H(),
        land = sy.x + project(v, 0.99);
      if (land > h * 0.5) closeSheet(v);
      else {
        isOpen = true;
        sy.to(0, { response: 0.3, damping: Math.abs(v) > 300 ? 0.8 : 1, velocity: v });
      }
    };
    on(grab, "pointerup", end);
    on(grab, "pointercancel", end);
  }
  on(window, "resize", () => {
    if (!isOpen && sheet.classList.contains("on")) sy.set(H());
  });

  // ---------- Painel que desliza ----------
  {
    const rail = el("rail"),
      track = el("track");
    const prev = el<HTMLButtonElement>("prev"),
      next = el<HTMLButtonElement>("next");
    const tiles = Array.from(track.children) as HTMLElement[];
    const bounds = () => {
      const max = track.scrollWidth - rail.clientWidth;
      return { min: -Math.max(0, max), max: 0 };
    };
    const snaps = () => {
      const b = bounds();
      const s = tiles.map((t) => Math.max(b.min, -t.offsetLeft));
      s.push(b.min);
      return s.filter((x, i, a) => a.indexOf(x) === i);
    };
    const nearest = (x: number) => {
      const s = snaps();
      let best = s[0];
      s.forEach((p) => {
        if (Math.abs(p - x) < Math.abs(best - x)) best = p;
      });
      return best;
    };
    const sx = Spring(0, (x) => {
      track.style.transform = `translate3d(${x}px,0,0)`;
      arrows();
    });
    function arrows() {
      const b = bounds();
      prev.disabled = sx.t >= b.max - 1;
      next.disabled = sx.t <= b.min + 1;
    }
    function go(dir: number) {
      const s = snaps().sort((a, b) => b - a),
        cur = sx.t;
      if (dir > 0) {
        for (const p of s)
          if (p < cur - 1) {
            sx.to(p, { response: 0.4 });
            return;
          }
      } else {
        for (let i = s.length - 1; i >= 0; i--)
          if (s[i] > cur + 1) {
            sx.to(s[i], { response: 0.4 });
            return;
          }
      }
    }
    on(prev, "click", () => go(-1));
    on(next, "click", () => go(1));
    on(rail, "keydown", (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        go(1);
        e.preventDefault();
      }
      if (e.key === "ArrowLeft") {
        go(-1);
        e.preventDefault();
      }
    });

    let id: number | null = null,
      x0 = 0,
      y0 = 0,
      base = 0,
      axis: "x" | "y" | null = null;
    const tr = Tracker();
    on(rail, "pointerdown", (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      id = e.pointerId;
      x0 = e.clientX;
      y0 = e.clientY;
      axis = null;
      sx.stop();
      base = sx.x;
      tr.reset();
      tr.add(e.clientX);
    });
    on(rail, "pointermove", (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      let dx = e.clientX - x0;
      const dy = e.clientY - y0;
      if (!axis) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return; // histerese antes de decidir a direção
        axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        if (axis === "y") {
          id = null;
          return;
        }
        rail.setPointerCapture(e.pointerId);
        rail.classList.add("dragging");
        x0 = e.clientX;
        base = sx.x;
        dx = 0;
      }
      const b = bounds();
      let x = base + dx;
      if (x > b.max) x = b.max + rubber(x - b.max, rail.clientWidth);
      if (x < b.min) x = b.min + rubber(x - b.min, rail.clientWidth);
      sx.x = x;
      sx.t = x;
      sx.onUpdate(x);
      tr.add(e.clientX);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = null;
      rail.classList.remove("dragging");
      if (axis !== "x") return;
      const v = tr.v(),
        target = nearest(sx.x + project(v));
      sx.to(target, { response: 0.4, damping: Math.abs(v) > 300 ? 0.85 : 1, velocity: v });
    };
    on(rail, "pointerup", end);
    on(rail, "pointercancel", end);
    on(window, "resize", () => sx.set(nearest(sx.x)));
    arrows();
  }

  // ---------- Controle segmentado da revisão ----------
  {
    const seg = el("seg"),
      pill = el("pill"),
      days = el("days");
    const btns = Array.from(seg.querySelectorAll<HTMLButtonElement>("button"));
    const px = Spring(0, (x) => {
      pill.style.transform = `translateX(${x}px)`;
    });
    const atual = () => btns.find((b) => b.getAttribute("aria-checked") === "true") ?? btns[0];
    function place(b: HTMLButtonElement, animate: boolean) {
      pill.style.width = `${b.offsetWidth}px`;
      if (animate) px.to(b.offsetLeft, { response: 0.3 });
      else px.set(b.offsetLeft);
    }
    function pick(b: HTMLButtonElement, animate: boolean) {
      btns.forEach((x) => {
        x.setAttribute("aria-checked", x === b ? "true" : "false");
        x.tabIndex = x === b ? 0 : -1;
      });
      days.textContent = b.dataset.d ?? "";
      place(b, animate);
    }
    btns.forEach((b, i) => {
      on(b, "pointerdown", () => pick(b, true)); // responde no toque, não na soltura
      on(b, "click", () => pick(b, true));
      on(b, "keydown", (e: KeyboardEvent) => {
        const j = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : -1;
        if (j >= 0 && j < btns.length) {
          pick(btns[j], true);
          btns[j].focus();
          e.preventDefault();
        }
      });
    });
    pick(atual(), false);
    on(window, "resize", () => place(atual(), false));
    document.fonts?.ready.then(() => viva && place(atual(), false));
  }

  // ---------- Copiar e Revisar depois: o botão muda de estado e volta ----------
  {
    const copy = el("copy"),
      save = el("save");
    on(copy, "click", () => {
      if (copy.classList.contains("st-b")) return;
      try {
        navigator.clipboard?.writeText(`${location.origin}/#caso`);
      } catch {
        // Sem área de transferência (http, navegador antigo): só o retorno visual.
      }
      copy.classList.add("st-b");
      copy.setAttribute("aria-label", "Link copiado");
      depois(() => {
        copy.classList.remove("st-b");
        copy.removeAttribute("aria-label");
      }, 1600);
    });
    on(save, "click", () => {
      if (save.classList.contains("st-s") || save.classList.contains("st-b")) return;
      save.classList.add("st-s");
      save.setAttribute("aria-label", "Salvando");
      depois(() => {
        save.classList.remove("st-s");
        save.classList.add("st-b");
        save.setAttribute("aria-label", (saveDone.textContent ?? "").replace("✓ ", ""));
      }, 700);
    });
  }

  // ---------- Segure para entregar ----------
  {
    const btn = el<HTMLButtonElement>("hold"),
      fill = el("hold-fill"),
      lab = el("hold-l"),
      note = el("hold-msg");
    const NOTE = note.textContent ?? "";
    const DUR = 1100;
    let raf = 0,
      holding = false,
      done = false,
      last = 0;
    const hs = Spring(0, (v) => {
      fill.style.transform = `scaleX(${v / 1000})`;
    });
    function tick(now: number) {
      if (!holding) return;
      const v = Math.min(1000, hs.x + ((now - last) / DUR) * 1000);
      last = now;
      hs.x = v;
      hs.t = v;
      hs.v = 0;
      hs.onUpdate(v);
      if (v >= 1000) {
        finish();
        return;
      }
      raf = requestAnimationFrame(tick);
    }
    limpezas.push(() => cancelAnimationFrame(raf));
    function start() {
      if (done || holding) return;
      holding = true;
      hs.stop();
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
    function release() {
      if (!holding) return;
      holding = false;
      cancelAnimationFrame(raf);
      if (!done) hs.to(0, { response: 0.3 }); // volta a partir de onde parou
    }
    function finish() {
      holding = false;
      done = true;
      btn.classList.add("done");
      lab.textContent = "✓ Prova entregue";
      if (navigator.vibrate && !reduce.matches) navigator.vibrate(20);
      note.textContent = "Aqui entram sua nota e os temas para revisar.";
      depois(() => {
        done = false;
        btn.classList.remove("done");
        lab.textContent = "Segure para entregar";
        note.textContent = NOTE;
        hs.set(0);
      }, 3200);
    }
    on(btn, "pointerdown", (e: PointerEvent) => {
      btn.setPointerCapture(e.pointerId);
      start();
    });
    on(btn, "pointerup", release);
    on(btn, "pointercancel", release);
    on(btn, "contextmenu", (e: Event) => e.preventDefault());
    on(btn, "keydown", (e: KeyboardEvent) => {
      if ((e.key === " " || e.key === "Enter") && !e.repeat) {
        e.preventDefault();
        start();
      }
    });
    on(btn, "keyup", (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        release();
      }
    });
  }

  // ---------- A linha da prova cresce até virar a tela, e volta para ela ----------
  let growOpen = false;
  {
    const g = el("grow"),
      gin = el("grow-in");
    let from: HTMLElement | null = null,
      r: DOMRect | null = null;
    function inset(p: number) {
      if (!r) return;
      const W = window.innerWidth,
        Hh = window.innerHeight,
        k = 1 - p / 1000;
      const t = r.top * k,
        l = r.left * k,
        rt = (W - r.right) * k,
        b = (Hh - r.bottom) * k,
        rad = 10 * k;
      g.style.clipPath = `inset(${t}px ${rt}px ${b}px ${l}px round ${rad}px)`;
      gin.style.opacity = String(Math.max(0, (p / 1000 - 0.45) / 0.55));
    }
    const gp = Spring(0, inset);
    function open(row: HTMLElement) {
      from = row;
      r = row.getBoundingClientRect();
      growOpen = true;
      dock();
      ganchos.abrirProva(row.dataset.banca ?? "");
      g.hidden = false;
      g.scrollTop = 0;
      gp.set(0);
      document.documentElement.style.overflow = "hidden";
      gp.to(1000, { response: 0.42 });
      depois(() => el("grow-t").focus({ preventScroll: true }), 40);
    }
    function close() {
      if (!growOpen) return;
      growOpen = false;
      g.scrollTop = 0;
      gp.to(0, {
        response: 0.36,
        onRest: () => {
          if (!growOpen) {
            g.hidden = true;
            document.documentElement.style.overflow = "";
            dock();
            from?.focus({ preventScroll: true });
          }
        },
      });
    }
    raiz.querySelectorAll<HTMLElement>("button.prow").forEach((b) => on(b, "click", () => open(b)));
    on(el("grow-back"), "click", close);
    on(document, "keydown", (e: KeyboardEvent) => {
      if (e.key === "Escape" && growOpen) close();
    });
    on(window, "resize", () => {
      if (from && !g.hidden) {
        r = from.getBoundingClientRect();
        inset(gp.x);
      }
    });
  }

  // ---------- Barra de vidro no celular ----------
  const dockState = { hero: true, end: false };
  function dock() {
    const d = el("dock");
    const ligado = !dockState.hero && !dockState.end && !isOpen && !growOpen;
    d.classList.toggle("on", ligado);
    d.setAttribute("aria-hidden", ligado ? "false" : "true");
    d.querySelector("a")!.tabIndex = ligado ? 0 : -1;
  }
  if ("IntersectionObserver" in window) {
    const io1 = new IntersectionObserver((es) => {
      es.forEach((e) => {
        dockState.hero = e.isIntersecting;
      });
      dock();
    });
    io1.observe(el("hero-acts"));
    const ends = new Set<Element>();
    const io2 = new IntersectionObserver((es) => {
      es.forEach((e) => {
        if (e.isIntersecting) ends.add(e.target);
        else ends.delete(e.target);
      });
      dockState.end = ends.size > 0;
      dock();
    });
    io2.observe(raiz.querySelector(".cta")!);
    io2.observe(raiz.querySelector("footer")!);
    limpezas.push(() => {
      io1.disconnect();
      io2.disconnect();
    });
  }

  // ---------- Cena do produto no topo ----------
  {
    const box = el("scene-box"),
      win = el("win"),
      body = win.querySelector<HTMLElement>(".w-body")!;
    const C = el("w-c"),
      D = el("w-d"),
      card = el("w-card");
    const badge = el("w-badge"),
      fillEl = el("w-fill"),
      nextEl = el("w-next");
    const cur = raiz.querySelector<SVGElement>("#cursor")!;
    const pauseBtn = el<HTMLButtonElement>("scene-pause");
    const fit = () => {
      const s = Math.max(0.5, Math.min(1, (box.clientWidth * 1.2) / 760));
      box.style.setProperty("--s", String(s));
      win.style.setProperty("--s", String(s));
    };
    fit();
    on(window, "resize", fit);

    let k = 1,
      px = 600,
      py = 380;
    const drawCursor = () => {
      cur.style.transform = `translate(${px}px,${py}px) scale(${k})`;
    };
    const cx = Spring(600, (x) => {
      px = x;
      drawCursor();
    }); // X e Y em molas separadas
    const cy = Spring(380, (y) => {
      py = y;
      drawCursor();
    });
    drawCursor();
    const cs = Spring(270, (x) => {
      card.style.transform = `translateX(${x}px)`;
    });
    const fs = Spring(58, (v) => {
      fillEl.style.width = `${v}%`;
    });

    const spot = (alvo: HTMLElement, fx: number, fy: number) => {
      let x = 0,
        y = 0,
        n: HTMLElement | null = alvo;
      while (n && n !== win) {
        x += n.offsetLeft;
        y += n.offsetTop;
        n = n.offsetParent as HTMLElement | null;
      }
      return { x: x + alvo.offsetWidth * fx, y: y + alvo.offsetHeight * fy };
    };
    let paused = false,
      visible = true;
    // Espera que conta só o tempo com a cena na tela e sem pausa. Rejeita
    // quando a página sai, para o laço parar ali.
    const wait = (ms: number) =>
      new Promise<void>((res, rej) => {
        let left = ms,
          last = performance.now();
        const f = (now: number) => {
          if (!viva) return rej(new Error("saiu"));
          const dt = now - last;
          last = now;
          if (!paused && visible) left -= dt;
          if (left <= 0) res();
          else requestAnimationFrame(f);
        };
        requestAnimationFrame(f);
      });
    const moveTo = (alvo: HTMLElement, fx: number, fy: number) => {
      const p = spot(alvo, fx, fy);
      cx.to(p.x, { response: 0.55 });
      cy.to(p.y, { response: 0.6 });
      return wait(800);
    };
    const press = async (alvo: HTMLElement) => {
      alvo.classList.add("press-v");
      k = 0.86;
      drawCursor();
      await wait(150);
      alvo.classList.remove("press-v");
      k = 1;
      drawCursor();
    };
    const reset = () => {
      C.classList.remove("no", "shake");
      D.classList.remove("ok");
      badge.classList.remove("flip");
      cs.set(270);
      fs.set(58);
    };
    const poster = () => {
      C.classList.add("no");
      D.classList.add("ok");
      badge.classList.add("flip");
      cs.set(0);
      fs.set(41);
      cur.style.display = "none";
    };

    async function loop() {
      for (;;) {
        reset();
        await wait(800);
        await moveTo(C, 0.55, 0.6);
        await press(C);
        C.classList.add("no", "shake"); // o clique causa o erro
        await wait(450);
        C.classList.remove("shake");
        D.classList.add("ok"); // o erro revela a correta
        await wait(600);
        cs.to(0, { response: 0.45 }); // a correta abre o comentário
        await wait(650);
        badge.classList.add("flip"); // o erro reclassifica a área; o resultado fica na tela
        fs.to(41, { response: 0.6 });
        await wait(3200);
        await moveTo(nextEl, 0.5, 0.55);
        await press(nextEl); // o clique em próxima troca a tela
        cs.to(270, { response: 0.35 });
        body.style.transition = "opacity .25s ease";
        body.style.opacity = "0";
        await wait(320);
        reset();
        body.style.opacity = "1";
        await wait(300);
      }
    }
    if (reduce.matches) poster();
    else {
      on(pauseBtn, "click", () => {
        paused = !paused;
        pauseBtn.textContent = paused ? "Retomar animação" : "Pausar animação";
        pauseBtn.setAttribute("aria-pressed", paused ? "true" : "false");
      });
      if ("IntersectionObserver" in window) {
        const io = new IntersectionObserver((es) => {
          visible = es[0].isIntersecting;
        });
        io.observe(box);
        limpezas.push(() => io.disconnect());
      }
      const comecar = () => {
        if (viva) loop().catch(() => {});
      };
      if (document.fonts?.ready) document.fonts.ready.then(comecar);
      else comecar();
    }
  }

  return () => {
    viva = false;
    limpezas.forEach((f) => f());
    molas.forEach((m) => m.stop());
    timers.forEach((id) => clearTimeout(id));
    document.documentElement.style.overflow = "";
  };
}
