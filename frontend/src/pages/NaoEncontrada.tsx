import { Link } from "react-router-dom";
import { Marca } from "../components/shell/Marca";
import { BOTAO_PRIMARIO } from "../lib/estilos";

// Endereço de prova que não existe. O Caddy não tem como responder 404 aqui
// (quem não acha o arquivo cai no app), então a página se declara: título
// próprio e `noindex`, para o Google não tomá-la por uma cópia da home nem
// por um redirecionamento para ela.
export default function NaoEncontrada() {
  return (
    <div className="min-h-screen bg-ground px-4 py-10">
      <title>Página não encontrada — Conduta</title>
      <meta name="robots" content="noindex" />
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-8">
        <Link to="/" className="self-start" aria-label="Conduta, página inicial">
          <Marca />
        </Link>
        <div className="flex flex-col items-center gap-4 rounded-card border border-dashed border-line px-6 py-12 text-center">
          <h1 className="text-subtitulo text-ink">Página não encontrada</h1>
          <p className="max-w-[52ch] text-corpo text-ink-2">
            Este endereço não existe. A prova pode ter mudado de nome ou o link pode estar incompleto.
          </p>
          <Link to="/" className={BOTAO_PRIMARIO}>
            Ir para a página inicial
          </Link>
        </div>
      </div>
    </div>
  );
}
