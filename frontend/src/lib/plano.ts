import type { FiltrosPratica, PlanoResumo } from "./types";

// Conduta+ no app. A regra mora no servidor (conduta/plano.py); aqui só o que
// a tela precisa para mostrar o plano e os limites.

/** Centavos em reais: 1990 → "R$ 19,90". */
export function formatarPreco(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** Mostra coisas de plano só com a cobrança ligada: desligada, ninguém vê preço. */
export function mostraPlano(plano: PlanoResumo | undefined): boolean {
  return !!plano?.cobranca;
}

/** Conta grátis de verdade: cobrança ligada e sem acesso pago, cortesia ou teste. */
export function contaGratis(plano: PlanoResumo | undefined): boolean {
  return !!plano?.cobranca && !plano.assinante;
}

/** "até 20 de dezembro", a partir do ISO do servidor. */
export function textoAte(ate: string | null): string | null {
  if (!ate) return null;
  const d = new Date(ate);
  if (Number.isNaN(d.getTime())) return null;
  return `até ${d.toLocaleDateString("pt-BR", { day: "numeric", month: "long" })}`;
}

/** Quanto sai por mês no plano anual, arredondado para baixo no centavo. */
export function mensalNoAnual(anualCentavos: number): number {
  return Math.floor(anualCentavos / 12);
}

/** O recorte sem o que é do Conduta+: na conta grátis ficam área, banca e quantidade. */
export function soLivre(f: FiltrosPratica): FiltrosPratica {
  return {
    ...f,
    especialidade_id: undefined,
    subtopico_id: undefined,
    tipo_pergunta: undefined,
    ano: undefined,
    apenas_erros: false,
    excluir_respondidas: false,
    apenas_marcadas: undefined,
  };
}
