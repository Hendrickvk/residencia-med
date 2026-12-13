import { useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, ChevronLeft, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { EstadoFalha } from "../../components/EstadoFalha";
import { TextoEnunciado } from "../../components/TextoEnunciado";
import { EstadoVazio } from "../../components/EstadoVazio";
import { Kbd } from "../../components/Kbd";
import { TemaDoCaso } from "../../components/TemaDoCaso";
import { AvisoGabaritoProvisorio } from "../../components/AvisoGabaritoProvisorio";
import { ImagemQuestao } from "../../components/ImagemQuestao";
import { CriarCartao } from "../../components/CriarCartao";
import { RelatarErro } from "../../components/RelatarErro";
import { TextoDiscussao } from "../../components/TextoDiscussao";
import { ACAO_DA_VEZ, BOTAO_PRIMARIO, CARTAO_CASO, PRESSAO } from "../../lib/estilos";
import { BarraFoco } from "../../lib/foco";
import { zerarGanhos } from "../../lib/ganhos";
import { rolarParaTopo } from "../../lib/movimento";
import { estimarDuracao, formatarPrazo } from "../../lib/prazo";
import { cancelarGravacao, enfileirarGravacao, liberarGravacao } from "../../lib/respostasQueue";
import { useLevaRevisao } from "../../lib/revisao";
import { seloDasProvas } from "../../lib/simulados";
import type { AvaliacaoRevisao, QuestaoRevisao } from "../../lib/types";
import { AlternativaLinha, type EstadoAlternativa } from "../praticar/AlternativaLinha";
import { useCronometro } from "../praticar/useCronometro";
import EntradaRevisao from "./EntradaRevisao";
import ResumoRevisao, { type AvaliacaoSessao } from "./ResumoRevisao";

// Índice de JS Date.getDay() (0=domingo), diferente do weekday() do Python
// que o app.py original usava (0=segunda) — cuidado se algum dia comparar.
const NOME_DIA_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const LETRAS = ["A", "B", "C", "D", "E"];

// Lote de "Revisar mais" depois da meta cumprida: pequeno, e só se o aluno pedir.
const LOTE_EXTRA = 10;

// DESIGN_TRIAGEM.md §6: depois de acertar, o aluno diz como foi lembrar. O
// prazo de cada botão vem do servidor (repeticao_espacada.prever_prazos) —
// nunca escrito fixo aqui.
const NOTAS_ACERTO = [
  { nota: 3, chave: "3", label: "Com esforço", tecla: "1", cor: "bg-t2" },
  { nota: 4, chave: "4", label: "Lembrei", tecla: "2", cor: "bg-t4" },
  { nota: 5, chave: "5", label: "Fácil", tecla: "3", cor: "bg-t5" },
] as const;

// Quanto a última nota espera antes de ir para o servidor: é a janela do "Desfazer". A
// próxima nota, o fim da fila ou sair da tela mandam antes.
const SEGURAR_NOTA_MS = 20_000;

// O caso que um erro pôs de volta adiante sabe de qual nota veio: os prazos dele chegam
// com a resposta do servidor.
type CasoNaFila = QuestaoRevisao & { reinseridoPor?: string };

// Onde a tela estava antes da nota, para "Desfazer" voltar a ela sem ida ao servidor.
interface UltimaNota {
  envio: string;
  gravacao: Promise<unknown>;
  antes: { idx: number; selecionada: string; tempoMs: number };
}

export default function Revisao() {
  // 0 = só o que cabe na meta de hoje; LOTE_EXTRA depois de "Revisar mais".
  const [extra, setExtra] = useState(0);
  const { data, isLoading, isPaused, refetch } = useLevaRevisao(extra);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  // A fila da rodada em andamento (tudo, uma rodada curta ou uma área), escolhida na
  // entrada. Um erro reinsere o caso mais adiante nela. `null`: a entrada está na tela.
  const [filaSessao, setFilaSessao] = useState<CasoNaFila[] | null>(null);
  // O que falta fora da rodada. `null` até a primeira rodada: aí é a fila do servidor.
  const [resto, setResto] = useState<CasoNaFila[] | null>(null);
  // Saiu de uma rodada pelo "Revisão" da barra, antes do fim.
  const [pausou, setPausou] = useState(false);
  // A área escolhida na entrada, para a barra lembrar o recorte da rodada.
  const [areaDaRodada, setAreaDaRodada] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [selecionada, setSelecionada] = useState<string | null>(null);
  const [confirmado, setConfirmado] = useState(false);
  // O primeiro caso só esmaece; os seguintes deslizam, como no Praticar.
  const [avancou, setAvancou] = useState(false);
  const [avaliacoes, setAvaliacoes] = useState<AvaliacaoSessao[]>([]);
  const { tempoDecorridoMs } = useCronometro(idx);
  // Nota que o servidor recusou de vez (cota, caso arquivado). Erro de rede não aparece
  // aqui: a fila tenta de novo e, se demorar, o aviso de envio pendente aparece sozinho.
  const [notaRecusada, setNotaRecusada] = useState<string | null>(null);
  const ultima = useRef<UltimaNota | null>(null);
  const [podeDesfazer, setPodeDesfazer] = useState(false);
  // Tempo já gasto no caso antes de um "Desfazer": o cronômetro recomeça, a conta não.
  const tempoAntes = useRef(0);
  const montado = useRef(true);

  const fila: CasoNaFila[] = filaSessao ?? [];
  // O que a entrada mostra: o que falta hoje, fora da rodada.
  const pendentes: CasoNaFila[] = resto ?? data?.fila ?? [];
  const restantes = Math.max(fila.length - idx, 0);
  const q = fila[idx];
  const acertou = q ? selecionada === q.resposta_correta : false;
  const xpDoCaso = q?.recompensa?.[acertou ? "certo" : "errado"] ?? 0;

  // A contagem da aba e do Painel vem do servidor: atualiza ao sair da Revisão.
  useEffect(() => {
    zerarGanhos();
    montado.current = true;
    return () => {
      montado.current = false;
      // Sair manda a nota segurada; o Painel se atualiza quando ela gravar.
      soltarUltima();
      void queryClient.invalidateQueries({ queryKey: ["painel"] });
    };
  }, [queryClient]);

  // Fechar a aba também: o que estava segurado já está guardado e vai na próxima vez
  // que o app abrir, mas assim costuma ir agora.
  useEffect(() => {
    window.addEventListener("pagehide", soltarUltima);
    return () => window.removeEventListener("pagehide", soltarUltima);
  }, []);

  // Fim da rodada: volta para a entrada (ou para o resumo, se acabou o dia), e o
  // resumo conta com a última nota gravada.
  useEffect(() => {
    if (q) return;
    soltarUltima();
    if (filaSessao) {
      setFilaSessao(null);
      setIdx(0);
      setPausou(false);
      rolarParaTopo();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  // Vindo do "Revisar" do Painel, a pessoa já escolheu começar: entra direto na fila.
  const comecarDireto = useRef((location.state as { comecar?: boolean } | null)?.comecar === true);
  useEffect(() => {
    if (!comecarDireto.current || !data?.fila.length) return;
    comecarDireto.current = false;
    comecar(data.fila);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  function comecar(casos: CasoNaFila[]) {
    const escolhidos = new Set(casos);
    setResto(pendentes.filter((c) => !escolhidos.has(c)));
    setFilaSessao(casos);
    setIdx(0);
    limparCaso();
    setPausou(false);
    setAvancou(false);
    rolarParaTopo();
  }

  // "Revisão" na barra: volta para a entrada. O que a rodada não chegou a mostrar (e o
  // caso errado que ia voltar) passa para a frente do que falta; a nota segurada vai.
  function pausar() {
    soltarUltima();
    setResto([...fila.slice(idx), ...pendentes]);
    setFilaSessao(null);
    setIdx(0);
    limparCaso();
    setPausou(true);
    rolarParaTopo();
  }

  function soltarUltima() {
    const u = ultima.current;
    ultima.current = null;
    setPodeDesfazer(false);
    if (!u) return null;
    liberarGravacao(u.envio);
    return u.gravacao;
  }

  // Some com o botão quando a janela passa; quem clica no limite ainda é atendido se a
  // nota não saiu (`cancelarGravacao` é quem decide).
  useEffect(() => {
    if (!podeDesfazer) return;
    const timer = setTimeout(() => setPodeDesfazer(false), SEGURAR_NOTA_MS);
    return () => clearTimeout(timer);
  }, [podeDesfazer, idx]);

  function limparCaso() {
    setSelecionada(null);
    setConfirmado(false);
    tempoAntes.current = 0;
  }

  function reiniciarSessao() {
    setIdx(0);
    limparCaso();
    setFilaSessao(null);
    setResto(null);
    setPausou(false);
    setAvaliacoes([]);
    setAvancou(true);
    rolarParaTopo();
    zerarGanhos();
    void queryClient.invalidateQueries({ queryKey: ["painel"] });
  }

  // A fila nova vem do servidor: espera a última nota gravar, senão o caso que ela
  // acabou de avaliar voltaria nela. Sem conexão a espera não trava a tela.
  async function esperarUltima() {
    const gravacao = soltarUltima();
    if (!gravacao) return;
    await Promise.race([gravacao.catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
  }

  async function recomecar() {
    await esperarUltima();
    reiniciarSessao();
    void refetch();
  }

  async function revisarMais() {
    await esperarUltima();
    reiniciarSessao();
    // Mudar `extra` já busca a fila nova; se já era o lote extra, busca de novo.
    if (extra === LOTE_EXTRA) void refetch();
    else setExtra(LOTE_EXTRA);
  }

  // A tela não espera o servidor, como no Praticar: a nota vai pela fila e o caso
  // seguinte entra na hora. O que só o servidor sabe (recuperado, consolidado, os prazos
  // de um caso errado que volta adiante) chega depois e entra no lugar.
  function avaliar(nota: number) {
    if (!q || !selecionada || !confirmado) return;
    const certa = selecionada === q.resposta_correta;
    const qualidade = certa ? nota : 1;
    // Tempo do caso inteiro (ler, responder, ler a discussão), como no Praticar:
    // é o que alimenta a estimativa de duração da revisão.
    const tempoMs = tempoAntes.current + tempoDecorridoMs();
    // Só a última nota pode ser desfeita: a anterior vai agora.
    soltarUltima();
    setNotaRecusada(null);
    const envio = crypto.randomUUID();
    const gravacao = enfileirarGravacao<AvaliacaoRevisao>(
      `/revisao/${q.id}/avaliar`,
      { qualidade, alternativa: selecionada, tempo_ms: tempoMs },
      { envio, invalidar: [["painel"]], segurarMs: SEGURAR_NOTA_MS },
    );
    ultima.current = {
      envio,
      gravacao,
      antes: { idx, selecionada, tempoMs },
    };
    setPodeDesfazer(true);
    gravacao.then(
      (resultado) => {
        if (!montado.current) return;
        setAvaliacoes((lista) =>
          lista.map((a) =>
            a.envio === envio ? { ...a, recuperado: resultado.recuperado, consolidou: resultado.consolidou } : a,
          ),
        );
        // Reenvio já gravado volta sem prazos, e os do caso servem até a tela recarregar.
        if (!certa && resultado.prazos) {
          const prazos = resultado.prazos;
          const comPrazos = (lista: CasoNaFila[] | null) =>
            lista?.map((c) => (c.reinseridoPor === envio ? { ...c, prazos } : c)) ?? lista;
          setFilaSessao(comPrazos);
          setResto(comPrazos);
        }
      },
      (erro) => {
        if (!montado.current) return;
        // Não gravou: não conta no resumo.
        setAvaliacoes((lista) => lista.filter((a) => a.envio !== envio));
        setNotaRecusada(
          erro instanceof Error && erro.message
            ? `Não deu para salvar a nota de um caso: ${erro.message}`
            : "Não deu para salvar a nota de um caso.",
        );
      },
    );
    setAvaliacoes((anteriores) => [
      ...anteriores,
      {
        id: q.id,
        envio,
        correta: certa,
        qualidade,
        primeira: !anteriores.some((a) => a.id === q.id),
        recuperado: false,
        consolidou: false,
      },
    ]);
    if (!certa) {
      // O servidor já agenda de verdade para 10 minutos, mas a fila que o
      // cliente buscou não saberia disso sozinha: sem reinserir, o caso sumia
      // da sessão. Volta sem o +XP (a mesma questão só paga uma vez por dia), e com os
      // prazos recalculados a partir do erro assim que o servidor responder.
      const copia = [...fila];
      copia.splice(Math.min(idx + 4, copia.length), 0, { ...q, recompensa: null, reinseridoPor: envio });
      setFilaSessao(copia);
    }
    setIdx((i) => i + 1);
    limparCaso();
    setAvancou(true);
    rolarParaTopo();
  }

  // Volta ao caso de antes, com a resposta confirmada e a discussão aberta, para dar
  // outra nota. Só enquanto a nota não saiu: depois dela, desfazer pediria ao servidor
  // devolver XP e meta do dia.
  function desfazer() {
    const u = ultima.current;
    if (!u) return;
    ultima.current = null;
    setPodeDesfazer(false);
    if (!cancelarGravacao(u.envio)) return;
    // Tira só o que esta nota pôs: o resultado de uma nota anterior pode ter chegado
    // depois dela, e voltar a uma cópia antiga o perderia.
    setFilaSessao((atual) => atual?.filter((c) => c.reinseridoPor !== u.envio) ?? atual);
    setAvaliacoes((lista) => lista.filter((a) => a.envio !== u.envio));
    setIdx(u.antes.idx);
    setSelecionada(u.antes.selecionada);
    setConfirmado(true);
    tempoAntes.current = u.antes.tempoMs;
    setAvancou(false);
    rolarParaTopo();
  }

  // A–E seleciona, Enter confirma. Depois de confirmar: acertou, 1/2/3 dão a
  // nota; errou, Enter ou → vai para o próximo (a nota é do gabarito).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const alvo = e.target as HTMLElement | null;
      if (alvo && ["INPUT", "TEXTAREA", "SELECT"].includes(alvo.tagName)) return;
      // Ctrl/Cmd+Z desfaz a última nota, como nos Baralhos.
      if ((e.key === "z" || e.key === "Z") && (e.ctrlKey || e.metaKey) && !e.altKey) {
        if (!ultima.current) return;
        e.preventDefault();
        desfazer();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (!q) return;

      const letra = e.key.length === 1 ? e.key.toUpperCase() : "";
      if (!confirmado) {
        if (LETRAS.includes(letra) && letra in q.alternativas) setSelecionada(letra);
        else if (e.key === "Enter" && selecionada) {
          e.preventDefault();
          setConfirmado(true);
        }
        return;
      }
      if (acertou) {
        const opcao = NOTAS_ACERTO.find((o) => o.tecla === e.key);
        if (opcao) {
          e.preventDefault();
          avaliar(opcao.nota);
        }
      } else if (e.key === "Enter" || e.key === "ArrowRight") {
        e.preventDefault();
        avaliar(1);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, confirmado, selecionada, acertou, avaliacoes, filaSessao, idx]);

  if (isLoading) {
    return (
      <div className="mx-auto flex max-w-[680px] flex-col gap-5">
        <div className="h-[72px] w-32 animate-pulse rounded-card bg-line-soft" />
        <div className="h-[360px] animate-pulse rounded-caso bg-line-soft" />
      </div>
    );
  }

  // Mesma regra do Painel: falha não é fila vazia, e só vale quando não há nada
  // para mostrar — `filaSessao` é revisão em andamento, e dado em cache segue
  // na tela mesmo com refetch falhado.
  if (!data && !filaSessao) {
    return (
      <div className="mx-auto max-w-[680px]">
        <EstadoFalha
          mensagem="Não deu para carregar a sua fila de revisão."
          pausado={isPaused}
          onTentarDeNovo={() => refetch()}
        />
      </div>
    );
  }

  if (!q) {
    if (data && pendentes.length > 0) {
      return (
        <div className="animate-entrar">
          {notaRecusada && (
            <div className="mx-auto max-w-[680px]">
              <AvisoNotaRecusada texto={notaRecusada} />
            </div>
          )}
          <EntradaRevisao
            casos={pendentes}
            hoje={data.hoje}
            feitosAgora={new Set(avaliacoes.map((a) => a.id)).size}
            pausou={pausou}
            onComecar={(casos, area) => {
              setAreaDaRodada(area ?? null);
              comecar(casos);
            }}
          />
        </div>
      );
    }
    if (avaliacoes.length > 0) {
      return (
        <div className="animate-entrar">
          {notaRecusada && (
            <div className="mx-auto max-w-[680px]">
              <AvisoNotaRecusada texto={notaRecusada} />
            </div>
          )}
          <ResumoRevisao avaliacoes={avaliacoes} onRecomecar={recomecar} onRevisarMais={revisarMais} />
        </div>
      );
    }
    const hoje = data?.hoje;
    // Meta cumprida com casos esperando: nada de alerta, e mais só se pedir.
    if (hoje && hoje.excedente > 0) {
      return (
        <div className="mx-auto max-w-[680px] animate-entrar">
          <EstadoVazio
            mensagem={`Meta de hoje cumprida: ${hoje.feitas_hoje} caso${hoje.feitas_hoje !== 1 ? "s" : ""} revisado${
              hoje.feitas_hoje !== 1 ? "s" : ""
            }. Outros ${hoje.excedente} já venceram e ficam para amanhã.`}
            cta={{ label: `Revisar mais ${Math.min(LOTE_EXTRA, hoje.excedente)}`, onClick: revisarMais }}
          />
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-[680px] animate-entrar">
        <EstadoVazio
          mensagem={
            data?.proxima_leva
              ? `Nenhuma revisão vencida hoje. As próximas ${data.proxima_leva.total} vencem ${
                  NOME_DIA_SEMANA[new Date(`${data.proxima_leva.dia}T00:00:00`).getDay()]
                }.`
              : "Nenhuma revisão vencida hoje."
          }
          cta={{ label: "Praticar casos novos", onClick: () => navigate("/praticar") }}
        />
      </div>
    );
  }

  // Sem o tema, que só entra na discussão (TemaDoCaso).
  const recorte = [q.area, q.especialidade].filter(Boolean).join(" · ");
  // Todas as provas em que o caso caiu, não só o caderno principal.
  const prova = seloDasProvas(q);

  return (
    <>
      <BarraFoco>
        {/* Volta para a entrada da Revisão, com o que falta: a rodada não prende. */}
        <button
          type="button"
          onClick={pausar}
          title="Voltar para a Revisão (o que você já avaliou está salvo)"
          className={`-ml-2 flex h-11 shrink-0 items-center gap-0.5 rounded-btn pl-1 pr-2.5 text-[15px] font-semibold text-ink transition duration-hover hover:opacity-70 ${PRESSAO}`}
        >
          <ChevronLeft size={20} strokeWidth={2.25} aria-hidden="true" />
          Revisão
        </button>
        <span className="ml-auto min-w-0 truncate text-[14px] font-semibold tabular-nums">
          {idx + 1} de {fila.length}
          {areaDaRodada && <span className="font-normal text-muted"> · {areaDaRodada}</span>}
          {data && (
            <span className="hidden font-normal text-muted sm:inline">
              {" "}
              · {estimarDuracao(restantes, data.hoje.segundos_por_caso)}
            </span>
          )}
        </span>
        {/* Desfazer: só a última nota, e só enquanto ela não saiu para o servidor. */}
        {podeDesfazer && (
          <button
            type="button"
            onClick={desfazer}
            title="Desfazer a última nota (Ctrl+Z)"
            aria-label="Desfazer a última nota"
            className="flex h-9 shrink-0 animate-entrar items-center gap-1.5 px-2.5 text-[14px] font-medium text-muted transition duration-hover hover:text-ink"
          >
            <Undo2 size={15} strokeWidth={2} />
            <span className="hidden sm:inline">Desfazer</span>
          </button>
        )}
      </BarraFoco>

      <div className="mx-auto max-w-[680px]">
        {notaRecusada && <AvisoNotaRecusada texto={notaRecusada} />}
        {/* Quanto da rodada já foi: a barra de cima diz o número, esta dá a forma. */}
        <div
          className="mb-5 h-1 overflow-hidden rounded-pill bg-line-soft"
          role="progressbar"
          aria-label="Progresso da rodada"
          aria-valuemin={0}
          aria-valuemax={fila.length}
          aria-valuenow={idx}
        >
          <div
            className="h-full rounded-pill bg-ink transition-[width] duration-desliza ease-suave"
            style={{ width: `${(100 * idx) / Math.max(fila.length, 1)}%` }}
          />
        </div>
        <div key={idx} className={`flex flex-col gap-5 ${avancou ? "animate-entrar-frente" : "animate-desvanecer"}`}>
          <div className="flex items-end justify-between gap-6">
            <div className="flex flex-col gap-1">
              <span className="rotulo text-muted">Caso</span>
              <span className="num-lg">{String(idx + 1).padStart(2, "0")}</span>
            </div>
            <div className="flex min-w-0 flex-col items-end gap-1.5 text-right">
              {recorte && <span className="text-[15px] font-semibold">{recorte}</span>}
              {prova && (
                // Ícone dentro do texto, e não num flex ao lado: com "Revalida 2025/2 ·
                // ENAMED 2025" a linha quebra no celular, e o ícone ficava solto no meio.
                <span className="text-apoio text-muted">
                  <BadgeCheck size={16} strokeWidth={2} className="mr-1.5 inline-block align-[-3px] text-t4" />
                  Prova oficial · {prova}
                </span>
              )}
            </div>
          </div>

          <div className={`flex flex-col gap-6 ${CARTAO_CASO} p-6 md:px-11 md:py-9`}>
            <TextoEnunciado texto={q.enunciado} />
            {q.tem_imagem && (
              <ImagemQuestao questaoId={q.id} alt="Imagem do caso" />
            )}

            <div className="flex flex-col gap-2">
              {LETRAS.filter((letra) => letra in q.alternativas).map((letra) => {
                let estado: EstadoAlternativa = "normal";
                if (!confirmado) estado = letra === selecionada ? "selecionada" : "normal";
                else if (letra === q.resposta_correta) estado = "correta";
                else if (letra === selecionada) estado = "errada";
                else estado = "neutra";
                return (
                  <AlternativaLinha
                    key={letra}
                    letra={letra}
                    texto={q.alternativas[letra]}
                    estado={estado}
                    // null: mostra as etiquetas de conduta, sem coluna de percentual.
                    percentual={confirmado ? null : undefined}
                    disabled={confirmado}
                    onClick={() => setSelecionada(letra)}
                  />
                );
              })}
            </div>

            {!confirmado ? (
              <div className={`flex flex-wrap items-center justify-between gap-4 ${ACAO_DA_VEZ}`}>
                <div className="hidden items-center gap-4 text-apoio text-muted sm:flex">
                  <span className="flex items-center gap-1.5">
                    <Kbd>A–E</Kbd>selecionar
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmado(true)}
                  disabled={!selecionada}
                  className={`${BOTAO_PRIMARIO} ml-auto max-sm:w-full sm:pr-2.5`}
                >
                  Confirmar resposta
                  <Kbd sobreTinta>Enter</Kbd>
                </button>
              </div>
            ) : (
              <>
                {/* A cortina só no primeiro caso: do segundo em diante a discussão
                    só aparece, porque ela abre centenas de vezes por dia. */}
                <div className={`flex flex-col gap-3 border-t border-line-soft pt-6 ${avancou ? "" : "revela-cortina"}`}>
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="rotulo text-muted">Discussão do caso</span>
                    {xpDoCaso > 0 && <span className="text-apoio font-bold tabular-nums text-ink">+{xpDoCaso} XP</span>}
                  </div>
                  <span className="text-subtitulo">Resposta correta: {q.resposta_correta}</span>
                  {q.provas?.some((p) => p.gabarito_preliminar) && <AvisoGabaritoProvisorio />}
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <TemaDoCaso tema={q.subtopico} />
                    <div className="flex flex-wrap items-center gap-4">
                      <CriarCartao
                        questaoId={q.id}
                        respostaCorreta={q.alternativas[q.resposta_correta]}
                      />
                      <RelatarErro questaoId={q.id} />
                    </div>
                  </div>
                  {q.explicacao && <TextoDiscussao texto={q.explicacao} />}
                </div>


                {acertou ? (
                  // No celular as três notas ficam numa linha só, cada botão da
                  // largura do rótulo (flex-auto): em três colunas iguais "Com
                  // esforço" quebrava em duas linhas e o rodapé passava de 120px.
                  // Sem "volta em" e sem a tecla, que não cabem nem servem ali.
                  <div
                    className={`flex animate-entrar flex-col gap-3 border-t border-line-soft pt-6 max-sm:gap-2 ${ACAO_DA_VEZ}`}
                    style={{ animationDelay: "90ms" }}
                  >
                    <span className="text-apoio text-muted">
                      Você acertou. Como foi lembrar?
                      {new Set(NOTAS_ACERTO.map((op) => JSON.stringify(q.prazos[op.chave]))).size === 1 &&
                        " O prazo é o mesmo agora. A nota muda os próximos."}
                    </span>
                    <div className="flex flex-wrap gap-1.5 sm:grid sm:grid-cols-3 sm:gap-2">
                      {NOTAS_ACERTO.map((op) => (
                        <button
                          key={op.nota}
                          type="button"
                          onClick={() => avaliar(op.nota)}
                          className="group flex flex-auto flex-col items-start gap-1 rounded-btn border border-line bg-surface px-2.5 py-2 text-left transition duration-hover ease-brand hover:border-muted active:scale-[0.97] sm:px-3.5 sm:py-2.5"
                        >
                          <span className="flex w-full items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 whitespace-nowrap text-[14px] font-medium text-ink sm:gap-2 sm:text-[15px]">
                              <span
                                className={`h-2.5 w-2.5 shrink-0 rounded-[2px] transition-transform duration-toggle ease-suave group-hover:scale-125 ${op.cor}`}
                                aria-hidden="true"
                              />
                              {op.label}
                            </span>
                            <Kbd>{op.tecla}</Kbd>
                          </span>
                          <span className="text-apoio tabular-nums text-muted">
                            <span className="max-sm:hidden">volta em </span>
                            {formatarPrazo(q.prazos[op.chave])}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div
                    className={`flex animate-entrar flex-wrap items-center justify-between gap-3 ${ACAO_DA_VEZ}`}
                    style={{ animationDelay: "90ms" }}
                  >
                    <button
                      type="button"
                      onClick={() => avaliar(1)}
                      className={`${BOTAO_PRIMARIO} ml-auto sm:pr-2.5`}
                    >
                      Próximo caso
                      <Kbd sobreTinta>Enter</Kbd>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function AvisoNotaRecusada({ texto }: { texto: string }) {
  return (
    <p role="alert" className="mb-4 text-apoio font-medium text-t1">
      {texto}
    </p>
  );
}
