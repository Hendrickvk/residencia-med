import { PRESSAO } from "../../lib/estilos";
import type { ItemSimulado } from "../../lib/types";

interface Props {
  itens: ItemSimulado[];
  atual: number;
  respostas: Record<number, string>;
  marcadas: Set<number>;
  pendentes: Record<number, unknown>;
  comFalha: boolean;
  emBranco: number;
  onIr: (i: number) => void;
  // Na folha do celular: quadrados de 44px, o mínimo para o polegar, e o foco
  // começa na questão atual, para o leitor de tela saber onde está.
  noCelular?: boolean;
  // No cartão do computador, o título vai na mesma linha da legenda; na folha ele
  // já está no topo dela.
  rotulo?: string;
}

// A legenda e os quadrados do mapa da prova. No computador fica num cartão sob a
// questão; no celular abre numa folha de baixo (FolhaDeBaixo), porque até 100
// quadrados ocupavam a página inteira abaixo da questão.
export function MapaQuestoes({ itens, atual, respostas, marcadas, pendentes, comFalha, emBranco, onIr, noCelular = false, rotulo }: Props) {
  const tamanho = noCelular ? "h-11 w-11 text-[14px]" : "h-9 w-9 text-[13px]";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
      {rotulo && <span className="rotulo text-muted">{rotulo}</span>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-apoio text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[2px] bg-ink" aria-hidden="true" />
          respondida
        </span>
        <span className="flex items-center gap-1.5">
          <span className="relative h-3 w-3 overflow-hidden rounded-[2px] border border-line" aria-hidden="true">
            <span className="absolute right-0 top-0 h-0 w-0 border-l-[7px] border-t-[7px] border-l-transparent border-t-t3" />
          </span>
          marcada
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[2px] border border-line" aria-hidden="true" />
          em branco ({emBranco})
        </span>
      </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {itens.map((item, i) => {
          const respondida = Boolean(respostas[item.id]);
          // Só depois de uma falha: o envio normal é rápido demais para aparecer.
          const aCaminho = comFalha && item.id in pendentes;
          const marcada = marcadas.has(item.id);
          const eAtual = i === atual;
          const estado = [
            aCaminho ? "respondida, aguardando envio" : respondida ? "respondida" : "em branco",
            marcada ? "marcada" : null,
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <button
              key={item.item_id}
              type="button"
              onClick={() => onIr(i)}
              aria-label={`Questão ${i + 1}: ${estado}`}
              aria-current={eAtual ? "step" : undefined}
              data-autofocus={noCelular && eAtual ? true : undefined}
              className={`relative flex ${tamanho} items-center justify-center overflow-hidden rounded-btn border font-semibold tabular-nums transition duration-toggle ease-brand ${PRESSAO} ${
                aCaminho
                  ? "border-dashed border-ink bg-surface text-ink"
                  : respondida
                    ? "border-ink bg-ink text-onink"
                    : "border-line bg-surface text-ink-2 hover:border-muted"
              } ${eAtual ? "ring-2 ring-focus ring-offset-2 ring-offset-surface" : ""}`}
            >
              {i + 1}
              {marcada && (
                <span
                  className="absolute right-0 top-0 h-0 w-0 animate-desvanecer border-l-[10px] border-t-[10px] border-l-transparent border-t-t3"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
