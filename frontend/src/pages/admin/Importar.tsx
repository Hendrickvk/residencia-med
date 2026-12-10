import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, API_URL, ApiError } from "../../lib/api";
import { BOTAO_PEQUENO, BOTAO_PRIMARIO } from "../../lib/estilos";
import { CabecalhoAdmin, EsqueletoAdmin } from "./CabecalhoAdmin";
import { FalhaAdmin } from "./FalhaAdmin";

// Importar planilha (`/admin/questoes/importar`): escolher o arquivo mostra a
// prévia; só o botão grava.

const ARQUIVO_MAX_BYTES = 5 * 1024 * 1024;

interface Resumo {
  total: number;
  novas: number;
  duplicadas: number[];
  erros: { linha: number; motivo: string }[];
}

interface Previa extends Resumo {
  amostra: { linha: number; area: string; enunciado: string; resposta_correta: string }[];
}

const enviar = <T,>(caminho: string, arquivo: File) =>
  api.post<T>(caminho, undefined, { body: arquivo, headers: { "Content-Type": "application/octet-stream" } });

function mensagemDe(erro: unknown) {
  if (erro instanceof ApiError && (erro.status === 401 || erro.status === 404)) {
    return "A sessão de admin caiu. Entre de novo e volte a esta tela.";
  }
  if (erro instanceof ApiError && erro.message) return erro.message;
  return "Não deu para enviar o arquivo. Confira a conexão e tente de novo.";
}

export default function AdminImportar() {
  const queryClient = useQueryClient();
  const sessao = useQuery({ queryKey: ["admin", "sessao"], queryFn: () => api.get("/admin/sessao") });
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [recusa, setRecusa] = useState<string | null>(null);

  const previa = useMutation({
    mutationFn: (f: File) => enviar<Previa>("/admin/questoes/importar/previa", f),
  });
  const gravacao = useMutation({
    mutationFn: (f: File) => enviar<Resumo>("/admin/questoes/importar", f),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "banco"] }),
  });

  if (sessao.isLoading) return <EsqueletoAdmin />;
  if (sessao.isError && !sessao.data) {
    return (
      <FalhaAdmin
        erro={sessao.error}
        ocupado={sessao.isFetching}
        pausado={sessao.fetchStatus === "paused"}
        onTentarDeNovo={() => void sessao.refetch()}
      />
    );
  }

  function escolher(f: File | undefined) {
    setArquivo(null);
    setRecusa(null);
    previa.reset();
    gravacao.reset();
    if (!f) return;
    if (f.size > ARQUIVO_MAX_BYTES) {
      setRecusa("Arquivo grande demais. O teto é 5 MB.");
      return;
    }
    setArquivo(f);
    previa.mutate(f);
  }

  const resumo: Resumo | undefined = gravacao.data ?? previa.data;
  const erro = recusa ?? (previa.isError ? mensagemDe(previa.error) : gravacao.isError ? mensagemDe(gravacao.error) : null);

  return (
    <div className="flex flex-col gap-7">
      <CabecalhoAdmin titulo="Importar planilha." />
      <div className="flex flex-wrap items-center gap-4">
        <Link to="/admin/questoes" className="text-corpo text-ink underline">
          Voltar ao banco
        </Link>
        <a href={`${API_URL}/admin/questoes/importar/modelo`} className={BOTAO_PEQUENO}>
          Baixar planilha modelo
        </a>
      </div>

      <div className="flex flex-col gap-3 rounded-card border border-line p-6">
        <label className="flex flex-col gap-2 text-corpo text-ink">
          Planilha (.xlsx ou .csv, até 5 MB e 2.000 linhas)
          <input
            type="file"
            accept=".xlsx,.csv"
            disabled={gravacao.isPending}
            onChange={(e) => escolher(e.target.files?.[0])}
          />
        </label>
        <p className="max-w-[70ch] text-apoio text-muted">
          Obrigatórias: area, enunciado, alternativa_a a alternativa_d, resposta_correta e tipo. Opcionais:
          especialidade, tema, alternativa_e, explicacao, banca e ano. Área e tema precisam existir na plataforma.
        </p>
      </div>

      {previa.isPending && <p className="text-corpo text-muted">Conferindo a planilha…</p>}
      {erro && (
        <p role="alert" className="text-corpo text-ink">
          {erro}
        </p>
      )}

      {resumo && (
        <div className="flex flex-col gap-5">
          <p role="status" className="text-corpo font-semibold text-ink">
            {gravacao.data
              ? `${gravacao.data.novas} questão(ões) importada(s).`
              : `${resumo.total} linha(s): ${resumo.novas} nova(s), ${resumo.duplicadas.length} repetida(s), ${resumo.erros.length} com problema.`}
          </p>

          {!gravacao.data && resumo.novas > 0 && (
            <button
              type="button"
              onClick={() => arquivo && gravacao.mutate(arquivo)}
              disabled={gravacao.isPending}
              className={`${BOTAO_PRIMARIO} self-start`}
            >
              {gravacao.isPending ? "Importando…" : `Importar ${resumo.novas} questão(ões)`}
            </button>
          )}

          {resumo.duplicadas.length > 0 && (
            <p className="text-apoio text-muted">
              Ignoradas por já existirem na mesma área, linhas: {resumo.duplicadas.join(", ")}.
            </p>
          )}

          {resumo.erros.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-corpo font-semibold text-ink">Linhas que não entram</h2>
              <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto text-corpo text-ink-2">
                {resumo.erros.map((e) => (
                  <li key={e.linha}>
                    Linha {e.linha}: {e.motivo}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!gravacao.data && previa.data && previa.data.amostra.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-corpo font-semibold text-ink">
                {previa.data.amostra.length < previa.data.novas ? "As primeiras que entram" : "O que entra"}
              </h2>
              <ul className="flex flex-col gap-2">
                {previa.data.amostra.map((q) => (
                  <li key={q.linha} className="rounded-card border border-line px-4 py-3">
                    <p className="text-apoio text-muted">
                      Linha {q.linha} · {q.area} · gabarito {q.resposta_correta}
                    </p>
                    <p className="line-clamp-2 break-words text-corpo text-ink">{q.enunciado}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
