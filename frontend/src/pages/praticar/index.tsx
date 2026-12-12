import { Undo2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useMe } from "../../lib/auth";
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO } from "../../lib/estilos";
import { enfileirarResposta } from "../../lib/respostasQueue";
import { lerSessao, limparSessao, respostaPendente, type SessaoSalva } from "../../lib/sessaoSalva";
import { guardarUltimoRecorte, lerUltimoRecorte } from "../../lib/ultimoRecorte";
import type { FiltrosPratica, ResumoSessao } from "../../lib/types";
import Configurador from "./Configurador";
import Resumo from "./Resumo";
import Sessao from "./Sessao";

type Fase =
  | { tipo: "config" }
  | { tipo: "sessao"; filtros: FiltrosPratica; nonce: number; salva?: SessaoSalva | null; desfeita?: boolean }
  | { tipo: "resumo"; resumo: ResumoSessao };

// Quanto o "Desfazer" fica na tela depois de Encerrar. Encerrar fica no canto da barra,
// perto do Marcar, e um toque errado fechava a sessão sem volta (auditoria de 11/12).
const DESFAZER_MS = 8000;

// Vindo do Painel ("Praticar 10" de uma área do quadro ou de um tema de "Onde
// você ganha mais pontos") — lido só na primeira montagem (useState lazy), não
// deveria reagir a re-renders posteriores da mesma navegação.
interface EstadoNavegacao {
  areaId?: number;
  especialidadeId?: number;
  subtopicoId?: number;
  tipoPergunta?: string;
  iniciarImediato?: boolean;
  quantidade?: number;
  // Vindo da lista de marcadas, na página de perfil.
  apenasMarcadas?: boolean;
}

