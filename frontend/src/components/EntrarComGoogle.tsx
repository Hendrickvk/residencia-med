import { useQuery } from "@tanstack/react-query";
import { API_URL, api } from "../lib/api";
import { BOTAO_SECUNDARIO } from "../lib/estilos";

// "Continuar com o Google" (api/routers/google.py). É um link, não um fetch: o
// servidor leva o navegador ao Google e o Google o devolve ao servidor, que
// põe o cookie de sessão e manda para `destino`. Sem GOOGLE_CLIENT_ID no
// servidor, `/auth/google` diz que está desligado e nada aparece.
export function EntrarComGoogle({ destino }: { destino: string }) {
  const { data } = useQuery({
    queryKey: ["auth", "google"],
    queryFn: () => api.get<{ ativo: boolean }>("/auth/google"),
    staleTime: Infinity,
    retry: false,
  });
  if (!data?.ativo) return null;
  const href = `${API_URL}/auth/google/iniciar?${new URLSearchParams({ proximo: destino })}`;
  return (
    <div className="flex animate-entrar flex-col gap-4">
      <a href={href} className={`${BOTAO_SECUNDARIO} w-full font-semibold text-ink`}>
        <LogoGoogle />
        Continuar com o Google
      </a>
      <div className="flex items-center gap-3 text-apoio text-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-line" />
        ou com e-mail
        <span className="h-px flex-1 bg-line" />
      </div>
    </div>
  );
}

// As cores do "G" são as do Google, exigidas pelas regras de marca deles para
// o botão de login. Não são as cores de triagem e não significam nível nenhum.
function LogoGoogle() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
