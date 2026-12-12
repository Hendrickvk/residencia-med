import type { FiltrosPratica } from "./types";

// O recorte da última sessão começada no Configurador: quem estuda Cardiologia
// todo dia escolhia área, especialidade e quantidade de novo a cada sessão
// (auditoria de 11/12). Só o que vem do Configurador; "Praticar 10" do Painel e
// as marcadas do perfil são atalhos, não a escolha dela.
const CHAVE = "residencia-med:ultimo-recorte";

interface Guardado {
  // O mesmo navegador serve às duas contas do admin (a dele e a de QA).
  email: string;
  filtros: FiltrosPratica;
}

export function guardarUltimoRecorte(email: string, filtros: FiltrosPratica) {
  try {
    const recorte = { ...filtros };
    delete recorte.apenas_marcadas;
    localStorage.setItem(CHAVE, JSON.stringify({ email, filtros: recorte } satisfies Guardado));
  } catch {
    // Armazenamento bloqueado: o Configurador só abre com os filtros vazios.
  }
}

export function lerUltimoRecorte(email: string): FiltrosPratica | null {
  try {
    const bruto = localStorage.getItem(CHAVE);
    if (!bruto) return null;
    const g = JSON.parse(bruto) as Guardado;
    if (g?.email !== email || typeof g.filtros?.quantidade !== "number") return null;
    return g.filtros;
  } catch {
    return null;
  }
}
