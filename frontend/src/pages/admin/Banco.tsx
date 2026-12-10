import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { EstadoVazio } from "../../components/EstadoVazio";
import { api, ApiError } from "../../lib/api";
import { BOTAO_PEQUENO, CAMPO } from "../../lib/estilos";
import { useDebounced } from "../../lib/useDebounced";
import { CabecalhoAdmin, EsqueletoAdmin } from "./CabecalhoAdmin";
import { FalhaAdmin } from "./FalhaAdmin";

// Banco de questões (`/admin/questoes`), só leitura. Os filtros ficam no
// endereço: abrir uma questão e voltar devolve a mesma lista.

interface Filtros {
  areas: { id: number; nome: string }[];
  especialidades: { id: number; area_id: number; nome: string; total_questoes: number }[];
  edicoes: { banca: string; edicao: string; total: number }[];
}

interface Lista {
  total: number;
  por_pagina: number;
  questoes: {
    id: number;
    banca: string | null;
    edicao: string | null;
    numero_prova: number | null;
    ano: number | null;
    area: string;
    especialidade: string | null;
    trecho: string;
    tem_imagem: boolean;
  }[];
}

export default function AdminBanco() {
  const [params, setParams] = useSearchParams();
  const area = params.get("area") ?? "";
  const especialidade = params.get("especialidade") ?? "";
  const prova = params.get("prova") ?? "";
  const buscaNoEndereco = params.get("busca") ?? "";
  const arquivadas = params.get("arquivadas") === "1";
  const pagina = Math.max(1, Number(params.get("pagina")) || 1);
  const [banca, edicao] = prova.split("|");

  const [busca, setBusca] = useState(buscaNoEndereco);
  const buscaAssentada = useDebounced(busca, 350);

  // Mudar um filtro volta à primeira página.
  function mudar(mudancas: Record<string, string>) {
    setParams(
      (atual) => {
        const novo = new URLSearchParams(atual);
        if (!("pagina" in mudancas)) novo.delete("pagina");
        for (const [chave, valor] of Object.entries(mudancas)) {
          if (valor) novo.set(chave, valor);
          else novo.delete(chave);
        }
        return novo;
      },
      { replace: true },
    );
  }

  useEffect(() => {
    if (buscaAssentada !== buscaNoEndereco && buscaAssentada === busca) mudar({ busca: buscaAssentada });
    // Só quando o que se digitou assenta: `mudar` muda a cada desenho.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buscaAssentada]);

  const filtros = useQuery({
    queryKey: ["admin", "banco", "filtros"],
    queryFn: () => api.get<Filtros>("/admin/questoes/filtros"),
    staleTime: 5 * 60_000,
  });
  const lista = useQuery({
    queryKey: ["admin", "banco", area, especialidade, prova, buscaNoEndereco, arquivadas, pagina],
    queryFn: () =>
      api.get<Lista>("/admin/questoes", {
        area_id: area,
        especialidade_id: especialidade,
        banca,
        edicao,
        busca: buscaNoEndereco,
        arquivadas: arquivadas || undefined,
        pagina,
      }),
    // A lista anterior fica na tela enquanto a nova chega, e o campo de busca
    // não perde o foco.
    placeholderData: keepPreviousData,
  });
  const { data, error, isFetching, isPaused } = lista;
  const atualizar = () => {
    void filtros.refetch();
    void lista.refetch();
  };

  if (lista.isLoading) return <EsqueletoAdmin />;

  const recusado = error instanceof ApiError && (error.status === 401 || error.status === 404);
  if (!data || recusado) {
    return <FalhaAdmin erro={error} ocupado={isFetching} pausado={isPaused} onTentarDeNovo={atualizar} />;
  }

  const paginas = Math.max(1, Math.ceil(data.total / data.por_pagina));
  const especialidades = (filtros.data?.especialidades ?? []).filter((e) => !area || e.area_id === Number(area));
  const voltarPara = params.toString();

  return (
    <div className="flex flex-col gap-7">
      <CabecalhoAdmin titulo="Banco de questões." atualizando={isFetching} onAtualizar={atualizar} />

      <div className="flex flex-wrap items-center gap-4">
        <Link to="/admin/questoes/nova" className={BOTAO_PEQUENO}>
          Nova questão
        </Link>
        <Link to="/admin/questoes/importar" className={BOTAO_PEQUENO}>
          Importar planilha
        </Link>
        <label className="flex items-center gap-2 text-corpo text-ink-2">
          <input type="checkbox" checked={arquivadas} onChange={(e) => mudar({ arquivadas: e.target.checked ? "1" : "" })} />
          Ver as arquivadas
        </label>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <input
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          maxLength={200}
          placeholder="Texto do enunciado ou id"
          aria-label="Buscar por texto do enunciado ou id"
          className={CAMPO}
        />
        <select
          value={prova}
          onChange={(e) => mudar({ prova: e.target.value })}
          aria-label="Prova"
          className={CAMPO}
        >
          <option value="">Todas as provas</option>
          {filtros.data?.edicoes.map((e) => (
            <option key={`${e.banca}|${e.edicao}`} value={`${e.banca}|${e.edicao}`}>
              {e.banca} {e.edicao} ({e.total})
            </option>
          ))}
        </select>
        <select
          value={area}
          onChange={(e) => mudar({ area: e.target.value, especialidade: "" })}
          aria-label="Área"
          className={CAMPO}
        >
          <option value="">Todas as áreas</option>
          {filtros.data?.areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.nome}
            </option>
          ))}
        </select>
        <select
          value={especialidade}
          onChange={(e) => mudar({ especialidade: e.target.value })}
          aria-label="Especialidade"
          className={CAMPO}
        >
          <option value="">Todas as especialidades</option>
          {especialidades.map((e) => (
            <option key={e.id} value={e.id}>
              {e.nome} ({e.total_questoes})
            </option>
          ))}
        </select>
      </div>

      {data.total === 0 ? (
        <EstadoVazio mensagem="Nenhuma questão com esses filtros." />
      ) : (
        <>
          <p className="text-apoio tabular-nums text-muted" aria-live="polite">
            {data.total} questão(ões) · página {pagina} de {paginas}
          </p>
          <ul className="overflow-hidden rounded-caso border border-line bg-surface">
            {data.questoes.map((q) => (
              <li key={q.id} className="border-b border-line-soft last:border-b-0">
                <Link
                  to={`/admin/questoes/${q.id}`}
                  state={{ filtros: voltarPara }}
                  className="flex flex-col gap-1 px-4 py-3 transition-colors duration-hover hover:bg-ground"
                >
                  <span className="text-apoio tabular-nums text-muted">
                    id {q.id}
                    {q.banca ? ` · ${[q.banca, q.edicao ?? q.ano].filter(Boolean).join(" ")}` : ""}
                    {q.numero_prova ? ` · questão ${q.numero_prova}` : ""} · {q.area}
                    {q.especialidade ? ` · ${q.especialidade}` : ""}
                    {q.tem_imagem ? " · com imagem" : ""}
                  </span>
                  <span className="line-clamp-2 text-corpo text-ink [overflow-wrap:anywhere]">{q.trecho}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      {(paginas > 1 || pagina > 1) && (
        <nav aria-label="Páginas" className="flex gap-3">
          <button
            type="button"
            disabled={pagina <= 1}
            onClick={() => mudar({ pagina: String(Math.min(pagina - 1, paginas)) })}
            className={BOTAO_PEQUENO}
          >
            Anterior
          </button>
          <button
            type="button"
            disabled={pagina >= paginas}
            onClick={() => mudar({ pagina: String(pagina + 1) })}
            className={BOTAO_PEQUENO}
          >
            Próxima
          </button>
        </nav>
      )}
    </div>
  );
}
