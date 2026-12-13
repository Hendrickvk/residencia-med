import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBusca } from "../../lib/busca";
import { PRESSAO } from "../../lib/estilos";
import { usePresenca } from "../../lib/movimento";
import { useDebounced } from "../../lib/useDebounced";

// Termo digitado, a consulta e o "ainda buscando". O campo da mesa e o do
// celular usam o mesmo, cada um com o seu termo.
function useTermoBusca() {
  const [termo, setTermo] = useState("");
  const termoDebounced = useDebounced(termo, 250);
  const consulta = useBusca(termoDebounced);
  // Enquanto ela digita, a consulta ainda é a do termo anterior: sem isto, o painel dizia
  // "Nenhum resultado" antes de buscar.
  const aguardando = termo.trim() !== termoDebounced.trim() || (consulta.isFetching && !consulta.data);
  return { termo, setTermo, aguardando, consulta };
}

type Busca = ReturnType<typeof useTermoBusca>;

// O que aparece abaixo do campo: buscando, sem conexão, erro, nada achado ou
// a lista. O mesmo texto na mesa e no celular.
function Resultados({ busca }: { busca: Busca }) {
  const { termo, aguardando, consulta } = busca;
  const { data, isError, isPaused, refetch } = consulta;
  const questoes = data ?? [];

  if (aguardando) return <div role="status" className="p-4 text-apoio text-muted">Buscando…</div>;
  if (!data && isPaused)
    return <div role="status" className="p-4 text-apoio text-muted">Sem conexão. A busca continua quando ela voltar.</div>;
  if (!data && isError)
    return (
      <div className="flex items-center justify-between gap-3 p-4 text-apoio text-muted">
        Não deu para buscar agora.
        <button type="button" onClick={() => void refetch()} className="font-semibold text-ink underline underline-offset-2">
          Tentar de novo
        </button>
      </div>
    );
  if (!questoes.length) return <div className="p-4 text-apoio text-muted">Nenhum resultado para "{termo}".</div>;
  return (
    <div className="divide-y divide-line-soft">
      <div className="p-2">
        <div className="rotulo px-2 py-1.5 text-muted">Questões ({questoes.length})</div>
        {questoes.map((q) => (
          <div key={q.id} className="rounded-btn px-2 py-2">
            <div className="truncate text-corpo text-ink">{q.enunciado}</div>
            <div className="text-apoio text-muted">{[q.area, q.especialidade].filter(Boolean).join(" · ")}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// MIGRACAO.md §5: "a busca global não é opcional: hoje ela é um campo que
// parece funcional e não busca nada, o que é pior que não existir." ILIKE
// real no enunciado das questões — atalho "/" foca o campo (DESIGN_TRIAGEM.md §5).
//
// A partir de 640px é o campo na barra. Abaixo disso o campo não cabe, e antes
// ele simplesmente sumia: no celular a busca não existia. Lá vira um ícone que
// abre a busca por cima da tela.
export function BuscaGlobal() {
  return (
    <>
      <BuscaMesa />
      <BuscaCelular />
    </>
  );
}

function BuscaMesa() {
  const busca = useTermoBusca();
  const { termo, setTermo } = busca;
  const [aberto, setAberto] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "/") {
        const alvo = e.target as HTMLElement | null;
        if (alvo && ["INPUT", "TEXTAREA", "SELECT"].includes(alvo.tagName)) return;
        // No celular o campo da barra está escondido: "/" de um teclado
        // físico abre a busca de lá, que cuida do próprio atalho.
        if (!inputRef.current?.offsetParent) return;
        e.preventDefault();
        inputRef.current.focus();
      }
      if (e.key === "Escape") {
        setAberto(false);
        inputRef.current?.blur();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const mostrarPainel = aberto && termo.trim().length >= 2;

  return (
    <div className="relative hidden sm:block">
      <Search
        size={16}
        strokeWidth={2}
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint"
      />
      <input
        ref={inputRef}
        type="search"
        value={termo}
        onChange={(e) => setTermo(e.target.value)}
        onFocus={() => setAberto(true)}
        placeholder="Buscar"
        aria-label="Buscar questões (atalho /)"
        className="h-9 w-44 rounded-btn border border-line bg-surface pl-9 pr-8 text-apoio text-ink outline-none transition duration-hover placeholder:text-faint focus:border-ink xl:w-64"
      />
      {termo ? (
        <button
          type="button"
          onClick={() => {
            setTermo("");
            inputRef.current?.focus();
          }}
          className="toque-44 absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink"
          aria-label="Limpar busca"
        >
          <X size={14} strokeWidth={2} />
        </button>
      ) : (
        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded-etq border border-line px-1.5 text-[11px] font-semibold text-faint">
          /
        </span>
      )}

      {mostrarPainel && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setAberto(false)} />
          <div className="elevada absolute right-0 top-11 z-50 max-h-96 w-[26rem] origin-top-right animate-surgir overflow-y-auto overflow-x-hidden rounded-card border border-line bg-surface shadow-flutua dark:shadow-none">
            <Resultados busca={busca} />
          </div>
        </>
      )}
    </div>
  );
}

// Abaixo de 640px: ícone na barra. Tocar abre uma camada que cobre a tela
// toda, com o campo no lugar da barra e o teclado já aberto, como a busca dos
// apps de celular. "Cancelar" ou Esc fecham, limpam o termo e devolvem o foco
// ao ícone.
function BuscaCelular() {
  const busca = useTermoBusca();
  const { termo, setTermo } = busca;
  const [aberta, setAberta] = useState(false);
  const { montado, saindo } = usePresenca(aberta);
  const botaoRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function fechar() {
    setAberta(false);
    setTermo("");
    botaoRef.current?.focus();
  }

  // Atalho "/" de um teclado físico (tablet estreito, janela pequena): abre
  // esta busca quando o ícone é o que está à vista.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "/" || aberta) return;
      const alvo = e.target as HTMLElement | null;
      if (alvo && ["INPUT", "TEXTAREA", "SELECT"].includes(alvo.tagName)) return;
      if (!botaoRef.current?.offsetParent) return;
      e.preventDefault();
      setAberta(true);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [aberta]);

  useEffect(() => {
    if (!aberta) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") fechar();
    }
    document.addEventListener("keydown", onKeyDown);
    // A página de trás não rola enquanto a busca cobre a tela: sem isto, o
    // dedo que rolava a lista curta arrastava o Painel por baixo.
    const anterior = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.documentElement.style.overflow = anterior;
    };
    // `fechar` só usa setters e refs estáveis.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberta]);

  // Se a janela crescer além de 640px com a busca aberta, o ícone some e a
  // camada ficaria órfã: fecha.
  useEffect(() => {
    if (!aberta) return;
    const largura = window.matchMedia("(min-width: 640px)");
    function onMudar() {
      if (largura.matches) setAberta(false);
    }
    largura.addEventListener("change", onMudar);
    return () => largura.removeEventListener("change", onMudar);
  }, [aberta]);

  const temTermo = termo.trim().length >= 2;

  return (
    <>
      <button
        ref={botaoRef}
        type="button"
        onClick={() => setAberta(true)}
        className={`toque-44 relative flex h-9 w-9 items-center justify-center rounded-btn text-muted transition duration-hover hover:bg-ground hover:text-ink sm:hidden ${PRESSAO}`}
        aria-label="Buscar questões"
        aria-expanded={aberta}
        aria-haspopup="dialog"
      >
        <Search size={18} strokeWidth={2} />
      </button>

      {montado &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Buscar questões"
            className={`fixed inset-0 z-50 flex flex-col bg-ground pt-[env(safe-area-inset-top)] sm:hidden ${
              saindo ? "pointer-events-none animate-desvanecer-saida" : "animate-desvanecer"
            }`}
          >
            <div className="flex h-16 shrink-0 items-center gap-2 border-b border-line-soft px-4">
              <div className="relative min-w-0 flex-1">
                <Search
                  size={16}
                  strokeWidth={2}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint"
                />
                {/* 16px no campo: abaixo disso o Safari do iPhone dá zoom na
                    página ao focar e não volta sozinho. */}
                <input
                  ref={inputRef}
                  autoFocus
                  type="search"
                  enterKeyHint="search"
                  value={termo}
                  onChange={(e) => setTermo(e.target.value)}
                  placeholder="Buscar questões"
                  aria-label="Buscar questões"
                  className="h-10 w-full rounded-btn border border-line bg-surface pl-9 pr-9 text-[16px] text-ink outline-none transition duration-hover placeholder:text-faint focus:border-ink"
                />
                {termo && (
                  <button
                    type="button"
                    onClick={() => {
                      setTermo("");
                      inputRef.current?.focus();
                    }}
                    className="toque-44 absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center text-faint hover:text-ink"
                    aria-label="Limpar busca"
                  >
                    <X size={16} strokeWidth={2} />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={fechar}
                className={`h-10 shrink-0 rounded-btn px-2 text-corpo font-semibold text-ink ${PRESSAO}`}
              >
                Cancelar
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
              {temTermo ? (
                <Resultados busca={busca} />
              ) : (
                <div className="p-4 text-apoio text-muted">Digite ao menos duas letras para buscar no enunciado das questões.</div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
