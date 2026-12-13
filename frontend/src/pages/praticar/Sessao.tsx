import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BadgeCheck, Clock, Dices, Flag } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { EstadoFalha } from "../../components/EstadoFalha";
import { TextoEnunciado } from "../../components/TextoEnunciado";
import { EstadoVazio } from "../../components/EstadoVazio";
import { IrParaAlternativas } from "../../components/IrParaAlternativas";
import { Kbd } from "../../components/Kbd";
import { TemaDoCaso } from "../../components/TemaDoCaso";
import { AvisoGabaritoProvisorio } from "../../components/AvisoGabaritoProvisorio";
import { ImagemQuestao } from "../../components/ImagemQuestao";
import { CriarCartao } from "../../components/CriarCartao";
import { RelatarErro } from "../../components/RelatarErro";
import { TextoDiscussao } from "../../components/TextoDiscussao";
import { useNavigate } from "react-router-dom";
import { api, ApiError, ehCondutaMais } from "../../lib/api";
import { ACAO_DA_VEZ, BOTAO_PRIMARIO, CARTAO_CASO, PRESSAO } from "../../lib/estilos";
import { BarraFoco } from "../../lib/foco";
import { formatarMMSS } from "../../lib/format";
import { zerarGanhos } from "../../lib/ganhos";
import { rolarParaTopo } from "../../lib/movimento";
import { useArrastoLateral } from "../../lib/useArrastoLateral";
import { enfileirarResposta } from "../../lib/respostasQueue";
import { envioDoCaso, limparSessao, salvarSessao, type SessaoSalva } from "../../lib/sessaoSalva";
import { seloDasProvas } from "../../lib/simulados";
import type { FiltrosPratica, Questao, ResumoSessao } from "../../lib/types";
import { AlternativaLinha, type EstadoAlternativa } from "./AlternativaLinha";
import { CasoAnterior } from "./CasoAnterior";
import { useCronometro } from "./useCronometro";
import { TrocaIcone } from "../../components/TrocaIcone";

interface Props {
  filtros: FiltrosPratica;
  nonce: number;
  // Sessão retomada: o lote vem do `localStorage` e não do servidor, porque
  // `/praticar/sessao` sorteia e devolveria outras questões.
  salva?: SessaoSalva | null;
  email?: string;
  // Volta de um "Desfazer" do Encerrar: o que esta sessão já rendeu continua valendo.
  desfeita?: boolean;
  onFinalizar: (resumo: ResumoSessao) => void;
  // Encerrar antes do fim. A sessão vai como estava, para o "Desfazer" voltar a ela; a
  // resposta do caso aberto fica com quem recebe (respostaPendente) e só vai à fila
  // quando o "Desfazer" passar.
  onEncerrar: (resumo: ResumoSessao, retomada: SessaoSalva) => void;
  onVoltar: () => void;
}

const LETRAS = ["A", "B", "C", "D", "E"];

