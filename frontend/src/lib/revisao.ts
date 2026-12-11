import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { LevaRevisao } from "./types";

// `extra`: casos além da meta de hoje ("Revisar mais 10"); a meta não muda.
export function useLevaRevisao(extra = 0) {
  return useQuery({
    queryKey: ["revisao-leva", extra],
    queryFn: () => api.get<LevaRevisao>("/revisao/leva", { extra: extra || undefined }),
    staleTime: Infinity,
    gcTime: 0,
  });
}

export function definirMetaRevisao(meta: number) {
  return api.patch<{ meta_revisao_diaria: number }>("/me/meta-revisao", { meta });
}
