import { ChevronDown } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useRevelaAoCarregar } from "../../lib/movimento";
import { useNavigate } from "react-router-dom";
import { EstadoFalha } from "../../components/EstadoFalha";
import { EstadoVazio } from "../../components/EstadoVazio";
import { RelatoResolvidoAviso } from "../../components/RelatoResolvidoAviso";
import { useMe } from "../../lib/auth";
import { useCelular } from "../../lib/travaRolagem";
import { usePainel } from "../../lib/painel";
import { VOLUME_CONFIAVEL } from "../../lib/triagem";
import type { PrioridadeEstudo } from "../../lib/types";
import { Cabecalho } from "./Cabecalho";
import { CondutaHoje } from "./CondutaHoje";
import { ConvitePlano } from "./ConvitePlano";
import { EvolucaoMemoria } from "./EvolucaoMemoria";
import { EvolucaoTriagem } from "./EvolucaoTriagem";
import { FaixaProgresso } from "./FaixaProgresso";
import { NotaProjetada } from "./NotaProjetada";
import { PorTipoPergunta } from "./PorTipoPergunta";
import { PrevisaoSemana } from "./PrevisaoSemana";
import { PrioridadesEstudo } from "./PrioridadesEstudo";
import { ProgressoSemana } from "./ProgressoSemana";
import { QuadroTriagem } from "./QuadroTriagem";
import { CARTAO } from "../../lib/estilos";

const CHAVE_EVOLUCAO = "residencia-med:painel-evolucao-aberta";
const CHAVE_CASCATA = "residencia-med:painel-cascata-dia";

// O dia no fuso do aparelho: "primeira abertura do dia" é o dia de quem estuda.
function hoje() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// A cascata de entrada roda só na primeira abertura do dia. A decisão é tomada
// uma vez por visita (no primeiro render) e o dia só é gravado depois que o
// Painel aparece com dados, para o esqueleto não gastar a cascata do dia. Sem
// armazenamento (aba privada), anima sempre, como antes.
function useCascataDoDia(pronto: boolean) {
  const [cascata] = useState(() => {
    try {
      return localStorage.getItem(CHAVE_CASCATA) !== hoje();
    } catch {
      return true;
    }
  });
  useEffect(() => {
    if (!pronto || !cascata) return;
    try {
      localStorage.setItem(CHAVE_CASCATA, hoje());
    } catch {
      // Sem armazenamento: só anima de novo na próxima visita.
    }
  }, [pronto, cascata]);
  return cascata;
}

function evolucaoAberta() {
  try {
    return localStorage.getItem(CHAVE_EVOLUCAO) === "1";
  } catch {
    return false;
  }
}

