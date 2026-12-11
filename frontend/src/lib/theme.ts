const STORAGE_KEY = "residencia-med:tema";

export type Tema = "light" | "dark";

export function temaInicial(): Tema {
  const salvo = localStorage.getItem(STORAGE_KEY);
  if (salvo === "light" || salvo === "dark") return salvo;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

// Distingue "só caiu no padrão do sistema" de "já existe uma preferência
// concreta" (local ou já sincronizada do backend) — sem isso, todo reload
// reaplicaria o tema da conta e ignoraria uma escolha manual no navegador.
export function temaJaTemPreferencia(): boolean {
  return localStorage.getItem(STORAGE_KEY) !== null;
}

export function aplicarTema(tema: Tema) {
  document.documentElement.classList.toggle("dark", tema === "dark");
  // A barra de endereço do celular é pintada pela meta, não pelo CSS. Lê a cor
  // do tema já aplicado para não repetir aqui um valor que vive no theme.css.
  const ground = getComputedStyle(document.documentElement).getPropertyValue("--ground").trim();
  if (ground) pintarBarra(ground);
}

// O index.html traz uma meta para o sistema claro e outra para o escuro. Quando
// a pessoa escolhe um tema diferente do sistema, as duas precisam mudar, senão
// a do sistema continua valendo.
export function pintarBarra(cor: string) {
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute("content", cor));
}

export function corDaBarra(): string | null {
  return document.querySelector('meta[name="theme-color"]')?.getAttribute("content") ?? null;
}

export function persistirTema(tema: Tema) {
  localStorage.setItem(STORAGE_KEY, tema);
}
