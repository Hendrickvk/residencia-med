import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, BadgeCheck, Flag, LayoutGrid } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Dialog } from "../../components/Dialog";
import { SegurarParaEntregar } from "../../components/SegurarParaEntregar";
import { TextoEnunciado } from "../../components/TextoEnunciado";
import { EstadoFalha } from "../../components/EstadoFalha";
import { ImagemQuestao } from "../../components/ImagemQuestao";
import { api } from "../../lib/api";
import { ACAO_DA_VEZ, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CARTAO_CASO, PRESSAO } from "../../lib/estilos";
import { BarraFoco } from "../../lib/foco";
import { formatarTempoRestante } from "../../lib/format";
import { guardarGanhosDeProva } from "../../lib/ganhos";
import { rolarParaTopo, useRevelaAoCarregar } from "../../lib/movimento";
import { useArrastoLateral } from "../../lib/useArrastoLateral";
import {
  enviarRespostaSimulado,
  esvaziarRespostasSimulado,
  retomarRespostasSimulado,
  useRespostasSimuladoPendentes,
} from "../../lib/respostasSimulado";
import {
  finalizarSimulado,
  nomeEdicao,
  nomeProvaOficial,
  somarTempoSimulado,
  useItensSimulado,
  useSimulado,
} from "../../lib/simulados";
import type { ItemSimulado, Simulado } from "../../lib/types";
import { AlternativaLinha } from "../praticar/AlternativaLinha";
import { avisoDaFaixa, avisoUrgente, faixaDoTempo, type FaixaTempo } from "./avisoDeTempo";
import { FolhaDeBaixo } from "./FolhaDeBaixo";
import { MapaQuestoes } from "./MapaQuestoes";
import { useCronometroRegressivo } from "./useCronometroRegressivo";
import { TrocaIcone } from "../../components/TrocaIcone";

interface Props {
  simuladoId: number;
  onFinalizado: () => void;
}

// Manda o tempo de tela da questão desde `entrouEm` (db.somar_tempo_simulado) e
// recomeça a contagem. Com a aba escondida, a contagem para até ela voltar.
function enviarTempo(simuladoId: number, questaoId: number, entrouEm: { current: number | null }) {
  const agora = Date.now();
  const inicio = entrouEm.current;
  entrouEm.current = document.hidden ? null : agora;
  if (inicio === null) return Promise.resolve();
  return somarTempoSimulado(simuladoId, questaoId, agora - inicio).catch(() => {});
}

// A resposta do servidor pode se perder depois de a prova já ter fechado. Aí quem responde
// é o estado dele, e o `xp_ganho` do simulado cobre o que o resultado mostraria.
async function finalizarOuConferir(simuladoId: number) {
  try {
    return await finalizarSimulado(simuladoId);
  } catch (erro) {
    const simulado = await api.get<Simulado>(`/simulados/${simuladoId}`);
    if (!simulado.finalizado_em) throw erro;
    return { ok: true, ganhos: [] };
  }
}

export default function EmAndamento({ simuladoId, onFinalizado }: Props) {
  const consultaSimulado = useSimulado(simuladoId);
  const consultaItens = useItensSimulado(simuladoId);
  const { data: simulado } = consultaSimulado;
  const { data: itens } = consultaItens;
  const carregando = consultaSimulado.isLoading || consultaItens.isLoading;
  const pausado = consultaSimulado.isPaused || consultaItens.isPaused;
  const revela = useRevelaAoCarregar(!simulado || !itens);

  // A ordem de sempre: dado na mão segue; sem ele, pausa e falha. Antes, o esqueleto ficava
  // para sempre, e ela não sabia se a prova tinha se perdido.
  if ((!simulado || !itens) && !carregando) {
    return (
      <>
        <BarraFoco>
          <span className="text-[14.5px] text-ink-2">Simulado</span>
        </BarraFoco>
        <div className="mx-auto max-w-[680px]">
          <EstadoFalha
            mensagem="Não deu para abrir a prova agora. Suas respostas estão salvas e o tempo continua correndo."
            pausado={pausado}
            onTentarDeNovo={() => {
              void consultaSimulado.refetch();
              void consultaItens.refetch();
            }}
          />
        </div>
      </>
    );
  }

  if (!simulado || !itens) {
    return (
      <>
        <BarraFoco>
          <span className="text-[14.5px] text-ink-2">Simulado</span>
        </BarraFoco>
        <div className="mx-auto flex max-w-[680px] flex-col gap-5">
          <div className="esqueleto h-[72px] w-32 rounded-card" />
          <div className="esqueleto h-[520px] rounded-caso" />
        </div>
      </>
    );
  }

  return <Conteudo simuladoId={simuladoId} simulado={simulado} itens={itens} onFinalizado={onFinalizado} revela={revela} />;
}

