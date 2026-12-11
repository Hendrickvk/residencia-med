// Quanto um conteúdo anda quando é puxado além da borda: começa quase junto
// do dedo e endurece aos poucos, sem nunca passar de `dimensao` (a fórmula do
// "rubber band" do iOS; c = 0,55 é o valor da Apple). `excesso` é quanto o
// dedo ou a roda passaram do fim, com sinal.
export function bandaElastica(excesso: number, dimensao: number, c = 0.55): number {
  if (dimensao <= 0 || excesso === 0) return 0;
  const a = Math.abs(excesso);
  return Math.sign(excesso) * (1 - 1 / ((a * c) / dimensao + 1)) * dimensao;
}

// De onde a rolagem está, para que lado ainda dá para ir. Com uma folga de
// 1px porque `scrollLeft` vem fracionado em telas com zoom.
export function naBorda(scrollLeft: number, scrollWidth: number, clientWidth: number) {
  return { inicio: scrollLeft <= 1, fim: scrollLeft >= scrollWidth - clientWidth - 1 };
}
