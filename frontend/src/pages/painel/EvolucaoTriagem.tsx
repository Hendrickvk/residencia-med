import { useDicaNoToque } from "../../lib/dicaNoToque";
import { formatarPctBR } from "../../lib/format";
import type { DiaEvolucao } from "../../lib/types";
import { CARTAO } from "../../lib/estilos";

const LARGURA = 600;
const ALTURA = 150;
const X0 = 40;
const X1 = 584;
const Y0 = 14;
const Y1 = 124;

const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

// Faixas da triagem (DESIGN_TRIAGEM.md §2) desenhadas ao fundo do gráfico.
const FAIXAS = [
  { de: 0, ate: 40, classe: "fill-t1" },
  { de: 40, ate: 55, classe: "fill-t2" },
  { de: 55, ate: 70, classe: "fill-t3" },
  { de: 70, ate: 85, classe: "fill-t4" },
  { de: 85, ate: 100, classe: "fill-t5" },
];

function rotuloDia(iso: string, ultimo: boolean): string {
  const d = new Date(`${iso}T00:00:00`);
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  if (ultimo && d.getTime() === hoje.getTime()) return "hoje";
  return `${d.getDate()} ${MESES_CURTOS[d.getMonth()]}`;
}

// Domínio do eixo com folga de 5 pontos e amplitude mínima de 30, para uma
// variação de 2 pontos não parecer um precipício.
function dominio(valores: number[]): [number, number] {
  let lo = Math.max(0, Math.floor((Math.min(...valores) - 5) / 5) * 5);
  let hi = Math.min(100, Math.ceil((Math.max(...valores) + 5) / 5) * 5);
  if (hi - lo < 30) {
    hi = Math.min(100, lo + 30);
    lo = Math.max(0, hi - 30);
  }
  return [lo, hi];
}

