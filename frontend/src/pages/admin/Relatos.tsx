import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { EstadoVazio } from "../../components/EstadoVazio";
import { api, ApiError } from "../../lib/api";
import { BOTAO_PEQUENO } from "../../lib/estilos";
import { CabecalhoAdmin, EsqueletoAdmin } from "./CabecalhoAdmin";
import { FalhaAdmin } from "./FalhaAdmin";
import { QuestaoCompleta } from "./QuestaoCompleta";

// Relatos de erro em questão (`/admin/relatos`). O relato da aluna é o sinal
// mais barato de conteúdo errado: aqui ele vem com a questão inteira.

interface Relato {
  id: number;
  questao_id: number;
  parte: string;
  comentario: string | null;
  criado_em: string;
  usuario: string;
  banca: string | null;
  edicao: string | null;
  numero_prova: number | null;
  trecho: string;
  enunciado: string;
  alternativas: Record<string, string>;
  resposta_correta: string;
  explicacao: string | null;
  tem_imagem: boolean;
}

interface Relatos {
  total: number;
  relatos: Relato[];
}

// Horário de Brasília sem fuso: lido como texto, não muda de dia.
const diaHora = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 16)}`;

export default function AdminRelatos() {
  const { data, error, isLoading, isFetching, isPaused, refetch } = useQuery({
    queryKey: ["admin", "relatos"],
    queryFn: () => api.get<Relatos>("/admin/relatos"),
  });
  const queryClient = useQueryClient();
  const resolver = useMutation({
    mutationFn: (id: number) => api.post(`/admin/relatos/${id}/resolver`),
    // Também quando falha: um 409 quer dizer que a lista está velha.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin"] }),
  });

  if (isLoading) return <EsqueletoAdmin />;

  // Sessão recusada (na lista ou no botão) esconde o que já estava na tela.
  const recusa = [error, resolver.error].find(
    (e) => e instanceof ApiError && (e.status === 401 || e.status === 404),
  );
  if (!data || recusa) {
    return (
      <FalhaAdmin
        erro={recusa ?? error}
        ocupado={isFetching}
        pausado={isPaused}
        onTentarDeNovo={() => {
          resolver.reset();
          void refetch();
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-7">
      <CabecalhoAdmin titulo="Relatos de erro." atualizando={isFetching} onAtualizar={() => void refetch()} />

      {resolver.isError && (
        <p role="alert" className="text-corpo text-ink">
          {resolver.error instanceof ApiError ? resolver.error.message : "Não deu para resolver. Tente de novo."}
        </p>
      )}

      {data.relatos.length === 0 ? (
        <EstadoVazio mensagem="Nenhum relato pendente." />
      ) : (
        <>
          <p className="text-corpo tabular-nums text-ink-2">
            {data.total} pendente(s)
            {data.total > data.relatos.length && `, mostrando os ${data.relatos.length} mais recentes`}. Quem relatou é
            avisada quando o relato é resolvido.
          </p>
          <ul className="flex flex-col gap-4">
            {data.relatos.map((r) => (
              <CartaoRelato
                key={r.id}
                relato={r}
                ocupado={resolver.isPending}
                onResolver={() => resolver.mutate(r.id)}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function CartaoRelato({ relato: r, ocupado, onResolver }: { relato: Relato; ocupado: boolean; onResolver: () => void }) {
  // A questão só é montada quando aberta: com imagem, cada uma é um pedido.
  const [aberta, setAberta] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const prova = [r.banca, r.edicao].filter(Boolean).join(" ") || "—";

  return (
    <li className="flex flex-col gap-3 rounded-caso border border-line bg-surface p-5">
      <div className="flex flex-col gap-1 [overflow-wrap:anywhere]">
        <h2 className="text-bloco text-ink">
          {r.parte} · {prova}
          {r.numero_prova ? ` · questão ${r.numero_prova}` : ""}
        </h2>
        <p className="text-apoio tabular-nums text-muted">
          <Link to={`/admin/questoes/${r.questao_id}`} className="underline hover:text-ink">
            id {r.questao_id}
          </Link>{" "}
          · {r.usuario} em {diaHora(r.criado_em)}
        </p>
      </div>
      <p className={`text-corpo [overflow-wrap:anywhere] ${r.comentario ? "text-ink" : "text-muted"}`}>
        {r.comentario || "Sem comentário."}
      </p>

      <details onToggle={(e) => setAberta(e.currentTarget.open)}>
        <summary className="cursor-pointer text-apoio text-ink-2 [overflow-wrap:anywhere]">
          Ver a questão: {r.trecho}…
        </summary>
        {aberta && (
          <div className="flex flex-col gap-4 pt-4">
            <QuestaoCompleta questao={{ ...r, id: r.questao_id }} />
          </div>
        )}
      </details>

      <div className="flex flex-wrap items-center gap-3">
        {confirmando ? (
          <>
            <button type="button" onClick={onResolver} disabled={ocupado} className={BOTAO_PEQUENO}>
              Confirmar resolvido
            </button>
            <button type="button" onClick={() => setConfirmando(false)} disabled={ocupado} className={BOTAO_PEQUENO}>
              Cancelar
            </button>
            <span className="text-apoio text-muted">Não dá para reabrir.</span>
          </>
        ) : (
          <button type="button" onClick={() => setConfirmando(true)} className={BOTAO_PEQUENO}>
            Marcar como resolvido
          </button>
        )}
      </div>
    </li>
  );
}
