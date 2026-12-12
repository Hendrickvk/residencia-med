// Quando a pílula de abas do rodapé encolhe, como a barra do Safari e do
// Apple Music no iPhone: rolando para baixo ela vira um botão pequeno e
// redondo, e qualquer subida a traz de volta inteira. Conta puro, sem DOM,
// para poder testar (tests/encolherAoRolar.test.ts); o hook que lê a
// rolagem fica em useEncolherAoRolar.ts.

/** Quanto é preciso descer, de uma vez, para a pílula encolher. Com 40px
 * ficava sensível demais no celular. */
export const LIMIAR_ENCOLHER = 60;
/** Folga no topo e no fim da página, onde a pílula fica sempre inteira. */
export const MARGEM_BORDA = 4;
/** Tremida de subpixel (rolagem com inércia, zoom) não conta como subida. */
const TREMIDA = 0.5;

export interface EstadoRolagem {
  encolhida: boolean;
  /** Última posição lida. */
  ultimoY: number;
  /** Onde começou a descida atual; os 60px contam a partir daqui. */
  inicioDescida: number;
}

export function estadoInicial(y = 0): EstadoRolagem {
  return { encolhida: false, ultimoY: y, inicioDescida: y };
}

/** Próximo estado depois de a página rolar até `y`, com `maxY` o fim dela. */
export function aoRolar(e: EstadoRolagem, y: number, maxY: number): EstadoRolagem {
  // No topo e no fim (também no elástico do iOS, que passa das bordas) a
  // pílula fica inteira: ali não há mais o que ler por baixo dela.
  if (y <= MARGEM_BORDA || y >= maxY - MARGEM_BORDA) {
    return { encolhida: false, ultimoY: y, inicioDescida: y };
  }
  const delta = y - e.ultimoY;
  if (delta < -TREMIDA) return { encolhida: false, ultimoY: y, inicioDescida: y };
  if (delta <= TREMIDA) return { ...e, ultimoY: y };
  const encolhida = e.encolhida || y - e.inicioDescida >= LIMIAR_ENCOLHER;
  return { encolhida, ultimoY: y, inicioDescida: e.inicioDescida };
}

/** Um toque no botão pequeno abre a pílula; a próxima descida recomeça a contar dali. */
export function expandir(e: EstadoRolagem): EstadoRolagem {
  return { encolhida: false, ultimoY: e.ultimoY, inicioDescida: e.ultimoY };
}
