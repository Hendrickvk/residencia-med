import { ArrowRight } from "lucide-react";
import { useRef } from "react";
import { useElastico } from "../../lib/elastico";
import { usePontasEsmaecidas } from "../../lib/usePontasEsmaecidas";
import { formatarPctBR } from "../../lib/format";
import { CLASSES_NIVEL, MINIMO_AMOSTRA, NIVEIS, nivelTriagem, type NivelTriagem } from "../../lib/triagem";
import type { AreaDesempenho } from "../../lib/types";
import { CARTAO } from "../../lib/estilos";

interface Props {
  areas: AreaDesempenho[];
  onAbrir: (areaId: number) => void;
  onPraticar: (areaId: number) => void;
}

// Vírgula em vez de "e" final: nomes de área já têm "e" ("Ginecologia e Obstetrícia").
function listaNatural(itens: string[]): string {
  return itens.join(", ");
}

// Nomes de nível não têm "e" dentro, então aqui o "e" final lê melhor.
function listaNiveis(itens: string[]): string {
  return itens.length > 1 ? `${itens.slice(0, -1).join(", ")} e ${itens[itens.length - 1]}` : itens.join("");
}

// Cascata do quadro (DESIGN_TRIAGEM.md §3): colunas da mais grave para a mais
// leve, cartões de cima para baixo dentro de cada coluna.
function atrasoCartao(coluna: number, linha: number): number {
  return coluna * 50 + linha * 45;
}

function CartaoArea({
  area,
  nivel,
  destaque,
  atrasoMs,
  onAbrir,
  onPraticar,
}: {
  area: AreaDesempenho;
  nivel: NivelTriagem;
  destaque: boolean;
  atrasoMs: number;
  onAbrir: (areaId: number) => void;
  onPraticar: (areaId: number) => void;
}) {
  const fracao = (
    <span className="text-[13px] tabular-nums text-muted">
      {area.acertos.toLocaleString("pt-BR")}/{area.total}
    </span>
  );

  return (
    <div
      className={`group relative flex animate-entrar flex-col gap-1.5 ${CARTAO} p-3.5 transition-[box-shadow,border-color] duration-hover ease-brand hover:shadow-caso dark:hover:border-muted`}
      style={{ animationDelay: `${atrasoMs}ms` }}
    >
      {/* Botão que cobre o cartão inteiro: evita botão dentro de botão com o "Praticar 10". */}
      <button
        type="button"
        onClick={() => onAbrir(area.area_id)}
        className="absolute inset-0 rounded-card"
        aria-label={`Configurar sessão de ${area.area}`}
      />
      <span className="text-[15px] font-semibold leading-snug">{area.area}</span>
      <div className="flex items-baseline justify-between gap-2">
        {/* Número na Archivo com algarismos de largura fixa, como os outros
            números grandes do app: fonte mono em excesso é sinal de design
            feito às pressas, e a Apple usa a própria fonte com tabular-nums. */}
        <span className="num-md leading-none">
          {formatarPctBR(area.pct_acerto)}%
        </span>
        {fracao}
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-[3px] bg-line-soft">
        {/* Enche da esquerda ao entrar; se o valor muda depois, a largura desliza. */}
        <div
          className={`h-full rounded-[3px] origin-left animate-crescer transition-[width] duration-cresce ease-suave ${CLASSES_NIVEL[nivel].cheio}`}
          style={{ width: `${area.pct_acerto}%`, animationDelay: `${atrasoMs + 120}ms` }}
        />
      </div>
      {/* O atalho fica sempre visível. Ele já existia nos outros cartões, mas
          escondido até o hover: em tela de toque não existe hover, então o
          "Praticar 10" era inalcançável no celular fora do cartão de destaque. */}
      {destaque ? (
        <button
          type="button"
          onClick={() => onPraticar(area.area_id)}
          className="group/praticar relative z-10 mt-2 flex h-9 items-center justify-center gap-1.5 rounded-btn bg-ink text-[14px] font-semibold text-onink transition duration-hover hover:opacity-90 active:scale-[0.97]"
        >
          Praticar 10
          <ArrowRight
            size={15}
            strokeWidth={2}
            className="transition-transform duration-toggle ease-suave group-hover/praticar:translate-x-0.5"
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onPraticar(area.area_id)}
          className="group/praticar relative z-10 mt-1 flex items-center gap-1 self-start whitespace-nowrap text-[13px] font-semibold text-ink underline-offset-2 transition duration-hover hover:underline active:scale-[0.97]"
        >
          Praticar 10
          <ArrowRight
            size={14}
            strokeWidth={2}
            className="transition-transform duration-toggle ease-suave group-hover/praticar:translate-x-0.5"
          />
        </button>
      )}
    </div>
  );
}

