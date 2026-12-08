import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Questao } from "./types";

// O que a página pública e o "Responder sem conta" pedem ao servidor sem sessão
// (api/routers/publico.py). Nada aqui depende de login.

export interface EdicaoPublica {
  banca: string;
  edicao: string;
  total: number;
}

export interface ResumoPublico {
  provas: number;
  questoes: number;
  casos_por_dia_sem_conta: number;
  // Opcional: um servidor ainda sem este campo não quebra a página inicial.
  edicoes?: EdicaoPublica[];
}

export function useResumoPublico() {
  return useQuery({
    queryKey: ["publico", "resumo"],
    queryFn: () => api.get<ResumoPublico>("/publico/resumo"),
    staleTime: 60 * 60_000,
    retry: 1,
  });
}

// O caso do visitante: o mesmo formato do Praticar, sem o estado da conta.
export type QuestaoVisitante = Omit<Questao, "marcada" | "recompensa">;

export interface CasoVisitante {
  questao: QuestaoVisitante;
  restantes: number;
  teto: number;
}

// Ids já respondidos hoje, para o sorteio não repetir. Por dia, no aparelho: é
// só para não repetir, e a cota de verdade é contada no servidor.
const CHAVE_VISTOS = "conduta.visitante.vistos";

function hoje() {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

export function vistosHoje(): number[] {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE_VISTOS) ?? "null");
    if (salvo?.dia === hoje() && Array.isArray(salvo.ids)) return salvo.ids.filter((i: unknown) => typeof i === "number");
  } catch {
    // localStorage indisponível ou corrompido: começa do zero.
  }
  return [];
}

export function guardarVisto(id: number) {
  try {
    const ids = [...new Set([...vistosHoje(), id])].slice(-50);
    localStorage.setItem(CHAVE_VISTOS, JSON.stringify({ dia: hoje(), ids }));
  } catch {
    // Sem onde guardar, o sorteio só pode repetir um caso. Nada se perde.
  }
}

// `questao`: o caso que a página pública de uma questão pediu (`/experimentar?q=`).
// O servidor sorteia outro quando esse não serve para visitante.
export function buscarCasoVisitante(questao?: number) {
  return api.get<CasoVisitante>("/publico/caso", {
    visto: vistosHoje().join(",") || undefined,
    questao: questao || undefined,
  });
}

// "1.234" e não "1234": número grande lido de relance.
export function formatarInteiro(n: number) {
  return n.toLocaleString("pt-BR");
}

// O mesmo que `slug_prova` em scripts/gerar_paginas_publicas.py:
// "REVALIDA", "2025/1" -> "revalida-2025-1". Se um mudar, o outro muda junto.
export function slugProva(banca: string, edicao: string) {
  return `${banca}-${edicao}`
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
