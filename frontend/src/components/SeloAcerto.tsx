import { CheckCircle2, MinusCircle, XCircle } from "lucide-react";

// Certo, errado ou em branco como texto colorido com ícone, no lugar da
// etiqueta de fundo cheio. Etiqueta colorida em todo canto é um dos sinais de
// design feito às pressas (vídeo de Charles Liu, 13/12/2026), e é assim que a
// Apple marca um estado numa lista: o símbolo e a palavra, na cor do estado.
// As etiquetas do nível de triagem continuam: elas são a marca do Conduta.
type Tipo = "certo" | "errado" | "branco";

const ESTILO: Record<Tipo, { cor: string; Icone: typeof CheckCircle2 }> = {
  certo: { cor: "text-t4", Icone: CheckCircle2 },
  errado: { cor: "text-t1", Icone: XCircle },
  branco: { cor: "text-muted", Icone: MinusCircle },
};

export function SeloAcerto({ tipo, children, className = "" }: { tipo: Tipo; children: React.ReactNode; className?: string }) {
  const { cor, Icone } = ESTILO[tipo];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[13.5px] font-semibold ${cor} ${className}`}>
      <Icone size={15} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
      {children}
    </span>
  );
}
