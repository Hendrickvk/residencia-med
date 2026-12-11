import { useEffect, useRef } from "react";
import { prefereMenosMovimento } from "../../lib/movimento";

export type EstadoAlternativa = "normal" | "selecionada" | "correta" | "errada" | "neutra";

interface Props {
  letra: string;
  texto: string;
  estado: EstadoAlternativa;
  // undefined: resposta ainda não confirmada (sem coluna de percentual).
  // null: confirmada, mas a distribuição ainda não chegou — a coluna já fica
  // reservada para nada se deslocar quando o número aparecer (MIGRACAO.md §0).
  percentual?: number | null;
  onClick?: () => void;
  disabled: boolean;
}

// Como as alternativas da página inicial: linhas cheias, sem borda, e a
// revelação marcada por uma faixa de 3px à esquerda. Faixa e contorno são
// sombra interna, então nenhum estado muda o tamanho da linha.
const caixa: Record<EstadoAlternativa, string> = {
  normal: "bg-ground text-ink hover:bg-line-soft active:bg-line",
  selecionada: "bg-surface text-ink shadow-[inset_0_0_0_2px_var(--ink)]",
  correta: "bg-t4-soft text-ink shadow-[inset_3px_0_0_var(--t4)]",
  errada: "bg-t1-soft text-ink shadow-[inset_3px_0_0_var(--t1)]",
  neutra: "bg-ground text-muted",
};

const quadrado: Record<EstadoAlternativa, string> = {
  normal: "bg-surface text-muted",
  selecionada: "bg-ink text-onink",
  correta: "bg-t4 text-t4-on",
  errada: "bg-t1 text-t1-on",
  neutra: "bg-surface text-faint",
};

// Estados em que a letra "carimba": remontar o quadrado (chave) replay a
// animação a cada escolha e na revelação de certa/errada.
const CARIMBA = new Set<EstadoAlternativa>(["selecionada", "correta", "errada"]);

export function AlternativaLinha({ letra, texto, estado, percentual, onClick, disabled }: Props) {
  const carimba = CARIMBA.has(estado);
  const linha = useRef<HTMLButtonElement>(null);
  const anterior = useRef(estado);

  // Como na página inicial: a alternativa errada que você escolheu treme, e no
  // mesmo quadro o celular vibra curto. Só na hora da revelação, nunca ao
  // reabrir um caso que já estava respondido (o estado já nasce "errada").
  useEffect(() => {
    const era = anterior.current;
    anterior.current = estado;
    const el = linha.current;
    if (estado !== "errada" || era === "errada" || era === "neutra" || !el) return;
    el.classList.remove("animate-tremer");
    void el.offsetWidth;
    el.classList.add("animate-tremer");
    if (!prefereMenosMovimento()) navigator.vibrate?.(35);
    const t = window.setTimeout(() => el.classList.remove("animate-tremer"), 520);
    return () => window.clearTimeout(t);
  }, [estado]);
  // A etiqueta tem uns 140px. Na coluna da direita, num celular, sobravam ~30px
  // para o texto — uma palavra por linha, e a etiqueta por cima das compridas.
  // Abaixo de `sm` ela desce para baixo do texto. As duas cópias nunca aparecem
  // juntas, e `hidden` também some para o leitor de tela.
  const etiqueta =
    percentual === undefined ? null : estado === "correta" ? (
      <span className="rotulo animate-surgir whitespace-nowrap rounded-etq bg-t4 px-2 py-1 text-[12px] text-t4-on">
        Conduta correta
      </span>
    ) : estado === "errada" ? (
      <span className="rotulo animate-surgir whitespace-nowrap rounded-etq bg-t1 px-2 py-1 text-[12px] text-t1-on">
        Sua conduta
      </span>
    ) : null;
  return (
    <button
      ref={linha}
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={estado === "selecionada"}
      className={`grid w-full grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3.5 rounded-card py-3 pl-3 pr-3.5 text-left text-corpo transition-[background-color,box-shadow,color,transform] duration-toggle ease-brand ${caixa[estado]} ${
        disabled ? "cursor-default" : "cursor-pointer active:scale-[0.99]"
      }`}
    >
      <span
        key={carimba ? estado : "base"}
        className={`flex h-8 w-8 items-center justify-center rounded-col text-[15px] font-extrabold transition-colors duration-toggle ease-brand ${quadrado[estado]} ${
          carimba ? "animate-marcar" : ""
        }`}
      >
        {letra}
      </span>
      <span>
        {texto}
        {etiqueta && <span className="mt-2 flex sm:hidden">{etiqueta}</span>}
      </span>
      {percentual !== undefined ? (
        <span className="flex items-center gap-2.5">
          {etiqueta && <span className="hidden sm:flex">{etiqueta}</span>}
          <span className="w-9 text-right text-apoio font-semibold tabular-nums text-muted">
            {percentual !== null && <span className="animate-desvanecer">{Math.round(percentual)}%</span>}
          </span>
        </span>
      ) : (
        <span />
      )}
    </button>
  );
}