function Conteudo({
  simuladoId,
  simulado,
  itens,
  onFinalizado,
  revela,
}: {
  simuladoId: number;
  simulado: Simulado;
  itens: ItemSimulado[];
  onFinalizado: () => void;
  // "revela" quando a prova chegou depois do esqueleto.
  revela: string;
}) {
  // Ao retomar uma prova, abre na primeira questão ainda em branco.
  const [idx, setIdx] = useState(() => Math.max(0, itens.findIndex((i) => !i.resposta_dada)));
  // Sentido da última navegação: a questão nova desliza da direita ao avançar
  // e da esquerda ao voltar. null = ainda não navegou (só esmaece).
  const [direcao, setDirecao] = useState<"frente" | "tras" | null>(null);
  const [respostasLocais, setRespostasLocais] = useState<Record<number, string>>(() => {
    const r: Record<number, string> = {};
    for (const item of itens) if (item.resposta_dada) r[item.id] = item.resposta_dada;
    // O que não chegou da outra vez vale mais que o servidor: é a escolha mais recente.
    return { ...r, ...retomarRespostasSimulado(simuladoId) };
  });
  const { pendentes, comFalha } = useRespostasSimuladoPendentes(simuladoId);
  const quantasPendentes = Object.keys(pendentes).length;
  const [erroFinalizar, setErroFinalizar] = useState<string | null>(null);
  const [marcadasLocais, setMarcadasLocais] = useState<Set<number>>(
    () => new Set(itens.filter((i) => i.marcada).map((i) => i.id)),
  );
  const [dialogoAberto, setDialogoAberto] = useState(false);
  const [mapaAberto, setMapaAberto] = useState(false);
  const [finalizando, setFinalizando] = useState(false);
  // Desde quando a questão atual está na tela; null antes de montar e com a aba escondida.
  const entrouEm = useRef<number | null>(null);
  const queryClient = useQueryClient();

  async function finalizarAgora() {
    if (finalizando) return;
    setFinalizando(true);
    setErroFinalizar(null);
    try {
      // Fechar antes de as respostas chegarem as deixaria em branco no resultado.
      const faltam = await esvaziarRespostasSimulado(simuladoId);
      if (faltam > 0) {
        setErroFinalizar(
          `${faltam} resposta${faltam !== 1 ? "s" : ""} ainda não ${faltam !== 1 ? "chegaram" : "chegou"} ao servidor. A prova segue aberta.`,
        );
        setDialogoAberto(true);
        setFinalizando(false);
        return;
      }
      // O tempo da última questão chega antes de o simulado fechar para ele.
      await enviarTempo(simuladoId, itens[idx].id, entrouEm);
      entrouEm.current = null;
      const { ganhos } = await finalizarOuConferir(simuladoId);
      guardarGanhosDeProva(simuladoId, ganhos);
      // Sem isso, o Resultado monta com o cache de ANTES de responder
      // qualquer coisa (mesma queryKey, staleTime padrão) e mostra "não
      // respondida"/gabarito ausente por um instante até um refetch em
      // segundo plano corrigir sozinho — invalidar e esperar aqui evita
      // esse flash de dado errado.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["simulado-itens", simuladoId] }),
        queryClient.invalidateQueries({ queryKey: ["simulado", simuladoId] }),
        queryClient.invalidateQueries({ queryKey: ["simulado-em-andamento"] }),
        queryClient.invalidateQueries({ queryKey: ["simulados-historico"] }),
        // A lista de provas mostra a nota da última vez em cada prova e bloco.
        queryClient.invalidateQueries({ queryKey: ["simulados-edicoes"] }),
        // O anel e o menu da conta leem o nível do `/me`.
        queryClient.invalidateQueries({ queryKey: ["me"] }),
      ]);
      onFinalizado();
    } catch {
      // Só vai para o resultado com a prova fechada de verdade. Aqui ela segue aberta,
      // com a tela como estava, e dá para tentar de novo.
      setErroFinalizar("Não deu para finalizar agora. A prova segue aberta.");
      setDialogoAberto(true);
      setFinalizando(false);
    }
  }

  const restanteSeg = useCronometroRegressivo(simulado.iniciado_em, simulado.tempo_limite_min, finalizarAgora);
  const tempoAcabou = restanteSeg <= 0;

  // A cor do cronômetro avisa quem olha; quem ouve recebe a frase, uma vez por faixa.
  const faixa = faixaDoTempo(restanteSeg);
  const faixaAnunciada = useRef<FaixaTempo | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; urgente: boolean } | null>(null);
  useEffect(() => {
    const texto = avisoDaFaixa(faixaAnunciada.current, faixa);
    faixaAnunciada.current = faixa;
    if (texto) setAviso({ texto, urgente: avisoUrgente(faixa) });
  }, [faixa]);

  // O tempo acabou e não deu para fechar: tenta sozinha, porque ela não tem mais o que fazer.
  useEffect(() => {
    if (!tempoAcabou || !erroFinalizar || finalizando) return;
    const timer = setTimeout(() => void finalizarAgora(), 15_000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tempoAcabou, erroFinalizar, finalizando]);

  const itemAtual = itens[idx];
  const respostaAtual = respostasLocais[itemAtual.id] ?? null;
  const marcadaAtual = marcadasLocais.has(itemAtual.id);
  const emBranco = itens.length - Object.keys(respostasLocais).length;

  // Sair da questão (para outra ou para fora da prova) e esconder a aba mandam o
  // tempo dela; a aba voltando recomeça a contagem.
  const questaoId = itemAtual.id;
  useEffect(() => {
    if (entrouEm.current === null && !document.hidden) entrouEm.current = Date.now();
    function aoMudarVisibilidade() {
      if (document.hidden) enviarTempo(simuladoId, questaoId, entrouEm);
      else entrouEm.current = Date.now();
    }
    document.addEventListener("visibilitychange", aoMudarVisibilidade);
    return () => {
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
      enviarTempo(simuladoId, questaoId, entrouEm);
    };
  }, [simuladoId, questaoId]);

  function irPara(destino: number) {
    setMapaAberto(false);
    const i = Math.min(itens.length - 1, Math.max(0, destino));
    if (i === idx) return;
    setDirecao(i > idx ? "frente" : "tras");
    setIdx(i);
    rolarParaTopo();
  }

  // Arrastar a questão para o lado troca de questão, como Anterior e Próxima.
  // Um toque que vira arrasto não marca a alternativa embaixo do dedo.
  const arrastarQuestao = useArrastoLateral(
    { frente: idx < itens.length - 1, tras: idx > 0 },
    (sentido) => irPara(sentido === "frente" ? idx + 1 : idx - 1),
  );

  function responder(letra: string) {
    if (tempoAcabou) return;
    setRespostasLocais((prev) => ({ ...prev, [itemAtual.id]: letra }));
    // A falha não trava a prova: a resposta fica guardada e segue tentando, e a tela
    // avisa enquanto ela não chega (lib/respostasSimulado.ts).
    enviarRespostaSimulado(simuladoId, itemAtual.id, letra);
  }

  function alternarMarcacao() {
    const estava = marcadasLocais.has(itemAtual.id);
    setMarcadasLocais((prev) => {
      const novo = new Set(prev);
      if (estava) novo.delete(itemAtual.id);
      else novo.add(itemAtual.id);
      return novo;
    });
    const chamada = estava
      ? api.delete(`/questoes/${itemAtual.id}/marcar`)
      : api.post(`/questoes/${itemAtual.id}/marcar`);
    chamada.catch(() => {
      setMarcadasLocais((prev) => {
        const novo = new Set(prev);
        if (estava) novo.add(itemAtual.id);
        else novo.delete(itemAtual.id);
        return novo;
      });
    });
  }

  // DESIGN_TRIAGEM.md §6: t2 com menos de 10 min, t1 com menos de 1 min — como
  // fundo cheio, porque laranja em texto sobre branco não passa em contraste.
  const estadoTempo =
    restanteSeg < 60 ? "bg-t1 text-t1-on" : restanteSeg < 600 ? "bg-t2 text-t2-on" : "text-ink";
  // Sem o tema durante a prova (TemaDoCaso): o resultado mostra.
  const recorte = [itemAtual.area, itemAtual.especialidade].filter(Boolean).join(" · ");
  // Na linha de procedência, a edição sem o bloco: o que situa a questão é o número no caderno.
  const edicao = simulado.edicao && simulado.banca ? nomeEdicao(simulado.banca, simulado.edicao) : null;
  const prova = edicao
    ? [edicao, itemAtual.numero_prova ? `questão ${itemAtual.numero_prova} do caderno` : null].filter(Boolean).join(" · ")
    : [itemAtual.banca, itemAtual.ano].filter(Boolean).join(" ");
  const entradaQuestao =
    direcao === "frente" ? "animate-entrar-frente" : direcao === "tras" ? "animate-entrar-tras" : "animate-desvanecer";

  return (
    <>
      <BarraFoco>
        <span className="hidden text-[14.5px] text-ink-2 xl:block">{nomeProvaOficial(simulado) ?? "Simulado"}</span>
        <span className="ml-auto hidden shrink-0 text-[14px] font-semibold tabular-nums sm:block">
          Questão {idx + 1} de {itens.length}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2 sm:ml-0">
          <span
            role="timer"
            aria-label={`Tempo restante: ${formatarTempoRestante(restanteSeg)}`}
            className={`rounded-btn px-2.5 py-1 text-[24px] font-extrabold leading-none tabular-nums transition-colors duration-desliza [font-stretch:85%] ${estadoTempo}`}
          >
            {formatarTempoRestante(restanteSeg)}
          </span>
          <button
            type="button"
            onClick={alternarMarcacao}
            aria-pressed={marcadaAtual}
            // No celular o botão é só a bandeira: sem isto o leitor de tela não tinha nome para ler.
            aria-label="Marcar questão"
            className={`flex h-9 items-center gap-1.5 rounded-btn border px-3 text-[14px] font-medium transition duration-hover ${PRESSAO} ${
              marcadaAtual ? "border-t3 bg-t3-soft text-ink" : "border-line text-ink-2 hover:border-muted"
            }`}
          >
            <TrocaIcone
              ligado={marcadaAtual}
              ativo={<Flag size={16} strokeWidth={2} fill="currentColor" />}
              inativo={<Flag size={16} strokeWidth={2} />}
            />
            <span className="hidden sm:inline">{marcadaAtual ? "Marcada" : "Marcar"}</span>
          </button>
          <button
            type="button"
            onClick={() => setDialogoAberto(true)}
            className={`flex h-9 items-center rounded-btn bg-ink px-3.5 text-[14px] font-semibold text-onink transition duration-hover hover:opacity-90 ${PRESSAO}`}
          >
            Finalizar
          </button>
        </div>
      </BarraFoco>

      <div className={`mx-auto flex max-w-[680px] flex-col gap-5 ${revela}`}>
        {comFalha && quantasPendentes > 0 && (
          <p role="status" className="flex items-start gap-2.5 rounded-card border border-line bg-surface px-4 py-3 text-apoio text-ink-2">
            <span className="mt-1.5 h-2 w-2 shrink-0 animate-pulse rounded-pill bg-t2" aria-hidden="true" />
            {quantasPendentes} resposta{quantasPendentes !== 1 && "s"} ainda não {quantasPendentes !== 1 ? "chegaram" : "chegou"} ao
            servidor. {quantasPendentes !== 1 ? "Estão guardadas" : "Está guardada"} neste aparelho e {quantasPendentes !== 1 ? "vão" : "vai"} sozinha{quantasPendentes !== 1 && "s"} quando a conexão voltar.
          </p>
        )}
        <div key={itemAtual.item_id} ref={arrastarQuestao} className={`flex flex-col gap-5 ${entradaQuestao}`}>
          <div className="flex items-end justify-between gap-6">
            <div className="flex flex-col gap-1">
              <span className="rotulo text-muted">Questão</span>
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
            <TextoEnunciado texto={itemAtual.enunciado} />
            {itemAtual.tem_imagem && (
              <ImagemQuestao questaoId={itemAtual.id} alt="Imagem da questão" />
            )}

            <div className="flex flex-col gap-2">
              {Object.keys(itemAtual.alternativas).map((letra) => (
                <AlternativaLinha
                  key={letra}
                  letra={letra}
                  texto={itemAtual.alternativas[letra]}
                  estado={letra === respostaAtual ? "selecionada" : "normal"}
                  disabled={tempoAcabou}
                  onClick={() => responder(letra)}
                />
              ))}
            </div>

            {/* No celular a faixa gruda no pé da tela enquanto o enunciado rola, como a
                ação da vez do Praticar; antes, num enunciado longo, Anterior e Próxima
                sumiam no fim do cartão. As setas perdem o texto para caber, no meio,
                "Questão X de Y", que abre o mapa (a barra de cima não tem lugar para ela). */}
            <div
              className={`flex items-center justify-between gap-2 border-t border-line-soft pt-6 sm:gap-3 ${ACAO_DA_VEZ} max-sm:pb-[calc(0.75rem_+_env(safe-area-inset-bottom))]`}
            >
              <button
                type="button"
                onClick={() => irPara(idx - 1)}
                disabled={idx <= 0}
                className={`group ${BOTAO_SECUNDARIO} max-sm:w-12 max-sm:shrink-0 max-sm:px-0`}
              >
                <ArrowLeft
                  size={16}
                  strokeWidth={2}
                  className="transition-transform duration-toggle ease-suave group-enabled:group-hover:-translate-x-0.5"
                />
                <span className="max-sm:sr-only">Anterior</span>
              </button>
              <button
                type="button"
                onClick={() => setMapaAberto(true)}
                aria-haspopup="dialog"
                className={`${BOTAO_SECUNDARIO} min-w-0 flex-1 sm:hidden`}
              >
                <LayoutGrid size={16} strokeWidth={2} className="shrink-0 text-ink-2" />
                <span className="truncate font-semibold tabular-nums">
                  Questão {idx + 1} de {itens.length}
                </span>
                <span className="sr-only">. Abrir o mapa das questões.</span>
              </button>
              <button
                type="button"
                onClick={() => irPara(idx + 1)}
                disabled={idx >= itens.length - 1}
                className={`group ${BOTAO_SECUNDARIO} max-sm:w-12 max-sm:shrink-0 max-sm:px-0`}
              >
                <span className="max-sm:sr-only">Próxima</span>
                <ArrowRight
                  size={16}
                  strokeWidth={2}
                  className="transition-transform duration-toggle ease-suave group-enabled:group-hover:translate-x-0.5"
                />
              </button>
            </div>
          </div>
        </div>

        {/* No computador o mapa fica sob a questão; no celular ele abre na folha. */}
        <div className={`${CARTAO_CASO} p-5 max-sm:hidden`}>
          <MapaQuestoes
            rotulo="Ir para questão"
            itens={itens}
            atual={idx}
            respostas={respostasLocais}
            marcadas={marcadasLocais}
            pendentes={pendentes}
            comFalha={comFalha}
            emBranco={emBranco}
            onIr={irPara}
          />
        </div>

        {/* Fora do bloco com `key`: trocar de questão não pode recriar a região, ou o
            aviso se perde. Duas regiões porque mudar `aria-live` depois de montada
            não é respeitado por todo leitor de tela. */}
        <p className="sr-only" aria-live="polite">
          {aviso && !aviso.urgente ? aviso.texto : ""}
        </p>
        <p className="sr-only" aria-live="assertive">
          {aviso?.urgente ? aviso.texto : ""}
        </p>
      </div>

      <FolhaDeBaixo titulo="Ir para questão" aberto={mapaAberto} onFechar={() => setMapaAberto(false)}>
        <MapaQuestoes
          itens={itens}
          atual={idx}
          respostas={respostasLocais}
          marcadas={marcadasLocais}
          pendentes={pendentes}
          comFalha={comFalha}
          emBranco={emBranco}
          onIr={irPara}
          noCelular
        />
      </FolhaDeBaixo>

      <Dialog
        titulo={tempoAcabou ? "O tempo acabou" : "Finalizar simulado"}
        aberto={dialogoAberto}
        // Com o tempo esgotado não há prova para voltar: só falta fechar.
        onFechar={() => {
          if (!tempoAcabou) setDialogoAberto(false);
        }}
      >
        {erroFinalizar && (
          <p role="alert" className="mb-3 text-apoio font-medium text-t1">
            {erroFinalizar}
            {tempoAcabou && " Tentamos de novo sozinhos a cada 15 segundos."}
          </p>
        )}
        <p className="text-corpo text-ink-2">
          {emBranco > 0 ? (
            <>
              <strong className="text-ink">{emBranco}</strong> {emBranco === 1 ? "questão vai ficar" : "questões vão ficar"} em
              branco. Essa ação não pode ser desfeita.
            </>
          ) : (
            "Todas as questões foram respondidas. Essa ação não pode ser desfeita."
          )}
        </p>
        <div className="mt-6 flex gap-2">
          {!tempoAcabou && (
            <button type="button" onClick={() => setDialogoAberto(false)} className={`${BOTAO_SECUNDARIO} flex-1`}>
              Voltar à prova
            </button>
          )}
          {/* Entregar a prova não se desfaz: em vez de um segundo clique, segurar,
              como na página inicial. Tentar de novo depois de um erro, ou com o
              tempo esgotado, é um clique só: aí a prova já está decidida. */}
          {tempoAcabou || erroFinalizar || finalizando ? (
            <button type="button" onClick={finalizarAgora} disabled={finalizando} className={`${BOTAO_PRIMARIO} flex-1`}>
              {finalizando ? "Finalizando…" : erroFinalizar ? "Tentar de novo" : "Finalizar simulado"}
            </button>
          ) : (
            <SegurarParaEntregar
              onEntregar={() => void finalizarAgora()}
              descritoPor="segurar-entregar"
              className="flex-1"
            />
          )}
        </div>
        {!tempoAcabou && !erroFinalizar && !finalizando && (
          <p id="segurar-entregar" className="mt-2 text-right text-apoio text-muted">
            Segure o botão por um segundo para entregar.
          </p>
        )}
      </Dialog>
    </>
  );
}