export function EvolucaoTriagem({ evolucao }: { evolucao: DiaEvolucao[] }) {
  const { ref, ativo, alternar } = useDicaNoToque<SVGSVGElement>();
  const cabecalho = (
    <div className="flex items-baseline justify-between gap-3">
      <span className="rotulo text-muted">Acerto nos últimos 14 dias</span>
    </div>
  );

  if (evolucao.length < 3) {
    return (
      <div className={`flex flex-col gap-3 ${CARTAO} p-6`}>
        {cabecalho}
        <p className="text-corpo text-ink-2">O gráfico aparece no terceiro dia de estudo.</p>
      </div>
    );
  }

  const [lo, hi] = dominio(evolucao.map((d) => d.pct_acerto));
  const y = (v: number) => Y1 - ((v - lo) / (hi - lo)) * (Y1 - Y0);
  const passo = (X1 - X0) / (evolucao.length - 1);
  const pontos = evolucao.map((d, i) => ({ x: X0 + i * passo, y: y(d.pct_acerto), dia: d }));
  const linha = pontos.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const ultimo = pontos[pontos.length - 1];
  const limites = [40, 55, 70, 85].filter((l) => l > lo && l < hi);
  const yRotuloUltimo = ultimo.y - 11 < Y0 ? ultimo.y + 22 : ultimo.y - 11;

  return (
    <div className={`flex flex-col gap-3 ${CARTAO} p-6`}>
      {cabecalho}
      <svg
        ref={ref}
        viewBox={`0 0 ${LARGURA} ${ALTURA}`}
        className="block h-auto w-full"
        role="img"
        aria-label={`Acerto diário nos últimos dias; no último, ${formatarPctBR(ultimo.dia.pct_acerto, 0)}%.`}
      >
        {FAIXAS.map((f) => {
          const topo = Math.min(f.ate, hi);
          const base = Math.max(f.de, lo);
          if (topo <= base) return null;
          return (
            <rect key={f.de} x={X0} y={y(topo)} width={X1 - X0} height={y(base) - y(topo)} className={f.classe} fillOpacity={0.13} />
          );
        })}
        {limites.map((l) => (
          <text key={l} x={0} y={y(l) + 3.5} fontSize={10} className="fill-muted">
            {l}%
          </text>
        ))}
        {/* A linha se desenha da esquerda para a direita; o último ponto e o
            rótulo aparecem quando ela chega (DESIGN_TRIAGEM.md §3). */}
        <polyline
          points={linha}
          fill="none"
          strokeWidth={2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray="1 2"
          className="animate-tracar stroke-ink"
        />
        {pontos.map((p, i) => {
          const eUltimo = i === pontos.length - 1;
          const aberta = ativo === i;
          // Dica acima do ponto, ou abaixo quando ele está colado no teto.
          const yDica = p.y - 14 > Y0 ? p.y - 14 : p.y + 24;
          const ancora = p.x < 150 ? "start" : p.x > LARGURA - 150 ? "end" : "middle";
          const xDica = ancora === "start" ? p.x - 8 : ancora === "end" ? p.x + 8 : p.x;
          return (
            <g key={p.dia.dia} className="group">
              {/* Alvo do toque: a faixa vertical inteira do dia, e não só o
                  ponto, que no celular tem poucos pixels. Tocar marca o dia e
                  escreve o valor abaixo do gráfico (useDicaNoToque); o mouse
                  usa o hover e o teclado, o foco. */}
              <rect
                x={i === 0 ? 0 : p.x - passo / 2}
                y={0}
                width={i === 0 ? p.x + passo / 2 : eUltimo ? LARGURA - (p.x - passo / 2) : passo}
                height={Y1 + 8}
                fill="transparent"
                tabIndex={0}
                aria-label={`${rotuloDia(p.dia.dia, false)}: ${formatarPctBR(p.dia.pct_acerto, 0)}%`}
                onClick={() => alternar(i)}
                className="peer cursor-pointer outline-none"
              />
              <circle
                cx={p.x}
                cy={p.y}
                r={4}
                strokeWidth={2}
                pointerEvents="none"
                className={`fill-ink stroke-surface transition-opacity duration-hover ease-brand group-hover:opacity-100 peer-focus-visible:opacity-100 ${aberta ? "opacity-100" : "opacity-0"}`}
              />
              {eUltimo && (
                <>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={5.5}
                    strokeWidth={2}
                    pointerEvents="none"
                    className="animate-desvanecer fill-ink stroke-surface"
                    style={{ animationDelay: "900ms" }}
                  />
                  {/* Contorno na cor da superfície: o rótulo continua legível
                      quando cai sobre a linha. Sai de cena quando a dica entra,
                      para os dois não se sobreporem. */}
                  <text
                    x={p.x - 10}
                    y={yRotuloUltimo}
                    textAnchor="end"
                    fontSize={13}
                    fontWeight={700}
                    strokeWidth={4}
                    strokeLinejoin="round"
                    pointerEvents="none"
                    style={{ paintOrder: "stroke", animationDelay: "950ms" }}
                    className="animate-desvanecer fill-ink stroke-surface transition-opacity duration-hover ease-brand group-hover:opacity-0 peer-focus-visible:opacity-0"
                  >
                    {formatarPctBR(p.dia.pct_acerto, 0)}%
                  </text>
                </>
              )}
              {/* No lugar do <title> do SVG, que só aparecia depois de ~1s e não
                  aceitava estilo nenhum. É a dica do mouse e do teclado; o
                  toque escreve o valor abaixo do gráfico, onde a letra não
                  encolhe com a largura do celular. */}
              <text
                x={xDica}
                y={yDica}
                textAnchor={ancora}
                fontSize={12}
                fontWeight={600}
                strokeWidth={4}
                strokeLinejoin="round"
                pointerEvents="none"
                style={{ paintOrder: "stroke" }}
                className="fill-ink stroke-surface opacity-0 transition-opacity duration-hover ease-brand group-hover:opacity-100 peer-focus-visible:opacity-100"
              >
                {`${rotuloDia(p.dia.dia, false)} · ${formatarPctBR(p.dia.pct_acerto, 0)}% (${p.dia.acertos.toLocaleString("pt-BR")} de ${p.dia.total})`}
              </text>
            </g>
          );
        })}
        <text x={X0} y={ALTURA - 2} fontSize={10} className="fill-muted">
          {rotuloDia(evolucao[0].dia, false)}
        </text>
        <text x={X1} y={ALTURA - 2} textAnchor="end" fontSize={10} className="fill-muted">
          {rotuloDia(ultimo.dia.dia, true)}
        </text>
      </svg>
      <DiaTocado dia={ativo === null ? null : evolucao[ativo]} />
    </div>
  );
}

// O valor do dia tocado, numa linha abaixo do gráfico. A linha existe sempre
// (com a instrução até o toque) para o cartão não crescer quando o valor
// aparece. Só onde não há mouse: com mouse, a dica do hover já mostra.
function DiaTocado({ dia }: { dia: DiaEvolucao | null }) {
  return (
    <p aria-live="polite" className="min-h-[1.45em] text-apoio tabular-nums text-ink-2 [@media(hover:hover)_and_(pointer:fine)]:hidden">
      {dia
        ? `${rotuloDia(dia.dia, false)} · ${formatarPctBR(dia.pct_acerto, 0)}% (${dia.acertos.toLocaleString("pt-BR")} de ${dia.total})`
        : "Toque num dia para ver o acerto."}
    </p>
  );
}
