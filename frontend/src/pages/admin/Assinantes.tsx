import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { EstadoVazio } from "../../components/EstadoVazio";
import { api, ApiError } from "../../lib/api";
import { BOTAO_PEQUENO, BOTAO_PRIMARIO, CAMPO, CARTAO } from "../../lib/estilos";
import type { Assinante } from "../../lib/types";
import { CabecalhoAdmin, EsqueletoAdmin } from "./CabecalhoAdmin";
import { FalhaAdmin } from "./FalhaAdmin";

// Quem tem o Conduta+ agora (`/admin/assinantes`), e a cortesia: dar dias de
// Conduta+ a uma conta pelo e-mail, ou tirar. Pagamento ainda não existe;
// quando existir, as assinaturas pagas aparecem aqui também.

const ORIGEM: Record<string, string> = { teste: "Teste grátis", cortesia: "Cortesia" };

const dia = (iso: string) => new Date(iso).toLocaleDateString("pt-BR");

export default function AdminAssinantes() {
  const queryClient = useQueryClient();
  const { data, error, isLoading, isFetching, isPaused, refetch } = useQuery({
    queryKey: ["admin", "assinantes"],
    queryFn: () => api.get<{ cobranca: boolean; assinantes: Assinante[] }>("/admin/assinantes"),
  });
  const [email, setEmail] = useState("");
  const [dias, setDias] = useState("30");

  const dar = useMutation({
    mutationFn: () => api.post("/admin/assinantes", { email: email.trim(), dias: Number(dias) }),
    onSuccess: () => setEmail(""),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin", "assinantes"] }),
  });
  const tirar = useMutation({
    mutationFn: (id: number) => api.delete(`/admin/assinantes/${id}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin", "assinantes"] }),
  });

  if (isLoading) return <EsqueletoAdmin />;

  const recusa = [error, dar.error, tirar.error].find(
    (e) => e instanceof ApiError && (e.status === 401 || e.status === 404),
  );
  if (!data || recusa) {
    return (
      <FalhaAdmin
        erro={recusa ?? error}
        ocupado={isFetching}
        pausado={isPaused}
        onTentarDeNovo={() => {
          dar.reset();
          tirar.reset();
          void refetch();
        }}
      />
    );
  }

  const falha = dar.error ?? tirar.error;

  return (
    <div className="flex flex-col gap-7">
      <CabecalhoAdmin titulo="Assinantes" atualizando={isFetching} onAtualizar={() => void refetch()} />

      <p className="text-corpo text-ink-2">
        {data.cobranca
          ? "A cobrança está ligada: a conta grátis tem os limites do plano."
          : "A cobrança está desligada: todo mundo usa tudo, e nada muda para ninguém."}
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          dar.mutate();
        }}
        className={`flex flex-col gap-4 ${CARTAO} p-6`}
      >
        <h2 className="text-bloco text-ink">Dar Conduta+ de cortesia</h2>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <label htmlFor="cortesia-email" className="flex flex-col gap-1.5">
            <span className="rotulo text-muted">E-mail da conta</span>
            <input
              id="cortesia-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={CAMPO}
            />
          </label>
          <label htmlFor="cortesia-dias" className="flex flex-col gap-1.5">
            <span className="rotulo text-muted">Dias</span>
            <input
              id="cortesia-dias"
              type="number"
              min={1}
              max={3660}
              required
              value={dias}
              onChange={(e) => setDias(e.target.value)}
              className={CAMPO}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={dar.isPending || !email.trim()} className={BOTAO_PRIMARIO}>
            {dar.isPending ? "Dando…" : "Dar cortesia"}
          </button>
          <span className="text-apoio text-muted">Os dias se somam ao que a conta já tem.</span>
        </div>
      </form>

      {falha && (
        <p role="alert" className="text-corpo text-ink">
          {falha instanceof ApiError ? falha.message : "Não deu agora. Tente de novo."}
        </p>
      )}

      {data.assinantes.length === 0 ? (
        <EstadoVazio mensagem="Ninguém tem o Conduta+ com data agora." />
      ) : (
        <section className={`${CARTAO} overflow-x-auto`}>
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="px-5 py-3.5 rotulo text-muted">
                  Conta
                </th>
                <th scope="col" className="px-5 py-3.5 rotulo text-muted">
                  Como
                </th>
                <th scope="col" className="px-5 py-3.5 rotulo text-muted">
                  Até
                </th>
                <th scope="col" className="px-5 py-3.5">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.assinantes.map((a) => (
                <tr key={a.id} className="border-b border-line-soft last:border-0">
                  <td className="px-5 py-3 text-apoio text-ink">
                    {a.nome ? `${a.nome} · ` : ""}
                    {a.email}
                  </td>
                  <td className="px-5 py-3 text-apoio text-ink-2">
                    {ORIGEM[a.plano_origem ?? ""] ?? a.plano_origem ?? "—"}
                  </td>
                  <td className="px-5 py-3 text-apoio text-ink-2">{dia(a.plano_ate)}</td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      className={BOTAO_PEQUENO}
                      disabled={tirar.isPending}
                      onClick={() => {
                        if (window.confirm(`Tirar o Conduta+ de ${a.email}?`)) tirar.mutate(a.id);
                      }}
                    >
                      Tirar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
