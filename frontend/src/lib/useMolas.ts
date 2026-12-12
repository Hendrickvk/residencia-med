import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { criarMola, type Mola } from "./mola";

// Um elemento que vai em mola até um ou mais alvos (posição, largura...), para
// a pílula do rodapé, as abas do login e o sublinhado das abas andarem como o
// seletor da página inicial (Segmentado), e não numa curva CSS. Devolve uma
// ref de callback: o elemento pode sair e voltar à tela (modo foco) e é
// redesenhado onde a mola está. `desenhar` escreve só transform ou opacity e
// precisa ser estável (definida fora do componente).
//
// `alvos` null quer dizer "ainda sem medida": nada é desenhado. A primeira
// medida é fixada sem animar, para nada entrar deslizando do canto; as
// seguintes vão em mola, saindo do valor e da velocidade que estão na tela.
// Com menos movimento pedido, `para` já fixa no alvo (criarMola).
export function useMolas<T extends HTMLElement>(
  alvos: readonly number[] | null,
  desenhar: (el: T, valores: readonly number[]) => void,
): (el: T | null) => void {
  const elemento = useRef<T | null>(null);
  const molas = useRef<Mola[] | null>(null);

  const pintar = useCallback(() => {
    const el = elemento.current;
    const m = molas.current;
    if (el && m) desenhar(el, m.map((mola) => mola.valor));
  }, [desenhar]);

  const chave = alvos ? alvos.join(",") : null;
  useLayoutEffect(() => {
    if (!alvos) return;
    const m = molas.current;
    if (!m || m.length !== alvos.length) {
      m?.forEach((mola) => mola.parar());
      molas.current = alvos.map((a) => criarMola(a, pintar));
      pintar();
      return;
    }
    m.forEach((mola, i) => mola.para(alvos[i]));
    // `chave` resume `alvos`: um array novo com os mesmos números não reanima.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave, pintar]);

  useEffect(
    () => () => {
      molas.current?.forEach((mola) => mola.parar());
    },
    [],
  );

  return useCallback(
    (el: T | null) => {
      elemento.current = el;
      if (el) pintar();
    },
    [pintar],
  );
}
