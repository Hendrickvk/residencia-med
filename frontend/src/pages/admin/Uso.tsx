import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { BOTAO_SECUNDARIO } from "../../lib/estilos";
import { FalhaAdmin } from "./FalhaAdmin";

// "Uso da plataforma" (`/admin`), no lugar da tela do Streamlit.

interface Conta {
  id: number;
  email: string;
  nome: string | null;
  confirmada: boolean;
  ultima_atividade: string | null;
  dias_ativos: number;
  respostas: number;
  revisoes: number;
  cartoes: number;
}

interface Suspeita {
  id: number;
  banca: string | null;
  edicao: string | null;
  numero_prova: number | null;
  resposta_correta: string;
  respostas: number;
  acerto: number;
  errada_mais_marcada: string | null;
  maioria_errada: number;
}

interface ErroApp {
  mensagem: string;
  vezes: number;
  contas: number;
  ultima: string;
  url: string | null;
  agente: string | null;
  pilha: string | null;
}

interface Uso {
  contas: { total: number; confirmadas: number; novas_7d: number };
  ativas: { hoje: number; "7d": number; "30d": number };
  ativas_por_dia: { dia: string; ativas: number }[];
  semana: { simulados: number; cartoes_criados: number; relatos: number };
  por_conta: Conta[];
  suspeitas: Suspeita[];
  erros: ErroApp[];
}

// As datas vêm no horário de Brasília e sem fuso: lidas como texto, não mudam de dia.
const diaMes = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const diaHora = (iso: string) => `${diaMes(iso)} ${iso.slice(11, 16)}`;

