import type { ReactNode } from "react";

// Dois ícones no mesmo lugar: o que sai encolhe e desfoca, o que entra cresce e
// fica nítido. Os dois ficam montados, então a troca é uma transição, que pode
// ser interrompida no meio sem pular.
export function TrocaIcone({ ativo, inativo, ligado }: { ativo: ReactNode; inativo: ReactNode; ligado: boolean }) {
  return (
    <span className="grid place-items-center [&>*]:[grid-area:1/1]" aria-hidden="true">
      <span className="icone-troca flex" data-ativo={!ligado}>
        {inativo}
      </span>
      <span className="icone-troca flex" data-ativo={ligado}>
        {ativo}
      </span>
    </span>
  );
}
