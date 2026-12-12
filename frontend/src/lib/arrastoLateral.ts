import { bandaElastica } from "./bandaElastica.ts";

// As contas do arrastar para o lado (useArrastoLateral), separadas do React
// para dar para testar. `dx` é quanto o dedo andou na horizontal desde que
// pegou: negativo é para a esquerda, que é ir para a frente (o próximo caso
// vem da direita, como numa pilha de páginas).

export type Sentido = "frente" | "tras";

export interface Permitido {
  frente: boolean;
  tras: boolean;
}

// O gesto só vira arrasto lateral quando o dedo andou claramente mais para o
// lado do que para baixo; antes disso é toque, e se for para baixo é rolagem
// (que o navegador assume sozinho, pelo `touch-action: pan-y`).
export function eixoDoGesto(dx: number, dy: number, limiar = 10): "x" | "y" | null {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < limiar && ay < limiar) return null;
  return ax > ay * 1.2 ? "x" : "y";
}

function sentidoDe(dx: number): Sentido | null {
  if (dx < 0) return "frente";
  if (dx > 0) return "tras";
  return null;
}

// Para onde dá para ir, o cartão acompanha o dedo 1:1. Para onde não dá (o
// último caso, a primeira questão), ele endurece como a borda da rolagem do
// iOS: dá para sentir que ali não tem nada, sem o cartão sair do lugar.
export function posicaoArrastada(dx: number, largura: number, pode: Permitido): number {
  const s = sentidoDe(dx);
  if (!s || pode[s]) return dx;
  return bandaElastica(dx, largura);
}

// Onde o cartão pararia se o dedo soltasse com velocidade `v` (px/s): a
// mesma conta da folha (lib/folha.ts), com a desaceleração rápida do
// UIScrollView (0,99), porque o cartão é pesado e não desliza longe.
export function projetar(v: number, desaceleracao = 0.99): number {
  return ((v / 1000) * desaceleracao) / (1 - desaceleracao);
}

// Ao soltar: troca quando a parada projetada passa de um terço da largura, ou
// num peteleco claro (500 px/s, como o iOS) no mesmo sentido do arrasto. Um
// peteleco no sentido contrário desiste, mesmo depois de ter arrastado longe.
export function decidirTroca(dx: number, v: number, largura: number, pode: Permitido): Sentido | null {
  const s = sentidoDe(dx);
  if (!s || !pode[s] || largura <= 0) return null;
  const mesmoSentido = Math.sign(v) === Math.sign(dx);
  if (Math.abs(v) > 300 && !mesmoSentido) return null;
  if (mesmoSentido && Math.abs(v) > 500 && Math.abs(dx) > 16) return s;
  return Math.abs(dx + projetar(v)) > largura / 3 ? s : null;
}