export default function Sessao({ filtros, nonce, salva, email, desfeita, onFinalizar, onEncerrar, onVoltar }: Props) {
  const navigate = useNavigate();
  const { data, error, isLoading, isError, isPaused, refetch } = useQuery({
    queryKey: ["sessao-pratica", nonce],
    queryFn: () =>
      api.get<{ questoes: Questao[] }>("/praticar/sessao", {
        area_id: filtros.area_id,
        especialidade_id: filtros.especialidade_id,
        subtopico_id: filtros.subtopico_id,
        tipo_pergunta: filtros.tipo_pergunta,
        banca: filtros.banca,
        ano: filtros.ano,
        apenas_erros: filtros.apenas_erros,
        excluir_respondidas: filtros.excluir_respondidas,
        apenas_marcadas: filtros.apenas_marcadas,
        quantidade: filtros.quantidade,
      }),
    staleTime: Infinity,
    gcTime: 0,
    enabled: !salva,
  });

  // Referência estável: o efeito que grava a sessão depende do lote, e um
  // `[]` novo a cada render o faria rodar sem nada ter mudado.
  const fila = useMemo(() => salva?.questoes ?? data?.questoes ?? [], [salva, data]);
  const [idx, setIdx] = useState(salva?.idx ?? 0);
  const [selecionada, setSelecionada] = useState<string | null>(salva?.caso?.selecionada ?? null);
  const [confirmado, setConfirmado] = useState(salva?.caso?.confirmado ?? false);
  // "Estou chutando", declarado antes de confirmar (DESIGN_TRIAGEM.md §6).
  const [chutando, setChutando] = useState(salva?.caso?.chutando ?? false);
  const [distribuicao, setDistribuicao] = useState<Record<string, number> | null>(null);
  const [marcadas, setMarcadas] = useState<Set<number>>(() => new Set(salva?.marcadas ?? []));
  // Acerto/erro de cada caso já concluído, para o progresso na barra de foco.
  const [resultados, setResultados] = useState<boolean[]>(salva?.resultados ?? []);
  // O primeiro caso só esmaece (chega depois do esqueleto); os seguintes deslizam.
  const [avancou, setAvancou] = useState(false);
  const respondidasRef = useRef<ResumoSessao["respondidas"]>(salva?.respondidas ?? []);
  // Retomando, o cronômetro continua de onde parou em vez de zerar.
  const inicioSessaoRef = useRef(Date.now() - (salva?.duracaoMs ?? 0));
  const { decorridoMs, tempoDecorridoMs } = useCronometro(idx, salva?.caso?.decorridoMs ?? 0);
  const sessaoId = useRef(salva?.sessaoId ?? crypto.randomUUID());
  // Leitor de tela: os botões da vez são trocados ao confirmar e ao avançar, e o
  // foco cairia no vazio. Depois de confirmar ele vai ao "Próximo caso"; no caso
  // novo, ao enunciado. `preventScroll` porque a rolagem já é decidida em outro lugar.
  const enunciadoRef = useRef<HTMLDivElement>(null);
  const proximoRef = useRef<HTMLButtonElement>(null);
  const focarAoConfirmar = useRef(false);
  const alternativasRef = useRef<HTMLDivElement>(null);
  // Caso já respondido aberto para reler (CasoAnterior), e onde a página estava no caso da vez.
  const [revendo, setRevendo] = useState<number | null>(null);
  const rolagemDaVez = useRef(0);

  const questaoAtual = fila[idx];
  const correta = questaoAtual ? selecionada === questaoAtual.resposta_correta : false;
  const xpDoCaso = questaoAtual?.recompensa?.[correta ? "certo" : "errado"] ?? 0;

  useEffect(() => {
    if (!confirmado || !focarAoConfirmar.current) return;
    focarAoConfirmar.current = false;
    proximoRef.current?.focus({ preventScroll: true });
  }, [confirmado]);

  // Só ao avançar: o primeiro caso (ou o retomado) não rouba o foco de quem chega.
  useEffect(() => {
    if (avancou) enunciadoRef.current?.focus({ preventScroll: true });
  }, [idx, avancou]);

  // O bloco do fim mostra o que esta sessão rendeu, não a anterior.
  useEffect(() => {
    if (!desfeita) zerarGanhos();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (data) setMarcadas(new Set(fila.filter((q) => q.marcada).map((q) => q.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // Guarda onde ela está a cada gesto, e uma vez quando o lote chega — quem fecha a aba
  // no primeiro caso também tem o que retomar. Por ref, porque a saída da página
  // (abaixo) precisa do tempo de agora, e não do último gesto.
  const guardar = useRef(() => {});
  function estadoAtual(conta: string) {
    return {
      email: conta,
      filtros,
      questoes: fila,
      idx,
      respondidas: [...respondidasRef.current],
      resultados,
      marcadas: [...marcadas],
      duracaoMs: Date.now() - inicioSessaoRef.current,
      sessaoId: sessaoId.current,
      caso: { selecionada, confirmado, chutando, decorridoMs: tempoDecorridoMs() },
    };
  }
  guardar.current = () => {
    if (!email || fila.length === 0) return;
    salvarSessao(estadoAtual(email));
  };
  useEffect(() => {
    guardar.current();
  }, [email, filtros, fila, idx, resultados, marcadas, selecionada, confirmado, chutando]);

  // O celular mata a aba sem aviso, e `visibilitychange` é o último sinal confiável.
  useEffect(() => {
    function aoSair() {
      if (document.visibilityState === "hidden") guardar.current();
    }
    document.addEventListener("visibilitychange", aoSair);
    window.addEventListener("pagehide", aoSair);
    return () => {
      document.removeEventListener("visibilitychange", aoSair);
      window.removeEventListener("pagehide", aoSair);
    };
  }, []);

  // Retomada com a discussão aberta: a distribuição não foi guardada, e vem de novo.
  const questaoRetomada = salva?.caso?.confirmado ? salva.questoes[salva.idx]?.id : undefined;
  useEffect(() => {
    if (questaoRetomada === undefined) return;
    api
      .get<Record<string, number>>(`/questoes/${questaoRetomada}/distribuicao`)
      .then(setDistribuicao)
      .catch(() => {});
  }, [questaoRetomada]);

  // Sessão encerrada não é sessão para retomar.
  function finalizar() {
    guardar.current = () => {};
    limparSessao();
    onFinalizar({
      respondidas: respondidasRef.current,
      duracaoTotalMs: Date.now() - inicioSessaoRef.current,
      questoes: fila,
    });
  }

  function confirmar() {
    if (!selecionada || !questaoAtual) return;
    focarAoConfirmar.current = true;
    setConfirmado(true);
    // % dos demais usuários por alternativa: busca não-bloqueante — o
    // feedback de acerto/erro já foi mostrado comparando com o gabarito
    // embutido no lote, sem depender desta chamada (MIGRACAO.md §2).
    api
      .get<Record<string, number>>(`/questoes/${questaoAtual.id}/distribuicao`)
      .then(setDistribuicao)
      .catch(() => {});
  }

  function avancarOuFinalizar() {
    if (idx + 1 >= fila.length) {
      finalizar();
    } else {
      setIdx((i) => i + 1);
      setSelecionada(null);
      setConfirmado(false);
      setChutando(false);
      setDistribuicao(null);
      setAvancou(true);
      rolarParaTopo();
    }
  }

  // O chute é declarado antes do gabarito: perguntado depois, quase todo mundo
  // lembrava de ter tido certeza, e o acerto no chute vale meio no Painel.
  // Acerto sem a marca vai como "seguro"; erro com a marca vai como "chute" (a
  // qualidade do SM-2 é 1 de todo jeito, mas fica registrado que era palpite).
  function casoDaVez(tempoMs: number): ResumoSessao["respondidas"][number] | null {
    if (!questaoAtual || !selecionada) return null;
    return {
      id: questaoAtual.id,
      correta,
      alternativa: selecionada,
      chute: chutando,
      area: questaoAtual.area,
      especialidade: questaoAtual.especialidade,
      tempoMs,
    };
  }

  function registrarCaso() {
    const caso = casoDaVez(tempoDecorridoMs());
    if (!caso || !questaoAtual || !selecionada) return;
    const confianca = chutando ? "chute" : correta ? "seguro" : undefined;
    enfileirarResposta(
      { questao_id: questaoAtual.id, alternativa: selecionada, confianca, tempo_ms: caso.tempoMs },
      envioDoCaso(sessaoId.current, questaoAtual.id, idx),
    );
    respondidasRef.current.push(caso);
    setResultados((r) => [...r, correta]);
  }

  function concluir() {
    if (!confirmado) return;
    registrarCaso();
    avancarOuFinalizar();
  }

  function alternarMarcacao() {
    if (!questaoAtual) return;
    const estavaMarcada = marcadas.has(questaoAtual.id);
    const id = questaoAtual.id;
    setMarcadas((prev) => {
      const novo = new Set(prev);
      if (estavaMarcada) novo.delete(id);
      else novo.add(id);
      return novo;
    });
    const chamada = estavaMarcada ? api.delete(`/questoes/${id}/marcar`) : api.post(`/questoes/${id}/marcar`);
    chamada.catch(() => {
      // Reverte no cliente se o servidor recusou — a UI não pode afirmar um
      // estado de marcação que o backend não confirmou.
      setMarcadas((prev) => {
        const novo = new Set(prev);
        if (estavaMarcada) novo.add(id);
        else novo.delete(id);
        return novo;
      });
    });
  }

  // Com a discussão aberta o caso já foi respondido: encerrar não pode perdê-lo. Ele entra
  // no resumo, mas a gravação fica para quando o "Desfazer" passar: desfazer depois de ela
  // ir para a fila mandaria o caso duas vezes. Sem conta (ainda carregando), não há como
  // retomar, e o caso vai para a fila já.
  function encerrarSessao() {
    if (!email) {
      if (confirmado) registrarCaso();
      finalizar();
      return;
    }
    const tempoMs = tempoDecorridoMs();
    const pendente = confirmado ? casoDaVez(tempoMs) : null;
    const retomada: SessaoSalva = { ...estadoAtual(email), versao: 1, salvoEm: Date.now() };
    // Guardada também no aparelho: se a aba fechar durante o "Desfazer", a sessão
    // aparece para retomar ou descartar, e descartar grava o caso aberto.
    guardar.current();
    guardar.current = () => {};
    onEncerrar(
      {
        respondidas: pendente ? [...respondidasRef.current, pendente] : [...respondidasRef.current],
        duracaoTotalMs: Date.now() - inicioSessaoRef.current,
        questoes: fila,
      },
      retomada,
    );
  }

  function rever(indice: number | null) {
    if (indice === null) {
      setRevendo(null);
      // De volta ao ponto do caso da vez, depois de a página reaparecer.
      requestAnimationFrame(() => window.scrollTo(0, rolagemDaVez.current));
      return;
    }
    if (revendo === null) rolagemDaVez.current = window.scrollY;
    setRevendo(indice);
    rolarParaTopo();
  }

  // A–E seleciona, ? declara o chute, Enter confirma, Enter ou → avança, M
  // marca (MIGRACAO.md §4, Fase 3). O chute é `?`, e não `C`, porque o C já é
  // a alternativa C. Com o chute declarado antes, depois de confirmar há um
  // passo só, certo ou errado, e a seta pode avançar sempre.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const alvo = e.target as HTMLElement | null;
      if (alvo && ["INPUT", "TEXTAREA", "SELECT"].includes(alvo.tagName)) return;
      if (!questaoAtual || revendo !== null) return;

      const letra = e.key.length === 1 ? e.key.toUpperCase() : "";

      if (!confirmado && LETRAS.includes(letra) && letra in questaoAtual.alternativas) {
        setSelecionada(letra);
        return;
      }
      if (e.key === "?" && !confirmado) {
        e.preventDefault();
        setChutando((v) => !v);
        return;
      }
      if (e.key === "Enter" && !confirmado && selecionada) {
        e.preventDefault();
        confirmar();
        return;
      }
      if ((e.key === "Enter" || e.key === "ArrowRight") && confirmado) {
        e.preventDefault();
        concluir();
        return;
      }
      if (letra === "M") {
        e.preventDefault();
        alternarMarcacao();
        return;
      }
      if (e.key === "ArrowLeft" && idx > 0 && respondidasRef.current[idx - 1]) {
        e.preventDefault();
        rever(idx - 1);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmado, selecionada, questaoAtual, correta, chutando, revendo, idx]);

  // Depois de confirmar, arrastar o caso para a esquerda é o "Próximo caso",
  // onde o polegar já está. Antes de confirmar o caso fica parado: arrastar ali
  // seria pular sem responder.
  const arrastarCaso = useArrastoLateral({ frente: confirmado, tras: false }, () => concluir());

  if (isLoading) {
    return (
      <>
        <BarraFoco>
          <span className="text-[14.5px] text-ink-2">Sessão de prática</span>
        </BarraFoco>
        <div className="mx-auto flex max-w-[680px] flex-col gap-5">
          <div className="h-[72px] w-32 animate-pulse rounded-card bg-line-soft" />
          <div className="h-[520px] animate-pulse rounded-caso bg-line-soft" />
        </div>
      </>
    );
  }

  // Teto diário de casos (429) e e-mail não confirmado (403): nenhum dos dois
  // é falha de rede ou recorte vazio, e "Tentar de novo" seria um botão que
  // mente — a resposta só muda amanhã, num caso, e depois da confirmação, no
  // outro. A frase vem do servidor, que é quem sabe qual dos dois é.
  // O que é do Conduta+ (teto da conta grátis, filtro de assinante) leva aos planos.
  if (error instanceof ApiError && [403, 429].includes(error.status) && fila.length === 0) {
    const cta = ehCondutaMais(error)
      ? { label: "Conhecer o Conduta+", onClick: () => navigate("/planos") }
      : { label: "Voltar", onClick: onVoltar };
    return (
      <div className="mx-auto max-w-[680px] animate-entrar">
        <EstadoVazio mensagem={error.message} cta={cta} />
      </div>
    );
  }

  // Falha de rede e recorte sem casos diziam a mesma frase — e "amplie o
  // recorte" é conselho errado para quem só perdeu o sinal.
  if ((isError || isPaused) && fila.length === 0) {
    return (
      <div className="mx-auto max-w-[680px] animate-entrar">
        <EstadoFalha
          mensagem="Não deu para montar a sessão."
          pausado={isPaused}
          onTentarDeNovo={() => refetch()}
        />
      </div>
    );
  }

  if (fila.length === 0) {
    return (
      <div className="mx-auto max-w-[680px] animate-entrar">
        <EstadoVazio
          mensagem="Nenhum caso encontrado para esses filtros. Amplie o recorte e tente de novo."
          cta={{ label: "Ajustar filtros", onClick: onVoltar }}
        />
      </div>
    );
  }

  const marcadaAtual = marcadas.has(questaoAtual.id);
  const recorteSessao = [
    filtros.tipo_pergunta,
    filtros.subtopico_id
      ? fila[0]?.subtopico
      : filtros.especialidade_id
        ? fila[0]?.especialidade
        : filtros.area_id
          ? fila[0]?.area
          : null,
  ]
    .filter(Boolean)
    .join(" · ");
  // Sem o tema, que só entra na discussão (TemaDoCaso).
  const recorteCaso = [questaoAtual.area, questaoAtual.especialidade].filter(Boolean).join(" · ");
  // Todas as provas em que o caso caiu, não só o caderno principal.
  const prova = seloDasProvas(questaoAtual);
  // `{}` = menos de 10 respostas de outros alunos (db.MINIMO_RESPOSTAS_DISTRIBUICAO;
  // o próprio aluno fica fora da conta). Abaixo disso o percentual engana — "100%"
  // podia ser uma pessoa só —, então nenhuma alternativa mostra percentual.
  const distribuicaoVazia = distribuicao !== null && Object.keys(distribuicao).length === 0;
  const pctEscolha =
    selecionada && distribuicao && !distribuicaoVazia ? (distribuicao[selecionada] ?? 0) : undefined;
  const fraseDistribuicao = distribuicaoVazia
    ? "Poucos alunos responderam este caso até agora."
    : pctEscolha === undefined
      ? null
      : pctEscolha === 0
        ? `Nenhum outro aluno marcou ${selecionada}.`
        : correta
          ? `Você acertou, como ${Math.round(pctEscolha)}% dos outros alunos`
          : `Você marcou ${selecionada}, como ${Math.round(pctEscolha)}% dos outros alunos`;

  return (
    <>
      <BarraFoco>
        <span className="hidden min-w-0 truncate text-[14.5px] text-ink-2 xl:block">
          Sessão de prática{recorteSessao ? ` · ${recorteSessao}` : ""}
        </span>
        <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-3">
          <div className="hidden w-full max-w-[440px] gap-[3px] md:flex" aria-hidden="true">
            {fila.map((q, i) => {
              let cor = "bg-line";
              if (i < resultados.length) cor = resultados[i] ? "bg-t4" : "bg-t1";
              else if (i === idx) cor = confirmado ? (correta ? "bg-t4" : "bg-t1") : "bg-ink";
              return (
                <span key={q.id} className={`h-2 flex-1 rounded-[2px] transition-colors duration-desliza ease-brand ${cor}`} />
              );
            })}
          </div>
          <span className="shrink-0 text-[14px] font-semibold tabular-nums">
            {idx + 1} de {fila.length}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="flex items-center gap-1.5 pr-2 text-[15px] font-semibold tabular-nums">
            <Clock size={16} strokeWidth={2} />
            {formatarMMSS(decorridoMs)}
          </span>
          <button
            type="button"
            onClick={alternarMarcacao}
            aria-pressed={marcadaAtual}
            title={marcadaAtual ? "Desmarcar caso (M)" : "Marcar para revisão (M)"}
            className={`flex h-9 items-center gap-1.5 rounded-btn border px-3 text-[14px] font-medium transition duration-hover ${PRESSAO} ${
              marcadaAtual ? "border-t3 bg-t3-soft text-ink" : "border-line text-ink-2 hover:border-muted"
            }`}
          >
            <TrocaIcone
              ligado={marcadaAtual}
              ativo={<Flag size={16} strokeWidth={2} fill="currentColor" />}
              inativo={<Flag size={16} strokeWidth={2} />}
            />
            <span className="hidden sm:inline">{marcadaAtual ? "Marcado" : "Marcar"}</span>
          </button>
          <button
            type="button"
            onClick={encerrarSessao}
            className="flex h-9 items-center px-2.5 text-[14px] font-medium text-muted transition duration-hover hover:text-ink"
          >
            Encerrar
          </button>
        </div>
      </BarraFoco>

      {revendo !== null && fila[revendo] && respondidasRef.current[revendo] && (
        <CasoAnterior
          questao={fila[revendo]}
          resposta={respondidasRef.current[revendo]}
          indice={revendo}
          indiceAtual={idx}
          onIr={rever}
        />
      )}
      {/* Escondido, e não desmontado, enquanto ela relê um caso anterior: volta como
          estava, sem o caso entrar animado de novo. */}
      <div className="mx-auto max-w-[680px]" hidden={revendo !== null}>
        {/* Fora do bloco com chave: a região precisa já existir quando o texto
            muda, senão o leitor de tela não anuncia. */}
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {confirmado
            ? correta
              ? "Resposta correta."
              : `Resposta errada. A correta é a ${questaoAtual.resposta_correta}.`
            : ""}
        </p>
        {/* A chave por caso remonta cabeçalho e cartão: o caso novo entra
            deslizando no sentido do avanço (DESIGN_TRIAGEM.md §3). */}
        <div
          key={idx}
          ref={arrastarCaso}
          className={`flex flex-col gap-5 ${avancou ? "animate-entrar-frente" : "animate-desvanecer"}`}
        >
          <div className="flex items-end justify-between gap-6">
            <div className="flex flex-col gap-1">
              <span className="flex items-center gap-3">
                <span className="rotulo text-muted">Caso</span>
                {idx > 0 && respondidasRef.current[idx - 1] && (
                  <button
                    type="button"
                    onClick={() => rever(idx - 1)}
                    title="Rever o caso anterior (←)"
                    className="-my-1 flex items-center gap-1 rounded-btn px-1.5 py-1 text-apoio font-medium text-muted transition duration-hover hover:text-ink"
                  >
                    <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" />
                    Anterior
                  </button>
                )}
              </span>
              <span className="num-lg">{String(idx + 1).padStart(2, "0")}</span>
            </div>
            <div className="flex min-w-0 flex-col items-end gap-1.5 text-right">
              {recorteCaso && <span className="text-[15px] font-semibold">{recorteCaso}</span>}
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
            {/* Sem limite em ch: o texto vai até a borda das alternativas, e é a coluna
                de 680px que mantém a linha curta (DESIGN_TRIAGEM.md §5). */}
            <div ref={enunciadoRef} tabIndex={-1} className="outline-none">
              <TextoEnunciado texto={questaoAtual.enunciado} />
            </div>
            {questaoAtual.tem_imagem && (
              <ImagemQuestao questaoId={questaoAtual.id} alt="Imagem do caso" />
            )}

            <div ref={alternativasRef} className="flex scroll-mt-24 flex-col gap-2">
              {LETRAS.filter((letra) => letra in questaoAtual.alternativas).map((letra) => {
                let estado: EstadoAlternativa = "normal";
                if (!confirmado) estado = letra === selecionada ? "selecionada" : "normal";
                else if (letra === questaoAtual.resposta_correta) estado = "correta";
                else if (letra === selecionada) estado = "errada";
                else estado = "neutra";

                return (
                  <AlternativaLinha
                    key={letra}
                    letra={letra}
                    texto={questaoAtual.alternativas[letra]}
                    estado={estado}
                    percentual={
                      confirmado ? (distribuicao && !distribuicaoVazia ? (distribuicao[letra] ?? 0) : null) : undefined
                    }
                    disabled={confirmado}
                    onClick={() => setSelecionada(letra)}
                  />
                );
              })}
            </div>

            <IrParaAlternativas key={idx} alvo={alternativasRef} ativo={!confirmado && revendo === null} />
            {!confirmado ? (
              // A dica do M saiu daqui para caber o "Estou chutando" na mesma
              // linha; ela continua no título do botão Marcar da barra.
              <div className={`flex flex-wrap items-center justify-between gap-4 ${ACAO_DA_VEZ}`}>
                <div className="hidden items-center gap-4 text-apoio text-muted sm:flex">
                  <span className="flex items-center gap-1.5">
                    <Kbd>A–E</Kbd>selecionar
                  </span>
                </div>
                <div className="ml-auto flex items-center gap-2 max-sm:w-full">
                  <button
                    type="button"
                    onClick={() => setChutando((v) => !v)}
                    aria-pressed={chutando}
                    title="Declarar que é chute (?): o acerto no chute vale meio no Painel"
                    className={`inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-btn border px-4 text-[15px] font-medium transition duration-hover ease-brand active:scale-[0.97] sm:pr-2.5 ${
                      chutando
                        ? "border-ink bg-ground text-ink"
                        : "border-line bg-surface text-ink-2 hover:border-muted hover:text-ink"
                    }`}
                  >
                    <span key={chutando ? "sim" : "nao"} className={`flex ${chutando ? "animate-marcar" : ""}`}>
                      <Dices size={16} strokeWidth={2} />
                    </span>
                    <span className="sm:hidden">Chutando</span>
                    <span className="max-sm:hidden">Estou chutando</span>
                    <Kbd>?</Kbd>
                  </button>
                  <button
                    type="button"
                    onClick={confirmar}
                    disabled={!selecionada}
                    className={`${BOTAO_PRIMARIO} max-sm:flex-1 sm:pr-2.5`}
                  >
                    {/* "Confirmar resposta" não cabe ao lado do chute a 360px. */}
                    <span className="max-sm:hidden">Confirmar resposta</span>
                    <span className="sm:hidden">Confirmar</span>
                    <Kbd sobreTinta>Enter</Kbd>
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* A cortina só no primeiro caso: do segundo em diante a discussão
                    só aparece, porque ela abre centenas de vezes por dia. */}
                <div className={`flex flex-col gap-3 border-t border-line-soft pt-6 ${avancou ? "" : "revela-cortina"}`}>
                  {/* O +XP na linha que já existia: nada se desloca, e o caso segue
                      sóbrio (DESIGN_TRIAGEM.md §6). */}
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="rotulo text-muted">Discussão do caso</span>
                    {xpDoCaso > 0 && <span className="text-apoio font-bold tabular-nums text-ink">+{xpDoCaso} XP</span>}
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <span className="text-subtitulo">Resposta correta: {questaoAtual.resposta_correta}</span>
                    {/* Altura reservada: a frase só entra quando a distribuição chega. */}
                    <span className="min-h-[1.45em] text-apoio text-muted">
                      {fraseDistribuicao && <span className="animate-desvanecer">{fraseDistribuicao}</span>}
                    </span>
                  </div>
                  {questaoAtual.provas?.some((p) => p.gabarito_preliminar) && (
                    <AvisoGabaritoProvisorio />
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <TemaDoCaso tema={questaoAtual.subtopico} />
                    <div className="flex flex-wrap items-center gap-4">
                      <CriarCartao
                        questaoId={questaoAtual.id}
                        respostaCorreta={questaoAtual.alternativas[questaoAtual.resposta_correta]}
                      />
                      <RelatarErro questaoId={questaoAtual.id} />
                    </div>
                  </div>
                  {questaoAtual.explicacao && (
                    <TextoDiscussao texto={questaoAtual.explicacao} />
                  )}
                </div>

                {/* Um passo só depois de confirmar, certo ou errado: o chute já
                    foi declarado. Ao lado, a consequência do que foi gravado. As
                    frases inteiras não cabem ao lado do botão no celular. */}
                <div
                  className={`flex animate-entrar flex-wrap items-center justify-between gap-3 ${ACAO_DA_VEZ}`}
                  style={{ animationDelay: "90ms" }}
                >
                  <button ref={proximoRef} type="button" onClick={concluir} className={`${BOTAO_PRIMARIO} ml-auto sm:pr-2.5`}>
                    Próximo caso
                    <Kbd sobreTinta>Enter</Kbd>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
