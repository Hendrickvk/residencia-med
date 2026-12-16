import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight, Check } from "lucide-react";
import { useState } from "react";
import { ConviteCondutaMais } from "../../components/ConviteCondutaMais";
import { Dialog } from "../../components/Dialog";
import { api } from "../../lib/api";
import { useMe } from "../../lib/auth";
import { useAreas, useAnos, useBancas, useEspecialidades, useTemas, useTiposPergunta } from "../../lib/catalogo";
import { BOTAO_PRIMARIO, CAMPO, CARTAO, PRESSAO } from "../../lib/estilos";
import { atraso } from "../../lib/movimento";
import { usePainel } from "../../lib/painel";
import { contaGratis, soLivre } from "../../lib/plano";
import { CLASSES_NIVEL, MINIMO_AMOSTRA, nivelTriagem } from "../../lib/triagem";
import type { FiltrosPratica, PrioridadeEstudo } from "../../lib/types";

interface Props {
  onIniciar: (filtros: FiltrosPratica) => void;
  areaInicial?: number;
  // O recorte da última sessão começada aqui (ultimoRecorte.ts).
  recorteInicial?: FiltrosPratica | null;
}

const QUANTIDADES = [10, 20, 30, 50];

// Sessão aberta pela sugestão de tema: 10 casos, como no Painel.
const QUANTIDADE_TEMA = 10;
// Sessão aberta pela sugestão de refazer os erros.
const QUANTIDADE_ERROS = 20;

type Folha = "quantidade" | "onde" | "prova" | "casos";
type QuaisCasos = "todos" | "novos" | "erros";

const QUAIS: { valor: QuaisCasos; frase: string; rotulo: string; detalhe: string }[] = [
  { valor: "todos", frase: "incluindo os que já fiz", rotulo: "Novos e repetidos", detalhe: "Todos os casos do recorte" },
  { valor: "novos", frase: "só casos novos", rotulo: "Só casos novos", detalhe: "Pula o que você já respondeu" },
  { valor: "erros", frase: "só os que errei", rotulo: "Só os que errei", detalhe: "Os casos em que sua resposta foi errada" },
];

type Recorte = Omit<FiltrosPratica, "quantidade">;

function contar(recorte: Recorte) {
  return api.get<{ total: number }>("/praticar/contagem", recorte);
}