export default function Praticar() {
  const location = useLocation();
  const estadoNav = (location.state as EstadoNavegacao | null) ?? null;
  const { data: me } = useMe();
  // Lido uma vez: se ela fechou a aba no meio de uma sessão, é isto que
  // aparece aqui em vez de a sessão simplesmente ter deixado de existir.
  const [salva, setSalva] = useState<SessaoSalva | null>(() => lerSessao());
  const pendente = salva && me && salva.email === me.email ? salva : null;

  const [fase, setFaseBruta] = useState<Fase>(() => {
    if (estadoNav?.iniciarImediato) {
      return {
        tipo: "sessao",
        nonce: Date.now(),
        filtros: {
          area_id: estadoNav.areaId,
          especialidade_id: estadoNav.especialidadeId,
          subtopico_id: estadoNav.subtopicoId,
          tipo_pergunta: estadoNav.tipoPergunta,
          quantidade: estadoNav.quantidade ?? 20,
          apenas_erros: false,
          excluir_respondidas: false,
          apenas_marcadas: estadoNav.apenasMarcadas,
        },
      };
    }
    return { tipo: "config" };
  });
  // A primeira fase já entra com a animação da troca de tela (AppShell); só
  // as trocas seguintes animam aqui, para não somar dois movimentos.
  const [trocouFase, setTrocouFase] = useState(false);

  function setFase(nova: Fase) {
    setFaseBruta(nova);
    setTrocouFase(true);
  }

  const entrada = trocouFase ? "animate-entrar" : "";

  // A sessão encerrada há pouco, como estava, enquanto o "Desfazer" está na tela. A
  // resposta do caso que estava aberto só vai para a fila quando ele some: desfazer
  // depois de ela ir mandaria o mesmo caso de novo ao voltar.
  const [encerrada, setEncerrada] = useState<SessaoSalva | null>(null);
  const encerradaRef = useRef<SessaoSalva | null>(null);
  const confirmarEncerramento = useCallback(() => {
    const s = encerradaRef.current;
    if (!s) return;
    encerradaRef.current = null;
    setEncerrada(null);
    const resposta = respostaPendente(s);
    if (resposta) enfileirarResposta(resposta.payload, resposta.envio);
    limparSessao();
  }, []);

  useEffect(() => {
    if (!encerrada) return;
    const timer = window.setTimeout(confirmarEncerramento, DESFAZER_MS);
    return () => window.clearTimeout(timer);
  }, [encerrada, confirmarEncerramento]);

  // Sair da tela ou fechar a aba encerra de vez, com a resposta gravada.
  useEffect(() => {
    window.addEventListener("pagehide", confirmarEncerramento);
    return () => {
      window.removeEventListener("pagehide", confirmarEncerramento);
      confirmarEncerramento();
    };
  }, [confirmarEncerramento]);

  function desfazerEncerramento() {
    const s = encerradaRef.current;
    if (!s) return;
    encerradaRef.current = null;
    setEncerrada(null);
    setFase({ tipo: "sessao", filtros: s.filtros, nonce: s.salvoEm, salva: s, desfeita: true });
  }

  // Ctrl+Z, como na Revisão.
  useEffect(() => {
    if (!encerrada) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        desfazerEncerramento();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encerrada]);

  // O recorte da última sessão já vem marcado; vindo do Painel com uma área, vale a área.
  const ultimoRecorte = me && estadoNav?.areaId === undefined ? lerUltimoRecorte(me.email) : null;

  // Ela já viu o gabarito do caso que estava aberto: a resposta conta, mesmo sem retomar.
  function encerrarPendente() {
    if (!pendente) return;
    const resposta = respostaPendente(pendente);
    if (resposta) enfileirarResposta(resposta.payload, resposta.envio);
    limparSessao();
    setSalva(null);
  }

  if (fase.tipo === "config") {
    return (
      <div key="config" className={`flex flex-col gap-5 ${entrada}`}>
        {pendente && (
          <div className="flex flex-col gap-3 rounded-card border border-line bg-surface px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-corpo text-ink-2">
              Você parou no caso {pendente.idx + 1} de {pendente.questoes.length} de uma sessão anterior.
            </p>
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                className={BOTAO_PRIMARIO}
                onClick={() => {
                  setFase({ tipo: "sessao", filtros: pendente.filtros, nonce: pendente.salvoEm, salva: pendente });
                  setSalva(null);
                }}
              >
                Retomar
              </button>
              <button
                type="button"
                className={BOTAO_SECUNDARIO}
                onClick={encerrarPendente}
              >
                Descartar
              </button>
            </div>
          </div>
        )}
        <Configurador
          // Remonta quando a conta chega, para o último recorte entrar nos filtros.
          key={me?.email ?? ""}
          areaInicial={estadoNav?.areaId}
          recorteInicial={ultimoRecorte}
          onIniciar={(filtros) => {
            encerrarPendente();
            if (me) guardarUltimoRecorte(me.email, filtros);
            setFase({ tipo: "sessao", filtros, nonce: Date.now() });
          }}
        />
      </div>
    );
  }

  if (fase.tipo === "sessao") {
    return (
      <Sessao
        filtros={fase.filtros}
        nonce={fase.nonce}
        salva={fase.salva}
        desfeita={fase.desfeita}
        email={me?.email}
        onFinalizar={(resumo) => setFase({ tipo: "resumo", resumo })}
        onEncerrar={(resumo, retomada) => {
          encerradaRef.current = retomada;
          setEncerrada(retomada);
          setFase({ tipo: "resumo", resumo });
        }}
        onVoltar={() => setFase({ tipo: "config" })}
      />
    );
  }

  return (
    <div key="resumo" className={entrada}>
      <Resumo
        resumo={fase.resumo}
        onNovaSessao={() => {
          confirmarEncerramento();
          setFase({ tipo: "config" });
        }}
      />
      {encerrada && (
        // Acima da pílula de abas no celular (e da área segura), como o rodapé do Configurador.
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem_+_env(safe-area-inset-bottom))] z-30 flex justify-center px-4 sm:bottom-8">
          <div
            role="status"
            className="pointer-events-auto flex animate-surgir items-center gap-4 rounded-card bg-ink py-2 pl-4 pr-2 text-onink shadow-cartao"
          >
            <span className="text-[14.5px]">
              Sessão encerrada no caso {encerrada.idx + 1} de {encerrada.questoes.length}.
            </span>
            <button
              type="button"
              onClick={desfazerEncerramento}
              title="Voltar à sessão (Ctrl+Z)"
              className="flex h-9 items-center gap-1.5 rounded-btn px-3 text-[14.5px] font-semibold text-onink transition duration-hover hover:opacity-80 active:scale-[0.97]"
            >
              <Undo2 size={15} strokeWidth={2} aria-hidden="true" />
              Desfazer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
