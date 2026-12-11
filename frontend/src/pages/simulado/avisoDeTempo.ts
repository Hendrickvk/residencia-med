// O cronômetro do simulado muda de cor aos 10 minutos e no último minuto
// (DESIGN_TRIAGEM.md §6). Cor sozinha não chega a quem usa leitor de tela, então
// cada faixa nova também vira uma frase, dita uma vez.

export type FaixaTempo = "normal" | "dez" | "ultimo" | "fim";

const ORDEM: FaixaTempo[] = ["normal", "dez", "ultimo", "fim"];

export function faixaDoTempo(restanteSeg: number): FaixaTempo {
  if (restanteSeg <= 0) return "fim";
  if (restanteSeg < 60) return "ultimo";
  if (restanteSeg < 600) return "dez";
  return "normal";
}

// A frase para quando a faixa aperta. `anterior` null é a prova abrindo: retomar
// com 8 minutos também avisa. Voltar para uma faixa mais folgada (o relógio do
// aparelho acertou) não diz nada.
export function avisoDaFaixa(anterior: FaixaTempo | null, atual: FaixaTempo): string | null {
  if (anterior !== null && ORDEM.indexOf(atual) <= ORDEM.indexOf(anterior)) return null;
  if (atual === "dez") return "Faltam menos de 10 minutos de prova.";
  if (atual === "ultimo") return "Falta menos de 1 minuto de prova.";
  if (atual === "fim") return "O tempo acabou. A prova está sendo entregue.";
  return null;
}

// O último minuto e o fim interrompem o que o leitor estiver lendo; os 10 minutos esperam.
export function avisoUrgente(faixa: FaixaTempo): boolean {
  return faixa === "ultimo" || faixa === "fim";
}
