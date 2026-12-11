import type { DiaEstudo } from "./types";

// A conta do calendário de estudo, à parte da tela para poder ser testada.

export const SEMANAS = 26;

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const DIAS_SEMANA = ["D", "S", "T", "Q", "Q", "S", "S"];

// Meio-dia, para a conta de dias não atravessar a meia-noite em nenhum fuso. `hoje`
// vem do servidor, que é quem sabe que dia é em Brasília.
function meioDia(iso: string) {
  return new Date(`${iso}T12:00:00`);
}
function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}

export interface Celula {
  iso: string;
  data: Date;
  futuro: boolean;
  registro: DiaEstudo | undefined;
}

export function montarGrade(hoje: string, dias: DiaEstudo[]) {
  const porDia = new Map(dias.map((d) => [d.dia, d]));
  const agora = meioDia(hoje);
  const fim = new Date(agora);
  fim.setDate(agora.getDate() + (6 - agora.getDay()));
  const total = SEMANAS * 7;
  const celulas: Celula[] = Array.from({ length: total }, (_, i) => {
    const data = new Date(fim);
    data.setDate(fim.getDate() - (total - 1 - i));
    const chave = iso(data);
    return { iso: chave, data, futuro: data > agora, registro: porDia.get(chave) };
  });
  // O rótulo do mês fica na primeira semana em que ele aparece.
  const meses = Array.from({ length: SEMANAS }, (_, s) => {
    const domingo = celulas[s * 7].data;
    const anterior = s > 0 ? celulas[(s - 1) * 7].data : null;
    return !anterior || anterior.getMonth() !== domingo.getMonth() ? MESES[domingo.getMonth()] : "";
  });
  return { celulas, meses, indiceHoje: celulas.findIndex((c) => c.iso === hoje) };
}

export function descreverData(d: Date, hoje: string) {
  if (iso(d) === hoje) return "Hoje";
  const ontem = meioDia(hoje);
  ontem.setDate(ontem.getDate() - 1);
  if (iso(d) === iso(ontem)) return "Ontem";
  const texto = d.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

export function descreverDia(r: DiaEstudo | undefined): string {
  if (!r || r.xp <= 0) return "Sem estudo";
  const partes = [`${r.xp} XP`];
  if (r.casos) {
    const certos = r.acertos !== undefined ? `, ${r.acertos} ${r.acertos === 1 ? "certo" : "certos"}` : "";
    partes.push(`${r.casos} ${r.casos === 1 ? "caso" : "casos"}${certos}`);
  }
  if (r.cartoes) partes.push(`${r.cartoes} ${r.cartoes === 1 ? "cartão" : "cartões"}`);
  if (r.meta) partes.push("meta da revisão cumprida");
  return partes.join(" · ");
}
