import type { ReactNode } from "react";

// O "salvo" do app: um check que se desenha dentro de um círculo e um anel que
// pulsa uma vez a partir dele. Fica no lugar do botão ou ao lado dele, para a
// pessoa ver que deu certo sem precisar ler.
export function Confirmado({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span role="status" className={`inline-flex animate-entrar items-center gap-2 text-apoio font-medium text-ink-2 ${className}`}>
      <span className="relative flex h-5 w-5 shrink-0" aria-hidden="true">
        <span className="pulso-confirma absolute inset-0 rounded-full bg-t4" />
        <svg viewBox="0 0 20 20" className="relative h-5 w-5">
          <circle cx="10" cy="10" r="10" className="fill-t4" />
          <path
            d="M5.8 10.4l2.8 2.8 5.6-6"
            pathLength={1}
            fill="none"
            stroke="var(--on-ink)"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="check-desenha"
          />
        </svg>
      </span>
      {children}
    </span>
  );
}
