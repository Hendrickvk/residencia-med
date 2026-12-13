// Põe o tema certo na página antes do primeiro quadro. Fica fora do bundle,
// como arquivo comum no <head> e sem `type="module"`, porque só assim roda
// antes de o navegador pintar: o main.tsx é módulo, roda depois, e no modo
// escuro a tela piscava em branco a cada recarga. Script inline resolveria
// também, mas o CSP do Caddy (`script-src 'self'`) bloqueia.
//
// Repete de propósito a regra de `temaInicial` (src/lib/theme.ts), com a mesma
// chave: escolha salva primeiro, senão o tema do sistema. Se mudar lá, mude
// aqui. As duas cores são o `--ground` claro e o escuro do theme.css; o
// `aplicarTema` do main.tsx confirma tudo logo depois, lendo do CSS.
(function () {
  var escuro;
  try {
    var salvo = localStorage.getItem("residencia-med:tema");
    escuro = salvo === "dark" || (salvo !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  } catch {
    return; // sem localStorage, o main.tsx decide como antes
  }
  document.documentElement.classList.toggle("dark", escuro);
  var cor = escuro ? "#0e1012" : "#f3f2ee";
  var metas = document.querySelectorAll('meta[name="theme-color"]');
  for (var i = 0; i < metas.length; i++) metas[i].setAttribute("content", cor);
})();
