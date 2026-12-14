import { ArrowRight, BadgeCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { AvisoGabaritoProvisorio } from "../components/AvisoGabaritoProvisorio";
import { EstadoFalha } from "../components/EstadoFalha";
import { IrParaAlternativas } from "../components/IrParaAlternativas";
import { Kbd } from "../components/Kbd";
import { Simbolo } from "../components/shell/Marca";
import { TemaDoCaso } from "../components/TemaDoCaso";
import { TextoDiscussao } from "../components/TextoDiscussao";
import { TextoEnunciado } from "../components/TextoEnunciado";
import { ApiError } from "../lib/api";
import { useMe } from "../lib/auth";
import { ACAO_DA_VEZ, BOTAO_DESTAQUE, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CARTAO_CASO } from "../lib/estilos";
import { rolarParaTopo, useRolou } from "../lib/movimento";
import { buscarCasoVisitante, guardarVisto, type CasoVisitante } from "../lib/publico";
import { seloDasProvas } from "../lib/simulados";
import { AlternativaLinha, type EstadoAlternativa } from "./praticar/AlternativaLinha";

// `/experimentar`: casos de provas oficiais para quem ainda não tem conta
// (pedido do usuário em 2026-12-07). O mesmo cartão do Praticar, sem o que
// depende da conta (marcar, chute, XP, cartões, relatar erro, percentual dos
// outros alunos). Quem tem sessão vai direto ao Praticar.

const LETRAS = ["A", "B", "C", "D", "E"];
const TITULO = "Responda uma questão do Revalida e do ENAMED, sem cadastro — Conduta";

type Estado =
  | { fase: "carregando" }
  | { fase: "caso"; caso: CasoVisitante }
  | { fase: "esgotado"; mensagem: string }
  | { fase: "falha" };

export default function Experimentar() {
  const { data: me } = useMe();
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" });
  const [selecionada, setSelecionada] = useState<string | null>(null);
  const [confirmado, setConfirmado] = useState(false);
  const [placar, setPlacar] = useState({ certos: 0, feitos: 0 });
  const [avancou, setAvancou] = useState(false);
  const rolou = useRolou();
  const alternativasRef = useRef<HTMLDivElement>(null);
  // `?q=<id>`: veio da página pública de uma questão (`/provas/<prova>/<n>/`)
  // e quer responder aquela. Vale só para o primeiro caso; os próximos são sorteados.
  const [params] = useSearchParams();
  const pedida = Number(params.get("q")) || undefined;

  useEffect(() => {
    const antes = document.title;
    document.title = TITULO;
    return () => {
      document.title = antes;
    };
  }, []);

  const carregar = useCallback(async (questao?: number) => {
    setEstado({ fase: "carregando" });
    setSelecionada(null);
    setConfirmado(false);
    try {
      setEstado({ fase: "caso", caso: await buscarCasoVisitante(questao) });
    } catch (e) {
      // 429: a cota de hoje acabou. A frase vem do servidor, que sabe o teto.
      if (e instanceof ApiError && e.status === 429) setEstado({ fase: "esgotado", mensagem: e.message });
      else setEstado({ fase: "falha" });
    }
  }, []);

  useEffect(() => {
    void carregar(pedida);
    // Só na entrada: trocar o `?q=` depois não recarrega o caso da tela.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carregar]);

  const caso = estado.fase === "caso" ? estado.caso : null;
  const questao = caso?.questao;
  const correta = questao ? selecionada === questao.resposta_correta : false;
  const ultimo = caso ? caso.restantes === 0 : false;

  function confirmar() {
    if (!questao || !selecionada || confirmado) return;
    setConfirmado(true);
    guardarVisto(questao.id);
    setPlacar((p) => ({ certos: p.certos + (selecionada === questao.resposta_correta ? 1 : 0), feitos: p.feitos + 1 }));
  }

  function proximo() {
    if (!confirmado) return;
    setAvancou(true);
    rolarParaTopo();
    if (ultimo) {
      setEstado({ fase: "esgotado", mensagem: "" });
      return;
    }
    void carregar();
  }

  // As mesmas teclas do Praticar: A–E escolhe, Enter confirma e avança.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || !questao) return;
      const letra = e.key.length === 1 ? e.key.toUpperCase() : "";
      if (!confirmado && LETRAS.includes(letra) && letra in questao.alternativas) {
        setSelecionada(letra);
      } else if (e.key === "Enter" && !confirmado && selecionada) {
        e.preventDefault();
        confirmar();
      } else if ((e.key === "Enter" || e.key === "ArrowRight") && confirmado) {
        e.preventDefault();
        proximo();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questao, selecionada, confirmado, ultimo]);

  if (me) return <Navigate to="/praticar" replace />;

  return (
    <div className="min-h-dvh bg-ground text-ink">
      <link rel="canonical" href="https://qualaconduta.com.br/experimentar" />
      {/* O topo da página inicial: vidro, e a sombra só depois que a página rola. */}
      <header className="vidro-topo top-0 z-30" data-rolou={rolou || undefined}>
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between px-4 md:px-10">
          <Link to="/" className="flex items-center gap-2.5" aria-label="Conduta, página inicial">
            <Simbolo />
            <span className="marca-texto">Conduta</span>
          </Link>
          <nav className="flex items-center gap-1.5 sm:gap-2" aria-label="Acesso">
            <Link
              to="/login"
              className="rounded-btn px-3 py-2 text-[15px] font-medium text-ink-2 transition-colors duration-hover ease-brand hover:bg-line-soft hover:text-ink"
            >
              Entrar
            </Link>
            <Link to="/login?criar" className={`${BOTAO_DESTAQUE} h-10 px-4`}>
              Criar conta grátis
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[680px] px-4 pb-16 pt-4 md:pt-8">
        {estado.fase === "carregando" && (
          <div className="flex flex-col gap-5" aria-busy="true">
            <div className="h-[56px] w-48 animate-pulse rounded-card bg-line-soft" />
            <div className="h-[460px] animate-pulse rounded-caso bg-line-soft" />
          </div>
        )}

        {estado.fase === "falha" && (
          <div className="animate-entrar">
            <EstadoFalha mensagem="Não deu para trazer o caso." onTentarDeNovo={() => void carregar(pedida)} />
          </div>
        )}

        {estado.fase === "esgotado" && <Fim placar={placar} mensagem={estado.mensagem} />}

        {caso && questao && (
          <div
            key={questao.id}
            className={`flex flex-col gap-5 ${avancou ? "animate-entrar-frente" : "animate-desvanecer"}`}
          >
            <div className="flex items-end justify-between gap-6">
              <div className="flex flex-col gap-1">
                <span className="rotulo text-muted">Sem cadastro</span>
                <span className="text-[15px] font-semibold tabular-nums">
                  Caso {caso.teto - caso.restantes} de {caso.teto} grátis hoje
                </span>
              </div>
              <div className="flex min-w-0 flex-col items-end gap-1.5 text-right">
                <span className="text-[15px] font-semibold">
                  {[questao.area, questao.especialidade].filter(Boolean).join(" · ")}
                </span>
                <span className="text-apoio text-muted">
                  <BadgeCheck size={16} strokeWidth={2} className="mr-1.5 inline-block align-[-3px] text-t4" />
                  Prova oficial · {seloDasProvas(questao)}
                </span>
              </div>
            </div>

            <div className={`flex flex-col gap-6 ${CARTAO_CASO} p-6 md:px-11 md:py-9`}>
              <TextoEnunciado texto={questao.enunciado} />

              <div ref={alternativasRef} className="flex scroll-mt-24 flex-col gap-2">
                {LETRAS.filter((l) => l in questao.alternativas).map((letra) => {
                  let estadoAlt: EstadoAlternativa = "normal";
                  if (!confirmado) estadoAlt = letra === selecionada ? "selecionada" : "normal";
                  else if (letra === questao.resposta_correta) estadoAlt = "correta";
                  else if (letra === selecionada) estadoAlt = "errada";
                  else estadoAlt = "neutra";
                  return (
                    <AlternativaLinha
                      key={letra}
                      letra={letra}
                      texto={questao.alternativas[letra]}
                      estado={estadoAlt}
                      disabled={confirmado}
                      onClick={() => setSelecionada(letra)}
                    />
                  );
                })}
              </div>

              <IrParaAlternativas alvo={alternativasRef} ativo={!confirmado} />
              {!confirmado ? (
                <div className={`flex items-center justify-between gap-4 ${ACAO_DA_VEZ}`}>
                  <span className="hidden items-center gap-1.5 text-apoio text-muted sm:flex">
                    <Kbd>A–E</Kbd>selecionar
                  </span>
                  <button
                    type="button"
                    onClick={confirmar}
                    disabled={!selecionada}
                    className={`${BOTAO_PRIMARIO} ml-auto max-sm:flex-1 sm:pr-2.5`}
                  >
                    Confirmar resposta
                    <Kbd sobreTinta>Enter</Kbd>
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex animate-entrar flex-col gap-3 border-t border-line-soft pt-6">
                    <span className="rotulo text-muted">Discussão do caso</span>
                    <span className="text-subtitulo">
                      {correta ? "Você acertou. " : ""}Resposta correta: {questao.resposta_correta}
                    </span>
                    {questao.provas?.some((p) => p.gabarito_preliminar) && <AvisoGabaritoProvisorio />}
                    <TemaDoCaso tema={questao.subtopico} />
                    {questao.explicacao && <TextoDiscussao texto={questao.explicacao} />}
                  </div>

                  <Convite />

                  <div
                    className={`flex animate-entrar items-center justify-end ${ACAO_DA_VEZ}`}
                    style={{ animationDelay: "90ms" }}
                  >
                    <button type="button" onClick={proximo} className={`${BOTAO_PRIMARIO} max-sm:flex-1 sm:pr-2.5`}>
                      {ultimo ? "Ver meu resultado" : "Próximo caso"}
                      <Kbd sobreTinta>Enter</Kbd>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

// Depois de cada discussão, uma linha só: o que a conta dá a mais. Sem
// interromper o caso, que é o que ela veio ver.
function Convite() {
  return (
    <p className="animate-entrar rounded-card border border-line-soft bg-ground px-4 py-3 text-apoio text-ink-2">
      Com uma conta grátis, cada caso que você responde volta na revisão espaçada e entra no painel que mostra onde
      você perde pontos.{" "}
      <Link to="/login?criar" className="font-semibold text-ink underline underline-offset-2">
        Criar conta
      </Link>
    </p>
  );
}

function Fim({ placar, mensagem }: { placar: { certos: number; feitos: number }; mensagem: string }) {
  return (
    <section className={`flex animate-entrar flex-col items-start gap-5 ${CARTAO_CASO} p-6 md:p-10`}>
      {placar.feitos > 0 ? (
        <>
          <span className="rotulo text-muted">Seu resultado hoje</span>
          <span className="num-lg tabular-nums">
            {placar.certos} de {placar.feitos}
          </span>
          <h1 className="text-[26px] font-extrabold leading-[1.1] tracking-[-0.015em] md:text-[32px]">
            Os casos grátis de hoje acabaram
          </h1>
        </>
      ) : (
        <h1 className="text-[26px] font-extrabold leading-[1.1] tracking-[-0.015em] md:text-[32px]">
          {(mensagem || "Os casos grátis de hoje acabaram").replace(/\.$/, "")}
        </h1>
      )}
      <p className="max-w-[34rem] text-[17px] leading-[1.6] text-ink-2">
        Crie sua conta grátis para continuar agora: as provas inteiras, simulados no tempo da prova e um painel que
        mostra onde você perde pontos. Ou volte amanhã para mais casos sem cadastro.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link to="/login?criar" className={BOTAO_DESTAQUE}>
          Criar conta grátis
          <ArrowRight size={18} strokeWidth={2} aria-hidden="true" />
        </Link>
        <Link to="/" className={BOTAO_SECUNDARIO}>
          Voltar ao início
        </Link>
      </div>
    </section>
  );
}
