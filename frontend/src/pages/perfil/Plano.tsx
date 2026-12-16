import { Link } from "react-router-dom";
import { BOTAO_SECUNDARIO, CARTAO } from "../../lib/estilos";
import { mostraPlano, textoAte } from "../../lib/plano";
import type { Me } from "../../lib/types";

// O plano da conta. Só aparece com a cobrança ligada: desligada, todo mundo
// usa tudo e um bloco de plano só confundiria.
export function Plano({ me }: { me: Me | undefined }) {
  const plano = me?.plano;
  if (!plano || !mostraPlano(plano)) return null;
  const ate = textoAte(plano.ate);

  let titulo: string;
  let detalhe: string;
  if (plano.assinante && plano.origem === "teste") {
    titulo = "Teste grátis do Conduta+";
    detalhe = ate ? `Tudo liberado ${ate}.` : "Tudo liberado por enquanto.";
  } else if (plano.assinante) {
    titulo = "Conduta+";
    detalhe = ate ? `Seu acesso vai ${ate}.` : "Tudo liberado.";
  } else {
    titulo = "Conta grátis";
    detalhe = `${plano.limites.casos_por_dia} casos por dia no Praticar e um simulado por semana. A Revisão é sem limite.`;
  }

  return (
    <section className={`flex flex-col gap-4 ${CARTAO} p-6`}>
      <h2 className="text-bloco text-ink">Seu plano</h2>
      <div className="flex flex-col gap-1">
        <span className="text-corpo font-semibold text-ink">{titulo}</span>
        <span className="text-apoio text-ink-2">{detalhe}</span>
      </div>
      <Link to="/planos" className={`self-start ${BOTAO_SECUNDARIO}`}>
        {plano.assinante ? "Ver o que o Conduta+ tem" : "Conhecer o Conduta+"}
      </Link>
    </section>
  );
}
