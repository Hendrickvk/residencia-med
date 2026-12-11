import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useBusca } from "../../lib/busca";
import { useDebounced } from "../../lib/useDebounced";

// MIGRACAO.md §5: "a busca global não é opcional: hoje ela é um campo que
// parece funcional e não busca nada, o que é pior que não existir." ILIKE
// real no enunciado das questões — atalho "/" foca o campo (DESIGN_TRIAGEM.md §5).
export function BuscaGlobal() {
  const [termo, setTermo] = useState("");
  const [aberto, setAberto] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const termoDebounced = useDebounced(termo, 250);
  const { data, isFetching, isError, isPaused, refetch } = useBusca(termoDebounced);
  // Enquanto ela digita, a consulta ainda é a do termo anterior: sem isto, o painel dizia
  // "Nenhum resultado" antes de buscar.
  const aguardando = termo.trim() !== termoDebounced.trim() || (isFetching && !data);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "/") {
        const alvo = e.target as HTMLElement | null;
        if (alvo && ["INPUT", "TEXTAREA", "SELECT"].includes(alvo.tagName)) return;
        e.preventDefault();
        inputRef.current?.focus();
      }
      if (e.key === "Escape") {
        setAberto(false);
        inputRef.current?.blur();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const questoes = data ?? [];
  const temResultados = questoes.length > 0;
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
          className="absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink"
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
          <div className="absolute right-0 top-11 z-50 max-h-96 w-[26rem] origin-top-right animate-surgir overflow-y-auto overflow-x-hidden rounded-card border border-line bg-surface shadow-flutua dark:shadow-none">
            {aguardando ? (
              <div role="status" className="p-4 text-apoio text-muted">Buscando…</div>
            ) : !data && isPaused ? (
              <div role="status" className="p-4 text-apoio text-muted">Sem conexão. A busca continua quando ela voltar.</div>
            ) : !data && isError ? (
              <div className="flex items-center justify-between gap-3 p-4 text-apoio text-muted">
                Não deu para buscar agora.
                <button type="button" onClick={() => void refetch()} className="font-semibold text-ink underline underline-offset-2">
                  Tentar de novo
                </button>
              </div>
            ) : !temResultados ? (
              <div className="p-4 text-apoio text-muted">Nenhum resultado para "{termo}".</div>
            ) : (
              <div className="divide-y divide-line-soft">
                {questoes.length > 0 && (
                  <div className="p-2">
                    <div className="rotulo px-2 py-1.5 text-muted">Questões ({questoes.length})</div>
                    {questoes.map((q) => (
                      <div key={q.id} className="rounded-btn px-2 py-2">
                        <div className="truncate text-corpo text-ink">{q.enunciado}</div>
                        <div className="text-apoio text-muted">
                          {[q.area, q.especialidade].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
