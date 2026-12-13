import { Lock } from "lucide-react";
import { Link } from "react-router-dom";
import { BOTAO_SECUNDARIO, CARTAO } from "../../lib/estilos";

// Na conta grátis (cobrança ligada), no lugar das prioridades, da nota
// projetada e do desempenho por tipo: o que ela ganharia, sem esconder que
// existe.
export function ConvitePlano() {
  return (
    <section className={`flex flex-col gap-4 ${CARTAO} p-6`}>
      <div className="flex items-center gap-2 text-muted">
        <Lock size={15} strokeWidth={2.5} />
        <span className="rotulo">Conduta+</span>
      </div>
      <p className="text-corpo text-ink">
        Veja os temas que mais rendem pontos na sua prova, a sua nota projetada e o seu acerto por tipo de pergunta.
      </p>
      <Link to="/planos" className={`self-start ${BOTAO_SECUNDARIO}`}>
        Conhecer o Conduta+
      </Link>
    </section>
  );
}
