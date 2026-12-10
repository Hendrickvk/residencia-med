import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { EstadoVazio } from "../../components/EstadoVazio";
import { api, ApiError } from "../../lib/api";
import { BOTAO_PEQUENO, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO } from "../../lib/estilos";
import { CabecalhoAdmin, EsqueletoAdmin } from "./CabecalhoAdmin";
import { FalhaAdmin } from "./FalhaAdmin";
import { QuestaoCompleta } from "./QuestaoCompleta";

// Revisar explicações (`/admin/explicacoes`): uma questão da prova por vez, na
// ordem do caderno, com a marca "está certa" ou "precisa de ajuste". A prova e
// a questão ficam no endereço, para voltar de uma edição ao mesmo ponto.

interface Edicao {
  banca: string;
  edicao: string;
  total: number;
  revisadas: number;
  ajustar: number;
}

interface Marca {
  id: number;
  numero: number | null;
  status: "ok" | "ajustar" | null;
  nota: string | null;
  em: string | null;
}

interface Questao {
  id: number;
  enunciado: string;
  alternativas: Record<string, string>;
  resposta_correta: string;
  explicacao: string | null;
  tem_imagem: boolean;
}

const chaveDa = (e: Edicao) => `${e.banca}|${e.edicao}`;

export default function AdminRevisao() {
  const [params, setParams] = useSearchParams();
  const edicoes = useQuery({
    queryKey: ["admin", "revisao", "edicoes"],
    queryFn: () => api.get<{ edicoes: Edicao[] }>("/admin/revisao/edicoes"),
  });

  const lista = edicoes.data?.edicoes ?? [];
  const atual =
    lista.find((e) => chaveDa(e) === params.get("prova")) ?? lista.find((e) => e.revisadas < e.total) ?? lista[0];

  const marcas = useQuery({
    queryKey: ["admin", "revisao", atual && chaveDa(atual)],
    queryFn: () => api.get<{ questoes: Marca[] }>("/admin/revisao", { banca: atual!.banca, edicao: atual!.edicao }),
    enabled: !!atual,
  });

  const questoes = marcas.data?.questoes ?? [];
  const pedida = questoes.findIndex((m) => String(m.id) === params.get("q"));
  const indice = pedida >= 0 ? pedida : Math.max(0, questoes.findIndex((m) => !m.status));
  const marca: Marca | undefined = questoes[indice];

  const questao = useQuery({
    queryKey: ["admin", "questao", String(marca?.id)],
    queryFn: () => api.get<Questao>(`/admin/questoes/${marca!.id}`),
    enabled: !!marca,
  });

  if (edicoes.isLoading || marcas.isLoading) return <EsqueletoAdmin />;
  const falha = edicoes.error ?? marcas.error ?? questao.error;
  const semAcesso = falha instanceof ApiError && (falha.status === 401 || falha.status === 404);
  if (semAcesso || !edicoes.data || (atual && !marcas.data)) {
    return (
      <FalhaAdmin
        erro={falha}
        ocupado={edicoes.isFetching || marcas.isFetching}
        pausado={edicoes.fetchStatus === "paused"}
        onTentarDeNovo={() => void Promise.all([edicoes.refetch(), marcas.refetch()])}
      />
    );
  }

  const irPara = (id: number) => setParams({ prova: chaveDa(atual!), q: String(id) }, { replace: true });
  const ajustar = questoes.filter((m) => m.status === "ajustar");
  const revisadas = questoes.filter((m) => m.status).length;

  return (
    <div className="flex flex-col gap-7">
      <CabecalhoAdmin
        titulo="Revisar explicações."
        atualizando={marcas.isFetching}
        onAtualizar={() => void Promise.all([edicoes.refetch(), marcas.refetch()])}
      />

      {!atual || !marca ? (
        <EstadoVazio mensagem="Não há prova oficial para revisar." />
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <select
              aria-label="Prova"
              className={`${CAMPO} max-w-md`}
              value={chaveDa(atual)}
              onChange={(e) => setParams({ prova: e.target.value }, { replace: true })}
            >
              {lista.map((e) => (
                <option key={chaveDa(e)} value={chaveDa(e)}>
                  {e.banca} {e.edicao} · {e.revisadas} de {e.total}
                  {e.ajustar > 0 ? ` · ${e.ajustar} para ajustar` : ""}
                </option>
              ))}
            </select>
            <p className="text-apoio text-muted">
              {revisadas} de {questoes.length} revisadas · {ajustar.length} para ajustar
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={BOTAO_PEQUENO} disabled={indice === 0} onClick={() => irPara(questoes[indice - 1].id)}>
              Anterior
            </button>
            <button
              type="button"
              className={BOTAO_PEQUENO}
              disabled={indice >= questoes.length - 1}
              onClick={() => irPara(questoes[indice + 1].id)}
            >
              Próxima
            </button>
            <p className="text-corpo text-ink">
              Questão {marca.numero ?? indice + 1} · {indice + 1} de {questoes.length}
            </p>
            <Link to={`/admin/questoes/${marca.id}/editar`} className="text-corpo text-ink underline">
              Editar a questão {marca.id}
            </Link>
          </div>

          {questao.data?.id === marca.id ? (
            <article className="rounded-caso border border-line bg-surface p-5">
              <QuestaoCompleta questao={questao.data} />
            </article>
          ) : questao.isError ? (
            <p role="alert" className="text-corpo text-ink">
              Não deu para carregar a questão. Use Atualizar.
            </p>
          ) : (
            <div className="h-[300px] animate-pulse rounded-caso bg-line-soft" />
          )}

          <Marcar
            key={marca.id}
            marca={marca}
            pronta={questao.data?.id === marca.id}
            aoMarcar={() => irPara(questoes[Math.min(indice + 1, questoes.length - 1)].id)}
          />

          {ajustar.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-corpo font-semibold text-ink">Para ajustar nesta prova</h2>
              <ul className="flex flex-col gap-1 text-corpo text-ink-2">
                {ajustar.map((m) => (
                  <li key={m.id} className="break-words">
                    <button type="button" className="text-ink underline" onClick={() => irPara(m.id)}>
                      Questão {m.numero ?? m.id}
                    </button>
                    : {m.nota || "sem nota"}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Marcar({ marca, pronta, aoMarcar }: { marca: Marca; pronta: boolean; aoMarcar: () => void }) {
  const queryClient = useQueryClient();
  const [nota, setNota] = useState(marca.nota ?? "");
  const gravar = useMutation({
    mutationFn: (status: "ok" | "ajustar") => api.put(`/admin/revisao/${marca.id}`, { status, nota }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "revisao"] });
      aoMarcar();
    },
  });

  return (
    <div className="flex flex-col gap-3">
      {marca.status && marca.em && (
        <p className="text-apoio text-muted">
          Revisada em {marca.em.slice(8, 10)}/{marca.em.slice(5, 7)}/{marca.em.slice(0, 4)}:{" "}
          {marca.status === "ok" ? "está certa" : "precisa de ajuste"}.
        </p>
      )}
      <label className="flex flex-col gap-1 text-corpo text-ink">
        O que ajustar (opcional)
        <textarea
          className={`${CAMPO} h-auto py-2`}
          rows={3}
          maxLength={2000}
          value={nota}
          onChange={(e) => setNota(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={BOTAO_SECUNDARIO} disabled={!pronta || gravar.isPending} onClick={() => gravar.mutate("ok")}>
          Está certa
        </button>
        <button type="button" className={BOTAO_PRIMARIO} disabled={!pronta || gravar.isPending} onClick={() => gravar.mutate("ajustar")}>
          Precisa de ajuste
        </button>
      </div>
      {gravar.isError && (
        <p role="alert" className="text-corpo text-ink">
          {gravar.error instanceof ApiError && gravar.error.status === 429
            ? gravar.error.message
            : "Não deu para gravar a marca. Tente de novo."}
        </p>
      )}
    </div>
  );
}
