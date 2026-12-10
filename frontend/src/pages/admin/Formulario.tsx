import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ImagemQuestao } from "../../components/ImagemQuestao";
import { api, API_URL, ApiError } from "../../lib/api";
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO } from "../../lib/estilos";
import { CabecalhoAdmin, EsqueletoAdmin } from "./CabecalhoAdmin";
import { FalhaAdmin } from "./FalhaAdmin";

// Criar (`/admin/questoes/nova`) e editar (`/admin/questoes/:id/editar`).

const LETRAS = ["A", "B", "C", "D", "E"];
const IMAGEM_MAX_BYTES = 2 * 1024 * 1024;
const AREA_DE_TEXTO = `${CAMPO} h-auto py-2`;

interface Opcoes {
  areas: { id: number; nome: string }[];
  especialidades: { id: number; area_id: number; nome: string }[];
  temas: { id: number; area_id: number; especialidade_id: number | null; nome: string }[];
  tipos: string[];
}

interface Questao {
  id: number;
  area_id: number;
  especialidade_id: number | null;
  subtopico_id: number | null;
  subtopico: string | null;
  enunciado: string;
  alternativas: Record<string, string>;
  resposta_correta: string;
  explicacao: string | null;
  banca: string | null;
  ano: number | null;
  tipo_pergunta: string | null;
  tem_imagem: boolean;
  provas: unknown[];
}

export default function AdminFormulario() {
  const { id } = useParams();
  // `gcTime: 0`: cada abertura busca a questão de novo, e voltar à aba do
  // navegador não troca o que está sendo digitado.
  const opcoes = useQuery({
    queryKey: ["admin", "formulario", "opcoes"],
    queryFn: () => api.get<Opcoes>("/admin/questoes/formulario"),
    staleTime: Infinity,
    gcTime: 0,
  });
  const questao = useQuery({
    queryKey: ["admin", "formulario", id],
    queryFn: () => api.get<Questao>(`/admin/questoes/${encodeURIComponent(id!)}`),
    enabled: !!id,
    staleTime: Infinity,
    gcTime: 0,
  });

  if (opcoes.isLoading || questao.isLoading) return <EsqueletoAdmin />;

  if (!opcoes.data || (id && !questao.data)) {
    return (
      <FalhaAdmin
        erro={opcoes.error ?? questao.error}
        ocupado={opcoes.isFetching || questao.isFetching}
        pausado={opcoes.isPaused || questao.isPaused}
        onTentarDeNovo={() => {
          void opcoes.refetch();
          if (id) void questao.refetch();
        }}
      />
    );
  }

  return <Formulario key={id ?? "nova"} opcoes={opcoes.data} questao={id ? questao.data! : null} />;
}