// Escolha de uma sessão do Praticar (13/12/2026). Era um formulário de cinco listas,
// botões e dois interruptores, igual ao de qualquer sistema e sem nada da aluna, e o
// Hendrick achou genérico. Agora a tela abre com até três sessões prontas, tiradas do
// desempenho dela (a última, o tema que mais rende ponto, os erros), e embaixo uma
// frase para montar a sua: cada parte sublinhada abre uma folha com as opções.
export default function Configurador({ onIniciar, areaInicial, recorteInicial }: Props) {
  // Conta grátis (cobrança ligada): só área e banca. A última sessão pode ter
  // vindo de antes, com tema ou ano: começa sem eles, em vez de num 403.
  const { data: me } = useMe();
  const gratis = contaGratis(me?.plano);
  const r = gratis && recorteInicial ? soLivre(recorteInicial) : recorteInicial;
  const [areaId, setAreaId] = useState<number | undefined>(areaInicial ?? r?.area_id);
  const [especialidadeId, setEspecialidadeId] = useState<number | undefined>(r?.especialidade_id);
  const [subtopicoId, setSubtopicoId] = useState<number | undefined>(r?.subtopico_id);
  const [tipoPergunta, setTipoPergunta] = useState<string | undefined>(r?.tipo_pergunta);
  const [banca, setBanca] = useState<string | undefined>(r?.banca);
  const [ano, setAno] = useState<number | undefined>(r?.ano);
  const [quantidade, setQuantidade] = useState(r && QUANTIDADES.includes(r.quantidade) ? r.quantidade : 20);
  // Antes eram dois interruptores, e os dois juntos ("só erros" e "sem os já
  // respondidos") davam sempre zero: agora é uma escolha só.
  const [quais, setQuais] = useState<QuaisCasos>(r?.apenas_erros ? "erros" : r?.excluir_respondidas ? "novos" : "todos");
  const [folha, setFolha] = useState<Folha | null>(null);

  // Recorte sem a quantidade: ela corta a fila, não muda o que existe no banco.
  const recorte: Recorte = {
    area_id: areaId,
    especialidade_id: especialidadeId,
    subtopico_id: subtopicoId,
    tipo_pergunta: tipoPergunta,
    banca,
    ano,
    apenas_erros: quais === "erros",
    excluir_respondidas: quais === "novos",
  };
  // Chave exclusiva desta tela (a armadilha do CLAUDE.md sobre queryKey
  // compartilhada) e o número anterior no lugar do vazio enquanto recarrega,
  // para ele não piscar a cada escolha.
  const { data: contagem } = useQuery({
    queryKey: ["praticar-contagem", recorte],
    queryFn: () => contar(recorte),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const total = contagem?.total;
  const naFila = total === undefined ? quantidade : Math.min(quantidade, total);

  const { data: areas } = useAreas();
  const { data: especialidades } = useEspecialidades(areaId);
  const { data: temas } = useTemas(areaId, especialidadeId);
  const { data: tipos } = useTiposPergunta();
  const { data: bancas } = useBancas();
  const { data: anos } = useAnos();
  const { data: painel } = usePainel();

  // Só especialidades e temas com casos: escolher um vazio levaria direto ao "nenhum caso encontrado".
  const especialidadesComCasos = especialidades?.filter((e) => e.total_questoes > 0);
  const temasComCasos = temas?.filter((t) => t.total_questoes > 0);
  const nomeArea = areas?.find((a) => a.id === areaId)?.nome;
  const nomeEspecialidade = especialidades?.find((e) => e.id === especialidadeId)?.nome;
  const nomeTema = temas?.find((t) => t.id === subtopicoId)?.nome;

  // Cada nível depende do anterior: trocar a área ou a especialidade limpa o que vinha abaixo.
  function escolherArea(id: number | undefined) {
    setAreaId(id);
    escolherEspecialidade(undefined);
  }
  function escolherEspecialidade(id: number | undefined) {
    setEspecialidadeId(id);
    setSubtopicoId(undefined);
  }
  function limpar() {
    escolherArea(undefined);
    setTipoPergunta(undefined);
    setBanca(undefined);
    setAno(undefined);
    setQuais("todos");
  }
  const mexido = Boolean(areaId || tipoPergunta || banca || ano || quais !== "todos");

  const sugestoes = useSugestoes(r, areaInicial, painel?.prioridades[0], gratis);

  // ---------- A frase ----------
  const onde = nomeTema ?? nomeEspecialidade ?? nomeArea ?? "todas as áreas";
  const prova = banca && ano ? `${banca} ${ano}` : banca ? banca : ano ? `provas de ${ano}` : "qualquer prova";
  const fraseQuais = QUAIS.find((q) => q.valor === quais)?.frase;

  // O acerto dela por área, como no quadro de triagem do Painel: só com amostra que diga algo.
  function acertoDaArea(id: number) {
    const a = painel?.por_area.find((p) => p.area_id === id);
    return a && a.total >= MINIMO_AMOSTRA ? a.pct_acerto : null;
  }

  return (
    <div className="mx-auto flex max-w-[680px] flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-titulo">Praticar</h1>
        <p className="text-corpo text-ink-2">
          {sugestoes.length > 0 ? "Comece por uma sugestão ou monte a sua sessão." : "Monte a sua sessão."}
        </p>
      </div>

      {sugestoes.length > 0 && (
        <div className={`grid grid-cols-1 gap-3 ${sugestoes.length > 1 ? "md:grid-cols-2" : ""}`}>
          {sugestoes.map((s, i) => (
            <button
              key={s.chave}
              type="button"
              onClick={() => onIniciar(s.filtros)}
              className={`group flex animate-entrar flex-col gap-1.5 p-5 text-left ${CARTAO} transition duration-hover ease-brand hover:shadow-caso-sobe dark:hover:border-muted dark:hover:shadow-none ${PRESSAO} ${
                sugestoes.length === 3 && i === 0 ? "md:col-span-2" : ""
              }`}
              style={atraso(i + 1, 50)}
            >
              <span className="text-apoio text-muted">{s.motivo}</span>
              <span className="text-bloco text-ink">{s.titulo}</span>
              {s.texto && <span className="text-[14.5px] leading-snug text-ink-2">{s.texto}</span>}
              {s.dominio !== undefined && (
                <span className="mt-1 flex items-center gap-2 text-apoio tabular-nums text-muted">
                  Seu domínio
                  <span className="h-1.5 flex-1 overflow-hidden rounded-pill bg-line-soft">
                    <span
                      className={`block h-full rounded-pill ${CLASSES_NIVEL[nivelTriagem(s.dominio)].cheio}`}
                      style={{ width: `${Math.max(2, s.dominio)}%` }}
                    />
                  </span>
                  {Math.round(s.dominio)}%
                </span>
              )}
              <span className="mt-auto flex items-center justify-between gap-3 pt-2 text-[15px] font-semibold text-ink">
                {s.filtros.quantidade} {s.filtros.quantidade === 1 ? "caso" : "casos"}
                <ArrowRight
                  size={18}
                  strokeWidth={2}
                  aria-hidden="true"
                  className="transition-transform duration-toggle ease-suave group-hover:translate-x-0.5"
                />
              </span>
            </button>
          ))}
        </div>
      )}

      <section className="flex flex-col gap-2" aria-label="Montar a sua sessão">
        {sugestoes.length > 0 && <span className="rotulo px-0.5 text-muted">Ou monte a sua</span>}
        <div className={`flex flex-col gap-5 p-6 md:p-8 ${CARTAO}`}>
          <p className="font-display text-[22px] font-bold leading-[1.6] tracking-[-0.006em] text-ink-2 md:text-[26px]">
            Quero <Palavra onClick={() => setFolha("quantidade")}>{quantidade} casos</Palavra> de{" "}
            <Palavra onClick={() => setFolha("onde")}>{onde}</Palavra>, de{" "}
            <Palavra onClick={() => setFolha("prova")}>{prova}</Palavra>,{" "}
            <Palavra onClick={() => setFolha("casos")}>
              {fraseQuais}
              {tipoPergunta && `, só ${tipoPergunta.toLowerCase()}`}
            </Palavra>
            .
          </p>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            {/* A contagem responde a cada escolha: antes só se descobria o tamanho
                do recorte depois de começar a sessão, ou no "nenhum caso". */}
            <span aria-live="polite" className="text-apoio tabular-nums text-muted">
              {total === undefined
                ? "Contando os casos…"
                : total === 0
                  ? "Nenhum caso nesse recorte"
                  : `${total.toLocaleString("pt-BR")} ${total === 1 ? "caso" : "casos"} nesse recorte`}
            </span>
            {mexido && (
              <button
                type="button"
                onClick={limpar}
                className="min-h-[44px] text-apoio font-medium text-muted transition duration-hover hover:text-ink"
              >
                Começar do zero
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={total === 0}
            onClick={() => onIniciar({ ...recorte, quantidade })}
            className={`group ${BOTAO_PRIMARIO} w-full sm:w-auto sm:self-end`}
          >
            Começar {naFila} {naFila === 1 ? "caso" : "casos"}
            <ArrowRight
              size={18}
              strokeWidth={2}
              className="transition-transform duration-toggle ease-suave group-hover:translate-x-0.5"
            />
          </button>
        </div>
        <p className="px-0.5 text-apoio text-muted">Toque nas partes sublinhadas para trocar.</p>
      </section>

      <Dialog titulo="Quantos casos" aberto={folha === "quantidade"} onFechar={() => setFolha(null)}>
        <div role="radiogroup" aria-label="Quantos casos" className="grid grid-cols-4 gap-2">
          {QUANTIDADES.map((q) => (
            <button
              key={q}
              type="button"
              role="radio"
              aria-checked={quantidade === q}
              onClick={() => {
                setQuantidade(q);
                setFolha(null);
              }}
              className={`h-14 rounded-card border font-display text-[22px] font-extrabold tabular-nums transition duration-hover ease-brand ${PRESSAO} ${
                quantidade === q ? "border-ink bg-ink text-onink" : "border-line bg-surface text-ink hover:border-muted"
              }`}
            >
              {q}
            </button>
          ))}
        </div>
      </Dialog>

      <Dialog titulo="De onde" aberto={folha === "onde"} onFechar={() => setFolha(null)}>
        <div className="flex flex-col gap-5">
          <div role="radiogroup" aria-label="Área" className="flex flex-col">
            <Opcao marcada={areaId === undefined} onClick={() => escolherArea(undefined)}>
              Todas as áreas
            </Opcao>
            {areas?.map((a) => {
              const pct = acertoDaArea(a.id);
              return (
                <Opcao
                  key={a.id}
                  marcada={areaId === a.id}
                  onClick={() => escolherArea(a.id)}
                  extra={
                    pct !== null && (
                      <span className="flex w-28 shrink-0 flex-col gap-1 text-right">
                        <span className="h-1.5 overflow-hidden rounded-pill bg-line-soft">
                          <span
                            className={`block h-full rounded-pill ${CLASSES_NIVEL[nivelTriagem(pct)].cheio}`}
                            style={{ width: `${Math.max(2, pct)}%` }}
                          />
                        </span>
                        <span className="text-[12.5px] tabular-nums text-muted">você acerta {Math.round(pct)}%</span>
                      </span>
                    )
                  }
                >
                  {a.nome}
                </Opcao>
              );
            })}
          </div>

          {areaId !== undefined && gratis && (
            <ConviteCondutaMais mensagem="Escolher a especialidade e o tema é do Conduta+." />
          )}
          {areaId !== undefined && !gratis && (
            <div className="grid grid-cols-1 gap-4">
              <label htmlFor="filtro-especialidade" className="flex flex-col gap-1.5">
                <span className="rotulo text-muted">Especialidade</span>
                <select
                  id="filtro-especialidade"
                  className={CAMPO}
                  value={especialidadeId ?? ""}
                  onChange={(e) => escolherEspecialidade(e.target.value ? Number(e.target.value) : undefined)}
                >
                  <option value="">Todas</option>
                  {especialidadesComCasos?.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.nome} ({e.total_questoes})
                    </option>
                  ))}
                </select>
              </label>
              {/* Linha inteira: há nomes de tema com mais de 50 caracteres. */}
              <label htmlFor="filtro-tema" className="flex flex-col gap-1.5">
                <span className="rotulo text-muted">Tema</span>
                <select
                  id="filtro-tema"
                  className={CAMPO}
                  value={subtopicoId ?? ""}
                  disabled={!especialidadeId}
                  onChange={(e) => setSubtopicoId(e.target.value ? Number(e.target.value) : undefined)}
                >
                  <option value="">{especialidadeId ? "Todos" : "Escolha a especialidade primeiro"}</option>
                  {temasComCasos?.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.nome} ({t.total_questoes})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <Pronto onClick={() => setFolha(null)} />
        </div>
      </Dialog>

      <Dialog titulo="Que prova" aberto={folha === "prova"} onFechar={() => setFolha(null)}>
        <div className="flex flex-col gap-5">
          <div role="radiogroup" aria-label="Banca" className="flex flex-col">
            <Opcao marcada={banca === undefined} onClick={() => setBanca(undefined)}>
              Qualquer prova
            </Opcao>
            {bancas?.map((b) => (
              <Opcao key={b} marcada={banca === b} onClick={() => setBanca(b)}>
                {b}
              </Opcao>
            ))}
          </div>
          {gratis ? (
            <ConviteCondutaMais mensagem="Escolher o ano da prova é do Conduta+." />
          ) : (
          <label htmlFor="filtro-ano" className="flex flex-col gap-1.5">
            <span className="rotulo text-muted">Ano</span>
            <select
              id="filtro-ano"
              className={CAMPO}
              value={ano ?? ""}
              disabled={anos !== undefined && anos.length === 0}
              onChange={(e) => setAno(e.target.value ? Number(e.target.value) : undefined)}
            >
              <option value="">Todos</option>
              {anos?.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </label>
          )}
          <Pronto onClick={() => setFolha(null)} />
        </div>
      </Dialog>

      <Dialog titulo="Quais casos" aberto={folha === "casos"} onFechar={() => setFolha(null)}>
        <div className="flex flex-col gap-5">
          <div role="radiogroup" aria-label="Quais casos" className="flex flex-col">
            {QUAIS.filter((q) => !gratis || q.valor === "todos").map((q) => (
              <Opcao key={q.valor} marcada={quais === q.valor} onClick={() => setQuais(q.valor)} detalhe={q.detalhe}>
                {q.rotulo}
              </Opcao>
            ))}
          </div>
          {gratis && (
            <ConviteCondutaMais mensagem="Só os novos, só os que errou e o tipo de pergunta são do Conduta+." />
          )}
          {tipos && !gratis && (
            <div className="flex flex-col gap-2">
              <span className="rotulo text-muted">Tipo de pergunta</span>
              <div role="radiogroup" aria-label="Tipo de pergunta" className="flex flex-wrap gap-2">
                {[undefined, ...tipos].map((t) => (
                  <button
                    key={t ?? "todos"}
                    type="button"
                    role="radio"
                    aria-checked={tipoPergunta === t}
                    onClick={() => setTipoPergunta(t)}
                    className={`h-11 min-w-[56px] rounded-btn border px-4 text-[15px] font-semibold transition duration-hover ease-brand ${PRESSAO} ${
                      tipoPergunta === t ? "border-ink bg-ink text-onink" : "border-line bg-surface text-ink-2 hover:border-muted"
                    }`}
                  >
                    {t ?? "Todos"}
                  </button>
                ))}
              </div>
            </div>
          )}
          <Pronto onClick={() => setFolha(null)} />
        </div>
      </Dialog>
    </div>
  );
}

// Uma parte da frase que se troca: sublinhada, como um link, e grande o bastante para o dedo.
function Palavra({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-etq px-px text-ink underline decoration-t5 decoration-2 underline-offset-[6px] transition duration-hover hover:decoration-[3px] active:bg-t5-soft"
    >
      {children}
    </button>
  );
}

function Opcao({
  marcada,
  onClick,
  detalhe,
  extra,
  children,
}: {
  marcada: boolean;
  onClick: () => void;
  detalhe?: string;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={marcada}
      onClick={onClick}
      className="flex min-h-[52px] items-center gap-3 border-t border-line-soft py-2.5 text-left first:border-t-0"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-corpo text-ink">{children}</span>
        {detalhe && <span className="text-apoio text-muted">{detalhe}</span>}
      </span>
      {extra}
      <Check
        size={20}
        strokeWidth={2.5}
        aria-hidden="true"
        className={`shrink-0 text-t5 transition-opacity duration-hover ${marcada ? "opacity-100" : "opacity-0"}`}
      />
    </button>
  );
}

function Pronto({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`${BOTAO_PRIMARIO} w-full`}>
      Pronto
    </button>
  );
}

interface Sugestao {
  chave: string;
  motivo: string;
  titulo: string;
  texto?: string;
  dominio?: number;
  filtros: FiltrosPratica;
}

// Até três sessões prontas, na ordem em que valem mais: a última que ela começou, o tema
// em que mais ganha pontos (o primeiro das prioridades do Painel) e os erros para
// refazer. Cada uma só aparece quando há dados que a sustentem.
function useSugestoes(
  r: FiltrosPratica | null | undefined,
  areaInicial: number | undefined,
  prioridade: PrioridadeEstudo | undefined,
  gratis: boolean,
): Sugestao[] {
  // Vindo do Painel com uma área escolhida, a "última sessão" não é o que ela quer agora.
  const ultima = areaInicial === undefined && r ? r : null;
  const temFiltro = Boolean(
    ultima &&
      (ultima.area_id || ultima.tipo_pergunta || ultima.banca || ultima.ano || ultima.apenas_erros || ultima.excluir_respondidas),
  );
  const { data: areas } = useAreas();
  const { data: especialidades } = useEspecialidades(temFiltro ? ultima?.area_id : undefined);
  const { data: temas } = useTemas(temFiltro ? ultima?.area_id : undefined, temFiltro ? ultima?.especialidade_id : undefined);

  const recorteUltima: Recorte = {
    area_id: ultima?.area_id,
    especialidade_id: ultima?.especialidade_id,
    subtopico_id: ultima?.subtopico_id,
    tipo_pergunta: ultima?.tipo_pergunta,
    banca: ultima?.banca,
    ano: ultima?.ano,
    apenas_erros: ultima?.apenas_erros ?? false,
    excluir_respondidas: ultima?.excluir_respondidas ?? false,
    apenas_marcadas: ultima?.apenas_marcadas,
  };
  const { data: contagemUltima } = useQuery({
    queryKey: ["praticar-contagem", recorteUltima],
    queryFn: () => contar(recorteUltima),
    enabled: temFiltro,
    staleTime: 30_000,
  });
  const soErros: Recorte = { apenas_erros: true, excluir_respondidas: false };
  const { data: contagemErros } = useQuery({
    queryKey: ["praticar-contagem", soErros],
    queryFn: () => contar(soErros),
    // Refazer os erros é do Conduta+: na conta grátis o cartão nem aparece.
    enabled: !gratis,
    staleTime: 30_000,
  });

  const lista: Sugestao[] = [];

  if (ultima && temFiltro && contagemUltima && contagemUltima.total > 0) {
    const nome =
      temas?.find((t) => t.id === ultima.subtopico_id)?.nome ??
      especialidades?.find((e) => e.id === ultima.especialidade_id)?.nome ??
      areas?.find((a) => a.id === ultima.area_id)?.nome ??
      ultima.tipo_pergunta ??
      ultima.banca ??
      (ultima.apenas_erros ? "Seus erros" : "Sua última sessão");
    const n = contagemUltima.total;
    lista.push({
      chave: "ultima",
      motivo: "Continuar de onde parou",
      titulo: nome,
      texto: `O recorte da sua última sessão, com ${n.toLocaleString("pt-BR")} ${n === 1 ? "caso" : "casos"}.`,
      filtros: { ...ultima, quantidade: Math.min(ultima.quantidade, n) },
    });
  }

  if (prioridade && prioridade.questoes_banco > 0 && prioridade.subtopico_id !== ultima?.subtopico_id) {
    lista.push({
      chave: "prioridade",
      motivo: "Onde você ganha mais pontos",
      titulo: prioridade.tema,
      texto:
        prioridade.total_provas > 0
          ? `${prioridade.especialidade}. Caiu em ${prioridade.provas} de ${prioridade.total_provas} provas do INEP.`
          : prioridade.especialidade,
      dominio: prioridade.dominio_estimado,
      filtros: {
        area_id: prioridade.area_id,
        especialidade_id: prioridade.especialidade_id,
        subtopico_id: prioridade.subtopico_id,
        apenas_erros: false,
        excluir_respondidas: false,
        quantidade: Math.min(QUANTIDADE_TEMA, prioridade.questoes_banco),
      },
    });
  }

  const nErros = contagemErros?.total ?? 0;
  // Se a última sessão já era "todos os erros", o primeiro cartão faz o mesmo.
  const ultimaEraErros = ultima?.apenas_erros && !ultima.area_id && !ultima.banca && !ultima.ano && !ultima.tipo_pergunta;
  if (!gratis && nErros > 0 && !(temFiltro && ultimaEraErros)) {
    lista.push({
      chave: "erros",
      motivo: "Refazer",
      titulo: nErros === 1 ? "O caso que você errou" : `Os ${nErros.toLocaleString("pt-BR")} casos que você errou`,
      texto: "De todas as áreas, para fixar o que faltou.",
      filtros: { ...soErros, quantidade: Math.min(QUANTIDADE_ERROS, nErros) },
    });
  }

  return lista;
}
