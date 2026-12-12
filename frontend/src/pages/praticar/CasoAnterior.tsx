import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { AvisoGabaritoProvisorio } from "../../components/AvisoGabaritoProvisorio";
import { CriarCartao } from "../../components/CriarCartao";
import { ImagemQuestao } from "../../components/ImagemQuestao";
import { Kbd } from "../../components/Kbd";
import { RelatarErro } from "../../components/RelatarErro";
import { TemaDoCaso } from "../../components/TemaDoCaso";
import { TextoDiscussao } from "../../components/TextoDiscussao";
import { TextoEnunciado } from "../../components/TextoEnunciado";
import { ACAO_DA_VEZ, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CARTAO_CASO } from "../../lib/estilos";
import type { Questao, RespondidaResumo } from "../../lib/types";
import { AlternativaLinha, type EstadoAlternativa } from "./AlternativaLinha";

const LETRAS = ["A", "B", "C", "D", "E"];

interface Props {
  questao: Questao;
  resposta: RespondidaResumo;
  // Posição do caso revisto na sessão (0 = primeiro) e a do caso da vez.
  indice: number;
  indiceAtual: number;
  onIr: (indice: number | null) => void;
}

// Um caso já respondido da sessão em curso, só para ler: a resposta dada vale, e o
// gabarito e a discussão vêm do lote, sem ida ao servidor (auditoria de 11/12, "não dá
// para voltar ao caso anterior"). ← volta mais um, → ou Enter seguem até o caso da vez.
export function CasoAnterior({ questao: q, resposta: r, indice, indiceAtual, onIr }: Props) {
  const voltarRef = useRef<HTMLButtonElement>(null);
  const proximo = indice + 1 < indiceAtual ? indice + 1 : null;

  // Leitor de tela e teclado: o foco acompanha a troca de caso.
  useEffect(() => {
    voltarRef.current?.focus({ preventScroll: true });
  }, [indice]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const alvo = e.target as HTMLElement | null;
      if (alvo && ["INPUT", "TEXTAREA", "SELECT"].includes(alvo.tagName)) return;
      if (e.key === "ArrowLeft" && indice > 0) {
        e.preventDefault();
        onIr(indice - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onIr(proximo);
      } else if (e.key === "Escape" || (e.key === "Enter" && alvo?.tagName !== "BUTTON")) {
        // Enter num botão focado (Anterior, Seguinte) é o próprio botão.
        e.preventDefault();
        onIr(null);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [indice, proximo, onIr]);

  return (
    <div className="mx-auto max-w-[680px]">
      <div key={indice} className="flex animate-desvanecer flex-col gap-5">
        <div className="flex items-end justify-between gap-6">
          <div className="flex flex-col gap-1">
            <span className="rotulo text-muted">Revendo o caso</span>
            <span className="num-lg">{String(indice + 1).padStart(2, "0")}</span>
          </div>
          {r.correta ? (
            <span className="rotulo rounded-etq bg-t4 px-2 py-1 text-[12px] text-t4-on">Certo</span>
          ) : (
            <span className="rotulo rounded-etq bg-t1 px-2 py-1 text-[12px] text-t1-on">Errado</span>
          )}
        </div>

        <div className={`flex flex-col gap-6 ${CARTAO_CASO} p-6 md:px-11 md:py-9`}>
          <TextoEnunciado texto={q.enunciado} />
          {q.tem_imagem && <ImagemQuestao questaoId={q.id} alt="Imagem do caso" />}

          <div className="flex flex-col gap-2">
            {LETRAS.filter((letra) => letra in q.alternativas).map((letra) => {
              let estado: EstadoAlternativa = "neutra";
              if (letra === q.resposta_correta) estado = "correta";
              else if (letra === r.alternativa) estado = "errada";
              return <AlternativaLinha key={letra} letra={letra} texto={q.alternativas[letra]} estado={estado} disabled />;
            })}
          </div>

          <div className="flex flex-col gap-3 border-t border-line-soft pt-6">
            <span className="rotulo text-muted">Discussão do caso</span>
            <span className="text-subtitulo">
              {/* Sessão salva antes de guardar a alternativa não sabe qual foi. */}
              {r.alternativa && `Você marcou ${r.alternativa}${r.chute ? ", no chute" : ""}. `}
              Resposta correta: {q.resposta_correta}
            </span>
            {q.provas?.some((p) => p.gabarito_preliminar) && <AvisoGabaritoProvisorio />}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <TemaDoCaso tema={q.subtopico} />
              <div className="flex flex-wrap items-center gap-4">
                <CriarCartao questaoId={q.id} respostaCorreta={q.alternativas[q.resposta_correta]} />
                <RelatarErro questaoId={q.id} />
              </div>
            </div>
            {q.explicacao && <TextoDiscussao texto={q.explicacao} />}
          </div>

          <div className={`flex items-center justify-between gap-3 ${ACAO_DA_VEZ}`}>
            {indice > 0 ? (
              <button type="button" onClick={() => onIr(indice - 1)} className={BOTAO_SECUNDARIO} title="Caso anterior (←)">
                <ArrowLeft size={16} strokeWidth={2} aria-hidden="true" />
                <span className="max-sm:sr-only">Anterior</span>
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2 max-sm:flex-1 max-sm:justify-end">
              {proximo !== null && (
                <button type="button" onClick={() => onIr(proximo)} className={BOTAO_SECUNDARIO} title="Caso seguinte (→)">
                  <span className="max-sm:sr-only">Seguinte</span>
                  <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />
                </button>
              )}
              <button ref={voltarRef} type="button" onClick={() => onIr(null)} className={`${BOTAO_PRIMARIO} max-sm:flex-1 sm:pr-2.5`}>
                Voltar ao caso {indiceAtual + 1}
                <Kbd sobreTinta>Enter</Kbd>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
