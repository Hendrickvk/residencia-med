import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { EntrarComGoogle } from "../components/EntrarComGoogle";
import { Marca } from "../components/shell/Marca";
import { ApiError } from "../lib/api";
import { useAuthActions } from "../lib/auth";
import { useMolas } from "../lib/useMolas";
import { BOTAO_DESTAQUE, BOTAO_PRIMARIO, CAMPO, CARTAO_CASO } from "../lib/estilos";

// A pílula anda de 0 a 100% da própria largura, mais os 4px do vão entre as
// duas colunas (o mesmo `gap-1` do trilho).
function desenharPilula(el: HTMLElement, [p]: readonly number[]) {
  el.style.transform = `translateX(calc(${p}% + ${(p * 4) / 100}px))`;
}

export default function Login() {
  const location = useLocation();
  // "Criar conta" da página pública chega como /login?criar e já abre nessa aba.
  const [aba, setAba] = useState<"entrar" | "criar">(() =>
    new URLSearchParams(location.search).has("criar") ? "criar" : "entrar",
  );
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [confirmar, setConfirmar] = useState("");
  // Volta do Google com problema (api/routers/google.py). "cancelado" é ela
  // ter desistido na tela do Google: não é erro e não ganha mensagem.
  const [erro, setErro] = useState<string | null>(() => {
    const google = new URLSearchParams(location.search).get("google");
    if (google === "limite") return "Muitas contas criadas deste endereço. Tente de novo mais tarde.";
    if (google === "erro") return "Não deu para entrar com o Google. Tente de novo.";
    return null;
  });
  const [enviando, setEnviando] = useState(false);
  const pilulaRef = useMolas([aba === "criar" ? 100 : 0], desenharPilula);
  // Terceiro estado da tela, além de entrar/criar: pedir o link de
  // redefinição. Fica aqui em vez de virar rota porque é o mesmo cartão.
  const [esqueci, setEsqueci] = useState(false);
  const [pedido, setPedido] = useState(false);
  const { entrar, cadastrar, pedirRedefinicao } = useAuthActions();
  const navigate = useNavigate();
  // Volta para onde ela ia antes de cair aqui (RequireAuth). Só caminho
  // interno: o endereço não pode servir de redirecionamento para fora.
  const de = (location.state as { de?: string } | null)?.de;
  const destino = de && de.startsWith("/") && !de.startsWith("//") && !de.startsWith("/login") ? de : "/painel";

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    if (aba === "criar" && senha !== confirmar) {
      setErro("As senhas não coincidem.");
      return;
    }
    setEnviando(true);
    try {
      if (esqueci) {
        await pedirRedefinicao(email);
        setPedido(true);
        return;
      }
      if (aba === "entrar") await entrar(email, senha);
      else await cadastrar(email, senha);
      navigate(destino, { replace: true });
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : "Não foi possível conectar à API.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-ground px-4 py-10">
      <meta name="robots" content="noindex" />
      <div className="flex w-full max-w-[400px] animate-entrar flex-col gap-8">
        <div className="flex flex-col items-center gap-3 text-center">
          <Marca grande />
          <p className="text-corpo text-ink-2">As provas oficiais do Revalida e do ENAMED, comentadas.</p>
        </div>

        <div className={`flex flex-col gap-5 ${CARTAO_CASO} p-6 md:p-7`}>
          {/* Fundo da aba ativa desliza entre as duas colunas (iguais). É o mesmo
              seletor da página inicial: trilho cinza e uma pílula branca com
              sombra, na mesma mola. */}
          <div role="tablist" aria-label="Acesso" className="relative grid grid-cols-2 gap-1 rounded-[12px] bg-line-soft p-1">
            <span
              ref={pilulaRef}
              aria-hidden="true"
              className="absolute inset-y-1 left-1 w-[calc(50%-6px)] rounded-[9px] bg-surface shadow-[0_1px_3px_rgb(20_20_20/0.14),0_1px_1px_rgb(20_20_20/0.06)] dark:border dark:border-line dark:shadow-none"
            />
            {(["entrar", "criar"] as const).map((valor) => (
              <button
                key={valor}
                type="button"
                role="tab"
                aria-selected={aba === valor}
                onClick={() => {
                  setAba(valor);
                  setErro(null);
                }}
                className={`relative h-11 rounded-[9px] text-[15px] font-semibold transition duration-toggle active:scale-[0.97] ${
                  aba === valor ? "text-ink" : "text-ink-2 hover:text-ink"
                }`}
              >
                {valor === "entrar" ? "Entrar" : "Criar conta"}
              </button>
            ))}
          </div>

          {!esqueci && <EntrarComGoogle destino={destino} />}

          <form onSubmit={onSubmit} className="flex flex-col gap-4">
            <label htmlFor="login-email" className="flex flex-col gap-1.5">
              <span className="rotulo text-muted">E-mail</span>
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={CAMPO}
              />
            </label>
            {!esqueci && (
            <label htmlFor="login-senha" className="flex flex-col gap-1.5">
              <span className="rotulo text-muted">Senha</span>
              <input
                id="login-senha"
                type="password"
                autoComplete={aba === "entrar" ? "current-password" : "new-password"}
                required
                minLength={6}
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                className={CAMPO}
              />
            </label>
            )}
            {aba === "criar" && !esqueci && (
              <label htmlFor="login-confirmar" className="flex animate-entrar flex-col gap-1.5">
                <span className="rotulo text-muted">Confirmar senha</span>
                <input
                  id="login-confirmar"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={6}
                  value={confirmar}
                  onChange={(e) => setConfirmar(e.target.value)}
                  className={CAMPO}
                />
              </label>
            )}

            {erro && (
              <p role="alert" className="animate-entrar text-apoio font-medium text-t1">
                {erro}
              </p>
            )}

            {/* Mensagem de propósito vaga: dizer "não existe conta com esse
                e-mail" contaria a um estranho quem tem cadastro aqui. */}
            {pedido && (
              <p role="status" className="animate-entrar rounded-card border border-line bg-ground p-3 text-apoio text-ink-2">
                Se existe uma conta com esse e-mail, o link para criar uma senha nova já está a caminho. Ele vale
                por uma hora e só pode ser usado uma vez.
              </p>
            )}

            {/* Criar conta é o mesmo convite amarelo da página inicial; entrar segue tinta. */}
            <button
              type="submit"
              disabled={enviando}
              className={`${aba === "criar" && !esqueci ? BOTAO_DESTAQUE : BOTAO_PRIMARIO} mt-1 w-full`}
            >
              {esqueci ? "Enviar o link" : aba === "entrar" ? "Entrar" : "Criar conta"}
            </button>

            {aba === "entrar" && (
              <button
                type="button"
                onClick={() => {
                  setEsqueci((v) => !v);
                  setErro(null);
                  setPedido(false);
                }}
                className="self-center text-apoio text-muted underline-offset-2 transition-colors duration-hover hover:text-ink hover:underline"
              >
                {esqueci ? "Voltar para o login" : "Esqueci minha senha"}
              </button>
            )}
          </form>
        </div>

        {/* Quem caiu direto aqui (link salvo, e-mail) acha o que é o Conduta, e
            quem ainda não quer conta pode responder um caso antes. */}
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
          <Link
            to="/experimentar"
            className="text-apoio text-muted underline-offset-2 transition-colors duration-hover hover:text-ink hover:underline"
          >
            Responder um caso sem cadastro
          </Link>
          <Link
            to="/"
            className="text-apoio text-muted underline-offset-2 transition-colors duration-hover hover:text-ink hover:underline"
          >
            Conheça o Conduta
          </Link>
          <Link
            to="/privacidade"
            className="text-apoio text-muted underline-offset-2 transition-colors duration-hover hover:text-ink hover:underline"
          >
            Privacidade
          </Link>
        </div>
      </div>
    </div>
  );
}