// Os gráficos de acompanhamento ficam recolhidos por padrão: o Painel abre no
// que fazer hoje e no diagnóstico, e a evolução é para quando ela quiser olhar.
// Quem abre uma vez encontra aberta da próxima (preferência do aparelho, por
// isso `localStorage`). Fechada, nada lá dentro é desenhado.
function SecaoEvolucao({ children }: { children: ReactNode }) {
  const [aberta, setAberta] = useState(evolucaoAberta);
  // Aberta por um toque nesta visita: anima mesmo fora da primeira do dia.
  const [abriuAgora, setAbriuAgora] = useState(false);

  function alternar() {
    const nova = !aberta;
    setAberta(nova);
    setAbriuAgora(nova);
    try {
      localStorage.setItem(CHAVE_EVOLUCAO, nova ? "1" : "0");
    } catch {
      // Sem armazenamento (aba privada): só não lembra na próxima visita.
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <button
        type="button"
        onClick={alternar}
        aria-expanded={aberta}
        className={`flex items-center justify-between gap-4 ${CARTAO} px-5 py-4 text-left transition duration-hover ease-brand hover:shadow-caso dark:hover:border-muted sm:px-6`}
      >
        <span className="flex flex-col gap-1">
          <span className="rotulo text-muted">Evolução</span>
        </span>
        <ChevronDown
          size={20}
          strokeWidth={2}
          className={`shrink-0 text-muted transition-transform duration-toggle ease-suave ${aberta ? "rotate-180" : ""}`}
        />
      </button>
      {aberta && (
        <div className="flex animate-entrar flex-col gap-3" data-entrada={abriuAgora ? "viva" : undefined}>
          {children}
        </div>
      )}
    </section>
  );
}

export default function Painel() {
  const { data, isLoading, isPaused, refetch } = usePainel();
  const { data: me } = useMe();
  const navigate = useNavigate();
  const celular = useCelular();
  const cascata = useCascataDoDia(!!data && data.totais.respostas > 0);
  const revela = useRevelaAoCarregar(isLoading);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-7">
        <div className="h-[150px] esqueleto rounded-card" />
        <div className="h-[200px] esqueleto rounded-card" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-[300px] esqueleto rounded-card" />
          ))}
        </div>
      </div>
    );
  }

  // Sem `data` depois do skeleton só pode ser falha — e falha não é "você ainda
  // não praticou", que é o pior jeito de errar com quem tem histórico. A ordem
  // importa: com dado em cache a tela segue, mesmo que o refetch tenha falhado
  // (mesma regra do RequireAuth).
  if (!data) {
    return (
      <EstadoFalha
        mensagem="Não deu para carregar a sua triagem."
        pausado={isPaused}
        onTentarDeNovo={() => refetch()}
      />
    );
  }

  if (data.totais.respostas === 0) {
    return (
      <EstadoVazio
        mensagem="Responda alguns casos para ver a sua triagem."
        cta={{ label: "Praticar agora", onClick: () => navigate("/praticar") }}
      />
    );
  }

  const praticarTema = (t: Pick<PrioridadeEstudo, "area_id" | "especialidade_id" | "subtopico_id">, quantidade: number) =>
    navigate("/praticar", {
      state: {
        areaId: t.area_id,
        especialidadeId: t.especialidade_id,
        subtopicoId: t.subtopico_id,
        iniciarImediato: true,
        quantidade,
      },
    });

  const faixaProgresso = me?.progresso ? <FaixaProgresso me={me} bonus={data.bonus_do_dia} /> : null;

  return (
    <div className={`flex flex-col gap-7 ${revela}`} data-entrada={cascata ? undefined : "quieta"}>
      {/* O aviso é notícia, aparece uma vez: entra animado em qualquer visita. */}
      <div className="contents" data-entrada="viva">
        <RelatoResolvidoAviso />
      </div>
      <Cabecalho
        totais={data.totais}
        porArea={data.por_area}
        respondidasHoje={data.respondidas_hoje}
        provaAlvo={me?.prova_alvo ?? null}
      />
      {/* Diagnóstico e conduta, nessa ordem: o título diz onde está a lacuna,
          e logo abaixo vem o que fazer hoje (DESIGN_TRIAGEM.md §6). */}
      <CondutaHoje
        revisao={data.revisao}
        cartoesHoje={me?.cartoes_hoje ?? 0}
        prioridade={data.prioridades[0]}
        onRevisar={() => navigate("/revisao", { state: { comecar: true } })}
        onEstudarCartoes={() => navigate("/baralhos?estudar=tudo")}
        onPraticar={praticarTema}
      />
      {!celular && faixaProgresso}
      <QuadroTriagem
        areas={data.por_area}
        onAbrir={(areaId) => navigate("/praticar", { state: { areaId } })}
        onPraticar={(areaId) => navigate("/praticar", { state: { areaId, iniciarImediato: true, quantidade: 10 } })}
      />
      {/* No celular a tela cabe pouco: antes da dobra, só o diagnóstico, a
          Conduta de hoje e a triagem. A faixa de nível desce para logo depois
          do quadro. Muda a ordem no DOM, e não só na tela (order do CSS),
          para o leitor de tela e o Tab seguirem o que se vê. */}
      {celular && faixaProgresso}
      {/* Entram depois do quadro, que chega em cascata. */}
      {data.conduta_mais === false && (
        <div className="animate-entrar" style={{ animationDelay: "260ms" }}>
          <ConvitePlano />
        </div>
      )}
      {data.nota_projetada && data.nota_projetada.respondidas >= VOLUME_CONFIAVEL && (
        <div className="animate-entrar" style={{ animationDelay: "260ms" }}>
          <NotaProjetada
            nota={data.nota_projetada}
            simulados={data.simulados_oficiais}
            corte={data.corte_revalida}
            onFazerProva={() => navigate("/simulado")}
          />
        </div>
      )}
      {data.prioridades.length > 0 && (
        <div className="animate-entrar" style={{ animationDelay: "300ms" }}>
          <PrioridadesEstudo prioridades={data.prioridades} onPraticar={praticarTema} />
        </div>
      )}
      {data.semana.novas > 0 && (
        <div className="animate-entrar" style={{ animationDelay: "340ms" }}>
          <ProgressoSemana semana={data.semana} onPraticar={praticarTema} />
        </div>
      )}
      <div className="animate-entrar" style={{ animationDelay: "380ms" }}>
        <SecaoEvolucao>
          {data.por_tipo.some((t) => t.total > 0) && (
            <PorTipoPergunta
              tipos={data.por_tipo}
              onPraticar={(tipo) =>
                navigate("/praticar", { state: { tipoPergunta: tipo, iniciarImediato: true, quantidade: 10 } })
              }
            />
          )}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
            <div className={`flex flex-col gap-4 ${CARTAO} p-6`}>
              <span className="rotulo text-muted">Revisões dos próximos 7 dias</span>
              <PrevisaoSemana dias={data.revisao.proximos_dias} meta={data.revisao.meta} />
            </div>
            <EvolucaoTriagem evolucao={data.evolucao_14_dias} />
          </div>
          <EvolucaoMemoria memoria={data.memoria} />
        </SecaoEvolucao>
      </div>
    </div>
  );
}
