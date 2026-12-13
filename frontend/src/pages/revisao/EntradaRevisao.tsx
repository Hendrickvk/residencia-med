import { ArrowRight, ChevronRight } from "lucide-react";
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CARTAO } from "../../lib/estilos";
import { usePainel } from "../../lib/painel";
import { estimarDuracao } from "../../lib/prazo";
import { atraso } from "../../lib/movimento";
import type { QuestaoRevisao, RevisaoHoje } from "../../lib/types";

// A rodada curta: dá para revisar um pouco sem se comprometer com a fila inteira.
export const RODADA_CURTA = 5;

const DIA_CURTO = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

interface Props {
  // O que falta revisar hoje, nesta visita: a fila do servidor menos o que já levou nota.
  casos: QuestaoRevisao[];
  hoje: RevisaoHoje;
  // Casos que já levaram nota nesta visita (contam na meta junto com `hoje.feitas_hoje`).
  feitosAgora: number;
  // Parou uma rodada no meio: o botão vira "Continuar".
  pausou: boolean;
  onComecar: (casos: QuestaoRevisao[], area?: string) => void;
}

// A porta da Revisão (13/12/2026): a aba abria direto no caso 01, em modo foco, sem as
// abas e sem dizer quanto vinha pela frente, e o Hendrick sentia a Revisão como uma
// prisão. Aqui a pessoa vê o tamanho do dia e escolhe como entrar: tudo, uma rodada
// curta ou uma área. Sair de uma rodada volta para cá, com o que falta.
export default function EntradaRevisao({ casos, hoje, feitosAgora, pausou, onComecar }: Props) {
  const { data: painel } = usePainel();
  const total = casos.length;
  const feitas = hoje.feitas_hoje + feitosAgora;
  const pctMeta = hoje.meta > 0 ? Math.min(100, (100 * feitas) / hoje.meta) : 0;

  // Por área, na ordem em que mais pesam hoje. Uma área só não vira escolha.
  const porArea = new Map<string, QuestaoRevisao[]>();
  for (const c of casos) porArea.set(c.area, [...(porArea.get(c.area) ?? []), c]);
  const areas = [...porArea.entries()].sort((a, b) => b[1].length - a[1].length);

  // Os próximos dias da previsão do Painel; o de hoje é o que falta agora.
  const proximos = painel?.revisao.proximos_dias.slice(1, 5) ?? [];

  return (
    <div className="mx-auto flex max-w-[680px] flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-titulo">Revisão</h1>
        <p className="text-corpo text-ink-2">
          {pausou
            ? "Você parou no meio. O que já avaliou está salvo."
            : feitosAgora > 0
              ? "Rodada feita. O resto continua aqui para quando quiser."
              : "Casos que você já viu e que vencem hoje."}
        </p>
      </div>

      <section className={`flex flex-col gap-5 ${CARTAO} p-6 md:p-8`}>
        <div className="flex flex-col gap-2">
          <div className="flex items-end gap-3">
            <span className="num-xl">{total}</span>
            <span className="flex flex-col pb-1.5">
              <span className="text-subtitulo">{total === 1 ? "caso" : "casos"}</span>
              <span className="text-apoio text-muted">para hoje</span>
            </span>
          </div>
          <p className="text-corpo text-ink-2">
            {estimarDuracao(total, hoje.segundos_por_caso).replace("~", "Cerca de ")} no seu ritmo.
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" onClick={() => onComecar(casos)} className={`group ${BOTAO_PRIMARIO} sm:flex-1`}>
            {pausou ? "Continuar" : "Começar"}
            <ArrowRight
              size={18}
              strokeWidth={2}
              className="transition-transform duration-toggle ease-suave group-hover:translate-x-0.5"
            />
          </button>
          {total > RODADA_CURTA && (
            <button
              type="button"
              onClick={() => onComecar(casos.slice(0, RODADA_CURTA))}
              className={`${BOTAO_SECUNDARIO} sm:flex-1`}
            >
              Só {RODADA_CURTA} agora, {estimarDuracao(RODADA_CURTA, hoje.segundos_por_caso).replace("~", "uns ")}
            </button>
          )}
        </div>

        {hoje.meta > 0 && (
          <div className="flex flex-col gap-2 border-t border-line-soft pt-4">
            <div className="flex justify-between text-[14px] text-ink-2">
              <span>Meta do dia</span>
              <span className="font-semibold tabular-nums text-ink">
                {feitas} de {hoje.meta}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-pill bg-line-soft">
              <div
                className="h-full rounded-pill bg-t4 transition-[width] duration-desliza ease-suave"
                style={{ width: `${pctMeta}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {areas.length > 1 && (
        <section className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3 px-0.5">
            <span className="rotulo text-muted">Por área</span>
            <span className="text-apoio text-muted">Toque para revisar só uma</span>
          </div>
          <ul className={`overflow-hidden ${CARTAO}`}>
            {areas.map(([area, lista], i) => (
              <li key={area} className="animate-entrar border-t border-line-soft first:border-t-0" style={atraso(i + 1, 30)}>
                <button
                  type="button"
                  onClick={() => onComecar(lista, area)}
                  className="flex min-h-[56px] w-full items-center gap-3 px-4 py-2.5 text-left transition duration-hover hover:bg-ground active:bg-line-soft"
                >
                  <span className="flex-1 text-corpo text-ink">{area}</span>
                  <span className="text-[15.5px] font-bold tabular-nums">{lista.length}</span>
                  <ChevronRight size={18} strokeWidth={2} className="text-faint" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {proximos.length > 0 && (
        <section className="flex flex-col gap-2">
          <span className="rotulo px-0.5 text-muted">Próximos dias</span>
          <div className={`grid grid-cols-5 gap-1.5 p-4 text-center ${CARTAO}`}>
            <span className="flex flex-col text-apoio text-ink">
              <span className="text-subtitulo tabular-nums">{total}</span>
              Hoje
            </span>
            {proximos.map((d) => (
              <span key={d.dia} className="flex flex-col text-apoio text-muted">
                <span className="text-subtitulo tabular-nums text-ink">{d.vencem}</span>
                {DIA_CURTO[new Date(`${d.dia}T00:00:00`).getDay()]}
              </span>
            ))}
          </div>
        </section>
      )}

      <p className="px-0.5 text-apoio text-muted">
        Pode parar quando quiser. O que você já avaliou fica salvo, e o resto espera aqui.
      </p>
    </div>
  );
}