export default function AdminUso() {
  const { data, error, isLoading, isFetching, isPaused, refetch } = useQuery({
    queryKey: ["admin", "uso"],
    queryFn: () => api.get<Uso>("/admin/uso"),
  });
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [saindo, setSaindo] = useState(false);
  const [falhouSair, setFalhouSair] = useState(false);

  async function sairDoAdmin() {
    setSaindo(true);
    setFalhouSair(false);
    try {
      await api.post("/admin/sair");
      // Os e-mails das contas não ficam em cache depois de sair.
      queryClient.removeQueries({ queryKey: ["admin"] });
      navigate("/painel");
    } catch {
      setSaindo(false);
      setFalhouSair(true);
    }
  }

  if (isLoading) {
    return (
      <div className="flex flex-col gap-7">
        <div className="h-[46px] w-72 animate-pulse rounded-card bg-line-soft" />
        <div className="h-[120px] animate-pulse rounded-caso bg-line-soft" />
        <div className="h-[300px] animate-pulse rounded-caso bg-line-soft" />
      </div>
    );
  }

  // Sessão recusada esconde o que já estava na tela; uma falha de rede, não.
  const recusado = error instanceof ApiError && (error.status === 401 || error.status === 404);
  if (!data || recusado) {
    return <FalhaAdmin erro={error} ocupado={isFetching} pausado={isPaused} onTentarDeNovo={() => void refetch()} />;
  }

  const { contas, ativas, semana } = data;

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-center justify-between gap-3.5">
        <h1 className="text-titulo">Uso da plataforma.</h1>
        <div className="flex gap-3">
          <button type="button" onClick={() => void refetch()} disabled={isFetching} className={BOTAO_SECUNDARIO}>
            {isFetching ? "Atualizando…" : "Atualizar"}
          </button>
          <button type="button" onClick={() => void sairDoAdmin()} disabled={saindo} className={BOTAO_SECUNDARIO}>
            Sair do admin
          </button>
        </div>
      </div>
      {falhouSair && (
        <p role="alert" className="text-apoio text-ink">
          Não deu para sair do admin. Tente de novo.
        </p>
      )}
      <p className="max-w-[70ch] text-corpo text-ink-2">
        Estudo é resposta, caso revisado ou cartão avaliado: a mesma régua da ofensiva. As contas dos testes ficam de
        fora.
      </p>

      <dl className="grid grid-cols-2 overflow-hidden rounded-caso border border-line bg-surface md:grid-cols-4">
        <Numero
          rotulo="Contas"
          valor={contas.total}
          apoio={contas.novas_7d ? `+${contas.novas_7d} na semana` : undefined}
        />
        <Numero rotulo="Estudaram hoje" valor={ativas.hoje} />
        <Numero rotulo="Nos últimos 7 dias" valor={ativas["7d"]} />
        <Numero rotulo="Nos últimos 30 dias" valor={ativas["30d"]} />
      </dl>

      <Secao titulo="Contas que estudaram, por dia">
        <GraficoDias dias={data.ativas_por_dia} />
        <p className="text-apoio tabular-nums text-muted">
          Nos últimos 7 dias: {semana.simulados} simulado(s) terminado(s), {semana.cartoes_criados} cartão(ões)
          criado(s) e {semana.relatos} relato(s) de erro.
        </p>
      </Secao>

      <Secao titulo="Por conta" nota="Da atividade mais recente para a mais antiga. Contagens dos últimos 30 dias.">
        <Tabela
          colunas={["Conta", "E-mail", "Última atividade", "Dias ativos", "Respostas", "Revisões", "Cartões", "E-mail confirmado"]}
          numericas={[3, 4, 5, 6]}
          linhas={data.por_conta.map((c) => ({
            chave: c.id,
            celulas: [
              c.nome || c.email,
              c.email,
              c.ultima_atividade ? diaHora(c.ultima_atividade) : "nunca estudou",
              c.dias_ativos,
              c.respostas,
              c.revisoes,
              c.cartoes,
              c.confirmada ? "sim" : "não",
            ],
          }))}
        />
      </Secao>

      <Secao
        titulo={`Questões suspeitas: ${data.suspeitas.length || "nenhuma com amostra suficiente ainda"}`}
        nota="Acerto abaixo de 30%, ou metade ou mais das primeiras respostas na mesma alternativa errada. Vale conferir o gabarito e a explicação."
      >
        {data.suspeitas.length > 0 && (
          <Tabela
            colunas={["Questão", "Prova", "Nº no caderno", "Gabarito", "Acerto", "Errada mais marcada", "Primeiras respostas"]}
            numericas={[0, 2, 4, 6]}
            linhas={data.suspeitas.map((s) => ({
              chave: s.id,
              celulas: [
                s.id,
                [s.banca, s.edicao].filter(Boolean).join(" ") || "—",
                s.numero_prova ?? "—",
                s.resposta_correta,
                `${Math.round(100 * s.acerto)}%`,
                s.errada_mais_marcada ? `${s.errada_mais_marcada} (${Math.round(100 * s.maioria_errada)}%)` : "—",
                s.respostas,
              ],
            }))}
          />
        )}
      </Secao>

      <Secao titulo={`Erros do app nos últimos 7 dias: ${data.erros.length || "nenhum"}`}>
        {data.erros.length > 0 && (
          <ul className="overflow-hidden rounded-caso border border-line bg-surface">
            {data.erros.map((e) => (
              <li key={e.mensagem} className="border-b border-line-soft last:border-b-0">
                <details>
                  <summary className="cursor-pointer px-4 py-3 text-corpo text-ink [overflow-wrap:anywhere]">
                    <span className="tabular-nums text-muted">
                      {e.vezes}× · {e.contas} conta(s) · {diaHora(e.ultima)} ·{" "}
                    </span>
                    {e.mensagem}
                  </summary>
                  <div className="flex flex-col gap-2 px-4 pb-4 text-apoio text-muted [overflow-wrap:anywhere]">
                    <p>
                      Tela: {e.url || "—"} · Navegador: {e.agente || "—"}
                    </p>
                    {e.pilha && (
                      <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-btn bg-ground p-3 text-ink-2">
                        {e.pilha}
                      </pre>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </div>
  );
}

function Numero({ rotulo, valor, apoio }: { rotulo: string; valor: number; apoio?: string }) {
  return (
    <div className="-mb-px -mr-px flex flex-col gap-1 border-b border-r border-line-soft px-5 py-4">
      <dt className="text-apoio text-muted">{rotulo}</dt>
      <dd className="text-subtitulo tabular-nums text-ink">{valor}</dd>
      {apoio && <dd className="text-apoio tabular-nums text-muted">{apoio}</dd>}
    </div>
  );
}

function Secao({ titulo, nota, children }: { titulo: string; nota?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-bloco">{titulo}</h2>
      {nota && <p className="max-w-[70ch] text-apoio text-muted">{nota}</p>}
      {children}
    </section>
  );
}

// Uma série só, em tinta: no app, cor codifica nível, e aqui não há nível. O
// número de cada dia aparece ao apontar ou focar a coluna; a leitura de tela
// recebe os 14 no rótulo de cada uma.
function GraficoDias({ dias }: { dias: Uso["ativas_por_dia"] }) {
  const [apontado, setApontado] = useState<number | null>(null);
  const maximo = Math.max(1, ...dias.map((d) => d.ativas));
  const dia = dias[apontado ?? dias.length - 1];

  return (
    <div className="flex flex-col gap-2 rounded-caso border border-line bg-surface p-4">
      <p className="text-apoio tabular-nums text-ink">
        {diaMes(dia.dia)}: {dia.ativas} conta(s)
        <span className="float-right text-muted">máximo: {maximo}</span>
      </p>
      <ul className="flex h-36 items-stretch gap-0.5 border-b border-line" onPointerLeave={() => setApontado(null)}>
        {dias.map((d, i) => (
          <li
            key={d.dia}
            tabIndex={0}
            aria-label={`${diaMes(d.dia)}: ${d.ativas} conta(s)`}
            onPointerEnter={() => setApontado(i)}
            onFocus={() => setApontado(i)}
            onBlur={() => setApontado(null)}
            className="group flex flex-1 items-end justify-center"
          >
            <span
              className="w-full max-w-6 rounded-t-col bg-ink opacity-80 group-hover:opacity-100 group-focus:opacity-100"
              style={{ height: `${(100 * d.ativas) / maximo}%` }}
            />
          </li>
        ))}
      </ul>
      <p className="flex justify-between text-apoio tabular-nums text-muted" aria-hidden="true">
        <span>{diaMes(dias[0].dia)}</span>
        <span>{diaMes(dias[dias.length - 1].dia)}</span>
      </p>
    </div>
  );
}

function Tabela({
  colunas,
  numericas,
  linhas,
}: {
  colunas: string[];
  numericas: number[];
  linhas: { chave: number; celulas: ReactNode[] }[];
}) {
  const alinhar = (i: number) => (numericas.includes(i) ? "text-right" : "text-left");
  return (
    <div className="max-h-[480px] overflow-auto rounded-caso border border-line bg-surface">
      <table className="w-full border-collapse text-apoio tabular-nums text-ink">
        <thead className="sticky top-0 bg-surface">
          <tr>
            {colunas.map((c, i) => (
              <th key={c} scope="col" className={`whitespace-nowrap border-b border-line px-3 py-2 font-semibold ${alinhar(i)}`}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((linha) => (
            <tr key={linha.chave} className="border-b border-line-soft last:border-b-0">
              {linha.celulas.map((celula, i) => (
                <td key={i} className={`whitespace-nowrap px-3 py-2 ${alinhar(i)}`}>
                  {celula}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
