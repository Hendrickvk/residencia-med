import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { EstadoVazio } from "../../components/EstadoVazio";
import { api, ApiError } from "../../lib/api";
import { BOTAO_PEQUENO } from "../../lib/estilos";
import { CabecalhoAdmin, EsqueletoAdmin } from "./CabecalhoAdmin";
import { FalhaAdmin } from "./FalhaAdmin";
import { QuestaoCompleta } from "./QuestaoCompleta";

// Uma questão do banco (`/admin/questoes/:id`).

interface Questao {
  id: number;
  enunciado: string;
  alternativas: Record<string, string>;
  resposta_correta: string;
  explicacao: string | null;
  tem_imagem: boolean;
  area: string;
  especialidade: string | null;
  subtopico: string | null;
  banca: string | null;
  ano: number | null;
  arquivada_em: string | null;
  provas: { banca: string; edicao: string; numero_prova: number | null; gabarito_preliminar: boolean }[];
}

export default function AdminQuestao() {
  const { id = "" } = useParams();
  const filtros = (useLocation().state as { filtros?: string } | null)?.filtros;
  const { data, error, isLoading, isFetching, isPaused, refetch } = useQuery({
    queryKey: ["admin", "questao", id],
    queryFn: () => api.get<Questao>(`/admin/questoes/${encodeURIComponent(id)}`),
  });

  const queryClient = useQueryClient();
  const [confirmando, setConfirmando] = useState(false);
  const arquivo = useMutation({
    mutationFn: (acao: "arquivar" | "restaurar") => api.post(`/admin/questoes/${encodeURIComponent(id)}/${acao}`),
    onSettled: () => {
      setConfirmando(false);
      return queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
  });

  if (isLoading) return <EsqueletoAdmin />;

  const status = error instanceof ApiError ? error.status : null;
  const semQuestao = status === 410 || status === 422;
  if (!semQuestao && (!data || status === 401 || status === 404)) {
    return <FalhaAdmin erro={error} ocupado={isFetching} pausado={isPaused} onTentarDeNovo={() => void refetch()} />;
  }

  const classificacao = data && [data.area, data.especialidade, data.subtopico].filter(Boolean).join(" · ");
  const cadernos = data?.provas.length
    ? data.provas
        .map(
          (p) =>
            `${p.banca} ${p.edicao}${p.numero_prova ? `, questão ${p.numero_prova}` : ""}${
              p.gabarito_preliminar ? " (gabarito preliminar)" : ""
            }`,
        )
        .join(" · ")
    : [data?.banca, data?.ano].filter(Boolean).join(" ");

  return (
    <div className="flex flex-col gap-7">
      <CabecalhoAdmin titulo={`Questão ${id}.`} atualizando={isFetching} onAtualizar={() => void refetch()} />
      <div className="flex flex-wrap items-center gap-4">
        <Link to={`/admin/questoes${filtros ? `?${filtros}` : ""}`} className="text-corpo text-ink underline">
          Voltar ao banco
        </Link>
        {data && !semQuestao && (
          <>
            <Link to={`/admin/questoes/${id}/editar`} state={{ filtros }} className={BOTAO_PEQUENO}>
              Editar
            </Link>
            {data.arquivada_em ? (
              <button type="button" onClick={() => arquivo.mutate("restaurar")} disabled={arquivo.isPending} className={BOTAO_PEQUENO}>
                Restaurar
              </button>
            ) : confirmando ? (
              <>
                <button type="button" onClick={() => arquivo.mutate("arquivar")} disabled={arquivo.isPending} className={BOTAO_PEQUENO}>
                  Confirmar: tirar das alunas
                </button>
                <button type="button" onClick={() => setConfirmando(false)} disabled={arquivo.isPending} className={BOTAO_PEQUENO}>
                  Cancelar
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setConfirmando(true)} className={BOTAO_PEQUENO}>
                Arquivar
              </button>
            )}
          </>
        )}
      </div>
      {arquivo.isError && (
        <p role="alert" className="text-corpo text-ink">
          {arquivo.error instanceof ApiError && arquivo.error.status !== 404 && arquivo.error.message
            ? arquivo.error.message
            : "Não deu para fazer isso. Recarregue a tela e tente de novo."}
        </p>
      )}
      {data?.arquivada_em && (
        <p className="text-corpo font-semibold text-ink">
          Arquivada em {data.arquivada_em.slice(8, 10)}/{data.arquivada_em.slice(5, 7)}/{data.arquivada_em.slice(0, 4)}. As
          alunas não a recebem.
        </p>
      )}
      {semQuestao || !data ? (
        <EstadoVazio mensagem="Não há questão com este id." />
      ) : (
        <article className="flex flex-col gap-4 rounded-caso border border-line bg-surface p-5">
          <p className="text-apoio text-muted">
            {classificacao}
            {cadernos && <span className="block">{cadernos}</span>}
          </p>
          <QuestaoCompleta questao={data} />
        </article>
      )}
    </div>
  );
}