function Formulario({ opcoes, questao }: { opcoes: Opcoes; questao: Questao | null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const filtros = (useLocation().state as { filtros?: string } | null)?.filtros;

  const [areaId, setAreaId] = useState(String(questao?.area_id ?? ""));
  const [especialidadeId, setEspecialidadeId] = useState(String(questao?.especialidade_id ?? ""));
  const [temaId, setTemaId] = useState(String(questao?.subtopico_id ?? ""));
  const [tipo, setTipo] = useState(questao?.tipo_pergunta ?? "");
  const [enunciado, setEnunciado] = useState(questao?.enunciado ?? "");
  const [alternativas, setAlternativas] = useState<Record<string, string>>(questao?.alternativas ?? {});
  const [gabarito, setGabarito] = useState(questao?.resposta_correta ?? "");
  const [explicacao, setExplicacao] = useState(questao?.explicacao ?? "");
  const [banca, setBanca] = useState(questao?.banca ?? "");
  const [ano, setAno] = useState(String(questao?.ano ?? ""));
  const [imagem, setImagem] = useState<{ base64: string; previa: string } | null>(null);
  const [removerImagem, setRemoverImagem] = useState(false);
  const [erroImagem, setErroImagem] = useState("");

  const deCaderno = !!questao?.provas.length;
  const especialidades = opcoes.especialidades.filter((e) => e.area_id === Number(areaId));
  const temas = opcoes.temas.filter(
    (t) => t.area_id === Number(areaId) && (!especialidadeId || t.especialidade_id === Number(especialidadeId)),
  );
  // Assunto antigo, fora da lista fixa: continua escolhido enquanto não se mexe.
  const temaAntigo = questao?.subtopico_id && String(questao.subtopico_id) === temaId && !temas.some((t) => t.id === questao.subtopico_id);

  function escolherImagem(arquivo: File | undefined) {
    setErroImagem("");
    setImagem(null);
    if (!arquivo) return;
    if (arquivo.size > IMAGEM_MAX_BYTES) {
      setErroImagem("A imagem passa de 2 MB.");
      return;
    }
    const leitor = new FileReader();
    leitor.onload = () => {
      const url = String(leitor.result);
      setImagem({ base64: url.slice(url.indexOf(",") + 1), previa: url });
      setRemoverImagem(false);
    };
    leitor.readAsDataURL(arquivo);
  }

  const salvar = useMutation({
    mutationFn: () => {
      const corpo = {
        area_id: Number(areaId),
        especialidade_id: especialidadeId ? Number(especialidadeId) : null,
        subtopico_id: temaId ? Number(temaId) : null,
        enunciado,
        alternativas,
        resposta_correta: gabarito,
        explicacao,
        banca,
        ano: ano ? Number(ano) : null,
        tipo_pergunta: tipo,
        imagem_base64: imagem?.base64 ?? null,
        remover_imagem: removerImagem,
      };
      return questao
        ? api.put<{ id: number }>(`/admin/questoes/${questao.id}`, corpo)
        : api.post<{ id: number }>("/admin/questoes", corpo);
    },
    onSuccess: async ({ id }) => {
      // A imagem fica um dia no cache do navegador: busca de novo, para a tela
      // não mostrar a antiga depois de trocada.
      if (imagem) {
        await fetch(`${API_URL}/questoes/${id}/imagem`, { cache: "reload", credentials: "include" }).catch(() => {});
      }
      queryClient.removeQueries({ queryKey: ["admin", "questao"] });
      queryClient.removeQueries({ queryKey: ["admin", "banco"] });
      navigate(`/admin/questoes/${id}`, { replace: true, state: { filtros } });
    },
  });

  function enviar(e: FormEvent) {
    e.preventDefault();
    salvar.mutate();
  }

  const voltar = questao ? `/admin/questoes/${questao.id}` : "/admin/questoes";
  const recusado = salvar.error instanceof ApiError && (salvar.error.status === 401 || salvar.error.status === 404);

  return (
    <div className="flex flex-col gap-7">
      <CabecalhoAdmin titulo={questao ? `Editar questão ${questao.id}.` : "Nova questão."} />

      <form onSubmit={enviar} className="flex flex-col gap-5 rounded-caso border border-line bg-surface p-5">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Rotulo texto="Área">
            <select
              required
              value={areaId}
              onChange={(e) => {
                setAreaId(e.target.value);
                setEspecialidadeId("");
                setTemaId("");
              }}
              className={CAMPO}
            >
              <option value="">Escolha</option>
              {opcoes.areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nome}
                </option>
              ))}
            </select>
          </Rotulo>
          <Rotulo texto="Especialidade">
            <select
              value={especialidadeId}
              onChange={(e) => {
                setEspecialidadeId(e.target.value);
                setTemaId("");
              }}
              className={CAMPO}
            >
              <option value="">(nenhuma)</option>
              {especialidades.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.nome}
                </option>
              ))}
            </select>
          </Rotulo>
          <Rotulo texto="Tema">
            <select value={temaId} onChange={(e) => setTemaId(e.target.value)} className={CAMPO}>
              <option value="">(nenhum)</option>
              {temaAntigo && <option value={temaId}>{questao.subtopico}</option>}
              {temas.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nome}
                </option>
              ))}
            </select>
          </Rotulo>
          <Rotulo texto="Tipo de pergunta">
            <select required value={tipo} onChange={(e) => setTipo(e.target.value)} className={CAMPO}>
              <option value="">Escolha</option>
              {opcoes.tipos.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </Rotulo>
        </div>

        <Rotulo texto="Enunciado">
          <textarea
            required
            rows={8}
            maxLength={20000}
            value={enunciado}
            onChange={(e) => setEnunciado(e.target.value)}
            className={AREA_DE_TEXTO}
          />
        </Rotulo>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-apoio text-muted">Imagem (PNG, JPEG ou WebP, até 2 MB)</legend>
          {imagem ? (
            <img src={imagem.previa} alt="Imagem escolhida" className="max-h-72 self-start rounded-card border border-line" />
          ) : (
            questao?.tem_imagem &&
            !removerImagem && <ImagemQuestao questaoId={questao.id} alt="Imagem atual da questão" />
          )}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => escolherImagem(e.target.files?.[0])}
            aria-label="Escolher imagem"
            className="text-apoio text-ink-2"
          />
          {erroImagem && (
            <p role="alert" className="text-apoio text-ink">
              {erroImagem}
            </p>
          )}
          {questao?.tem_imagem && !imagem && (
            <label className="flex items-center gap-2 text-corpo text-ink-2">
              <input type="checkbox" checked={removerImagem} onChange={(e) => setRemoverImagem(e.target.checked)} />
              Remover a imagem atual
            </label>
          )}
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="text-apoio text-muted">Alternativas (marque o gabarito; a E é opcional)</legend>
          {LETRAS.map((letra) => (
            <div key={letra} className="flex items-start gap-3">
              <label className="flex h-10 items-center gap-2 text-corpo font-semibold text-ink">
                <input
                  type="radio"
                  name="gabarito"
                  required
                  value={letra}
                  checked={gabarito === letra}
                  onChange={() => setGabarito(letra)}
                  aria-label={`Gabarito: ${letra}`}
                />
                {letra}
              </label>
              <textarea
                rows={2}
                required={letra !== "E"}
                maxLength={2000}
                value={alternativas[letra] ?? ""}
                onChange={(e) => setAlternativas((a) => ({ ...a, [letra]: e.target.value }))}
                aria-label={`Alternativa ${letra}`}
                className={AREA_DE_TEXTO}
              />
            </div>
          ))}
          {questao && gabarito !== questao.resposta_correta && (
            <p className="text-apoio text-ink">
              Mudar o gabarito não corrige as respostas que já foram dadas a esta questão.
            </p>
          )}
        </fieldset>

        <Rotulo texto="Explicação (opcional)">
          <textarea
            rows={10}
            maxLength={30000}
            value={explicacao}
            onChange={(e) => setExplicacao(e.target.value)}
            className={AREA_DE_TEXTO}
          />
        </Rotulo>

        <div className="grid gap-4 md:grid-cols-2">
          <Rotulo texto="Banca ou instituição">
            <input
              value={banca}
              maxLength={40}
              disabled={deCaderno}
              onChange={(e) => setBanca(e.target.value)}
              className={CAMPO}
            />
          </Rotulo>
          <Rotulo texto="Ano">
            <input
              type="number"
              min={1990}
              max={2100}
              value={ano}
              disabled={deCaderno}
              onChange={(e) => setAno(e.target.value)}
              className={CAMPO}
            />
          </Rotulo>
        </div>
        {deCaderno && (
          <p className="text-apoio text-muted">Questão de caderno oficial: banca e ano vêm da prova.</p>
        )}

        {salvar.isError && (
          <p role="alert" className="text-corpo text-ink">
            {recusado ? (
              <>
                A sessão de admin não está valendo. O que você digitou continua aqui:{" "}
                <a href={`${API_URL}/auth/google/iniciar?proximo=/admin`} target="_blank" rel="noreferrer" className="underline">
                  entre de novo com o Google
                </a>{" "}
                em outra aba e salve outra vez.
              </>
            ) : salvar.error instanceof ApiError ? (
              salvar.error.message
            ) : (
              "Não deu para salvar. Tente de novo."
            )}
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={salvar.isPending} className={BOTAO_PRIMARIO}>
            {salvar.isPending ? "Salvando…" : questao ? "Salvar alterações" : "Criar questão"}
          </button>
          <Link to={voltar} state={{ filtros }} className={BOTAO_SECUNDARIO}>
            Cancelar
          </Link>
        </div>
      </form>
    </div>
  );
}

function Rotulo({ texto, children }: { texto: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-apoio text-muted">{texto}</span>
      {children}
    </label>
  );
}
