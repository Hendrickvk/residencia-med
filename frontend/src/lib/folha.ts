import { bandaElastica } from "./bandaElastica.ts";

// As contas da folha que sobe de baixo (components/Dialog.tsx no celular),
// separadas do React para dar para testar. `y` é quanto a folha desceu do
// lugar dela: 0 é aberta, `altura` é fora da tela.

// Onde a folha para se o dedo soltar com velocidade `v` (px/s, positiva para
// baixo): a conta do UIScrollView com desaceleração normal (0,998). Quem joga
// a folha para baixo com força fecha mesmo sem ter arrastado até a metade.
export function projetar(v: number, desaceleracao = 0.998): number {
  return ((v / 1000) * desaceleracao) / (1 - desaceleracao);
}

// O dedo pode subir além do topo: a folha acompanha, mas endurece como a
// rolagem do iOS, sem nunca subir mais que a própria altura.
export function posicaoArrastada(y: number, altura: number): number {
  return y < 0 ? bandaElastica(y, altura) : y;
}

// Fecha quando a parada projetada passa da metade, ou quando o gesto é um
// puxão claro para baixo mesmo curto (como o iOS faz com 500 px/s).
export function deveFechar(y: number, v: number, altura: number): boolean {
  if (altura <= 0) return true;
  if (v > 500 && y > 0) return true;
  if (v < -300) return false;
  return y + projetar(v) > altura * 0.5;
}