// DESIGN_TRIAGEM.md §6, Painel item 2: uma coluna por nível, áreas do pior
// para o melhor aproveitamento.
export function QuadroTriagem({ areas, onAbrir, onPraticar }: Props) {
  const suficientes = areas.filter((a) => a.total >= MINIMO_AMOSTRA).sort((a, b) => a.pct_acerto - b.pct_acerto);
  const insuficientes = areas.filter((a) => a.total < MINIMO_AMOSTRA);
  const colunas = NIVEIS.map((n) => ({
    ...n,
    areas: suficientes.filter((a) => nivelTriagem(a.pct_acerto) === n.nivel),
  }));
  // A pior área do quadro inteiro, que é sempre o primeiro cartão da coluna mais grave.
  const idDestaque = suficientes[0]?.area_id;
  // Com cinco áreas, quase sempre sobram faixas vazias. Na tela larga elas ficam
  // só com o contorno (o nível continua legível, sem o bloco de cor pesar como
  // as cheias); empilhadas, somem e viram uma linha de texto — eram três barras
  // coloridas no celular dizendo "0".
  const vazias = colunas.filter((c) => c.areas.length === 0);
  // No celular as faixas com áreas viram um carrossel que se arrasta para o lado,
  // como os blocos da página inicial: a próxima faixa aparece na borda e convida
  // a arrastar. Com uma faixa só, ela ocupa a largura toda.
  const carrossel = colunas.length - vazias.length > 1;
  const faixa = useRef<HTMLDivElement>(null);
  useElastico(faixa);
  usePontasEsmaecidas(faixa);

  return (
    <section aria-label="Quadro de triagem" className="flex flex-col gap-3">
      <div
        ref={faixa}
        className={`items-start gap-3 sm:grid sm:grid-cols-2 xl:grid-cols-5 ${
          carrossel
            ? "pontas-esmaecidas -mx-4 flex snap-x snap-mandatory scroll-px-4 overflow-x-auto overscroll-x-contain px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:overflow-visible sm:px-0 sm:pb-0 [&::-webkit-scrollbar]:hidden"
            : "grid grid-cols-1"
        }`}
      >
        {colunas.map((col, c) => (
          <div
            key={col.nivel}
            className={`flex-col gap-2.5 ${col.areas.length === 0 ? "hidden xl:flex" : "flex"} ${
              carrossel ? "w-[78vw] max-w-[20rem] shrink-0 snap-start sm:w-auto sm:max-w-none" : ""
            }`}
          >
            <div
              className={`relative flex h-10 animate-entrar items-center justify-between rounded-col px-3 ${
                col.areas.length === 0
                  ? `border-2 ${CLASSES_NIVEL[col.nivel].borda} text-ink-2`
                  : `${CLASSES_NIVEL[col.nivel].cheio} ${CLASSES_NIVEL[col.nivel].texto}`
              }`}
              style={{ animationDelay: `${atrasoCartao(c, 0)}ms` }}
            >
              <span className="rotulo text-[14px]">{col.nome}</span>
              <span className="text-[15px] font-bold tabular-nums">{col.areas.length}</span>
              {/* A pontinha que liga o cabeçalho colorido aos cartões, como na página inicial. */}
              {col.areas.length > 0 && (
                <span
                  aria-hidden="true"
                  className={`absolute left-4 top-full -mt-[5px] h-2.5 w-2.5 rotate-45 rounded-[1px] ${CLASSES_NIVEL[col.nivel].cheio}`}
                />
              )}
            </div>
            {col.areas.length === 0 ? (
              <div
                className="animate-entrar rounded-card border border-dashed border-line px-3.5 py-4 text-apoio text-muted"
                style={{ animationDelay: `${atrasoCartao(c, 1)}ms` }}
              >
                {col.nivel === 5 ? `Nenhuma área com ${NIVEIS[4].faixa} ainda.` : "Nenhuma área nesta faixa."}
              </div>
            ) : (
              col.areas.map((a, linha) => (
                <CartaoArea
                  key={a.area_id}
                  area={a}
                  nivel={col.nivel}
                  destaque={a.area_id === idDestaque}
                  atrasoMs={atrasoCartao(c, linha + 1)}
                  onAbrir={onAbrir}
                  onPraticar={onPraticar}
                />
              ))
            )}
          </div>
        ))}
      </div>

      {vazias.length > 0 && (
        <p className="text-apoio text-muted xl:hidden">
          Nenhuma área em {listaNiveis(vazias.map((v) => v.nome.toLowerCase()))}.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-apoio text-muted">
        {NIVEIS.map((n) => (
          <span key={n.nivel} className="flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-[2px] ${CLASSES_NIVEL[n.nivel].cheio}`} aria-hidden="true" />
            {n.faixa}
          </span>
        ))}
        {/* A escala gira em torno do corte (lib/triagem.ts): o verde começa nele. */}
        <span>Verde: nível do corte do Revalida, cerca de 60%</span>
        {insuficientes.length > 0 && (
          <span className="xl:ml-auto">
            Poucas respostas: {listaNatural(insuficientes.map((a) => a.area))}
          </span>
        )}
      </div>
    </section>
  );
}
