import { Check, Minus } from "lucide-react";
import { useMe } from "../lib/auth";
import { BOTAO_PRIMARIO, CARTAO } from "../lib/estilos";
import { formatarPreco, mensalNoAnual, textoAte } from "../lib/plano";

// O que a conta grátis tem e o que o Conduta+ soma (plano de monetização,
// 13/12/2026). A assinatura ainda não tem como ser paga: o botão fica
// desligado até a forma de pagamento entrar. Revisão e cartões feitos à mão
// são de todo mundo, sempre.
const LINHAS: { item: string; gratis: string | boolean; mais: string | boolean }[] = [
  { item: "Casos no Praticar", gratis: "20 por dia", mais: "Sem limite diário" },
  { item: "Revisão espaçada", gratis: true, mais: true },
  { item: "Filtros por área e banca", gratis: true, mais: true },
  { item: "Filtros por tema, ano, tipo, erros e marcadas", gratis: false, mais: true },
  { item: "Simulados", gratis: "1 por semana, até 25 questões", mais: "Sem limite" },
  { item: "Prova oficial inteira", gratis: false, mais: true },
  { item: "Prioridades de estudo e nota projetada", gratis: false, mais: true },
  { item: "Desempenho por tipo de pergunta", gratis: false, mais: true },
  { item: "Cartões feitos à mão", gratis: true, mais: true },
  { item: "Importar cartões do Anki, CSV ou TSV", gratis: false, mais: true },
];

function Celula({ valor }: { valor: string | boolean }) {
  if (valor === true) return <Check size={18} strokeWidth={2.5} aria-label="Tem" className="text-ink" />;
  if (valor === false) return <Minus size={18} strokeWidth={2} aria-label="Não tem" className="text-faint" />;
  return <span className="text-apoio text-ink-2">{valor}</span>;
}

export default function Planos() {
  const { data: me } = useMe();
  const plano = me?.plano;
  const mensal = plano?.precos.mensal ?? 1990;
  const anual = plano?.precos.anual ?? 14990;
  const ate = textoAte(plano?.ate ?? null);

  let situacao: string;
  if (!plano?.cobranca) situacao = "Por enquanto, tudo do Conduta+ está liberado para todo mundo.";
  else if (plano.assinante && plano.origem === "teste") situacao = `Você está no teste grátis do Conduta+${ate ? `, ${ate}` : ""}.`;
  else if (plano.assinante) situacao = `Você tem o Conduta+${ate ? ` ${ate}` : ""}.`;
  else situacao = "Você está na conta grátis.";

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-2">
        <h1 className="text-titulo text-ink">Conduta+</h1>
        <p className="text-corpo text-ink-2">{situacao}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <section className={`flex flex-col gap-2 ${CARTAO} p-6`}>
          <span className="rotulo text-muted">Mensal</span>
          <span className="text-titulo text-ink">{formatarPreco(mensal)}</span>
          <span className="text-apoio text-muted">por mês</span>
        </section>
        <section className={`flex flex-col gap-2 ${CARTAO} p-6`}>
          <span className="rotulo text-muted">Anual</span>
          <span className="text-titulo text-ink">{formatarPreco(anual)}</span>
          <span className="text-apoio text-muted">
            por ano, o mesmo que {formatarPreco(mensalNoAnual(anual))} por mês
          </span>
        </section>
      </div>

      <section className={`${CARTAO} overflow-x-auto`}>
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="px-5 py-4 rotulo text-muted">
                O que tem
              </th>
              <th scope="col" className="px-5 py-4 rotulo text-muted">
                Grátis
              </th>
              <th scope="col" className="px-5 py-4 rotulo text-muted">
                Conduta+
              </th>
            </tr>
          </thead>
          <tbody>
            {LINHAS.map((l) => (
              <tr key={l.item} className="border-b border-line-soft last:border-0">
                <th scope="row" className="px-5 py-3.5 text-apoio font-medium text-ink">
                  {l.item}
                </th>
                <td className="px-5 py-3.5">
                  <Celula valor={l.gratis} />
                </td>
                <td className="px-5 py-3.5">
                  <Celula valor={l.mais} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {plano?.cobranca && !plano.assinante && (
        <div className="flex flex-col items-start gap-2">
          {/* Sem forma de pagamento ainda: o botão avisa em vez de levar a lugar nenhum. */}
          <button type="button" className={BOTAO_PRIMARIO} disabled>
            Assinar o Conduta+
          </button>
          <span className="text-apoio text-muted">A assinatura abre em breve.</span>
        </div>
      )}
    </div>
  );
}
