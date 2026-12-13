// Pontas esmaecidas nos carrosséis do celular ("fade the edges", vídeo do
// Charles Liu que o Hendrick mandou em 13/12). A borda some aos poucos só do
// lado em que ainda há o que rolar: no começo da fileira o primeiro cartão
// fica inteiro, e no fim o último também. Quanto esmaece cresce com o que
// falta rolar, até LARGURA_PONTA, para a ponta não "pular" ao chegar no fim.

export const LARGURA_PONTA = 32;

export interface Pontas {
  /** A fileira passa da largura da caixa (sem isso, nada de máscara). */
  rola: boolean;
  /** Largura do esmaecido à esquerda e à direita, em px. */
  inicio: number;
  fim: number;
}

export function medirPontas(scrollLeft: number, scrollWidth: number, clientWidth: number): Pontas {
  const resto = scrollWidth - clientWidth;
  if (resto <= 1) return { rola: false, inicio: 0, fim: 0 };
  // scrollLeft passa de [0, resto] durante a banda elástica do iOS.
  const x = Math.min(Math.max(scrollLeft, 0), resto);
  return {
    rola: true,
    inicio: Math.round(Math.min(x, LARGURA_PONTA)),
    fim: Math.round(Math.min(resto - x, LARGURA_PONTA)),
  };
}
