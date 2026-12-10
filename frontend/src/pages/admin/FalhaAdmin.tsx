import { Navigate } from "react-router-dom";
import { EstadoFalha } from "../../components/EstadoFalha";
import { API_URL, ApiError } from "../../lib/api";
import { useMe } from "../../lib/auth";
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO } from "../../lib/estilos";

// O que a tela do admin mostra quando a API não entrega. Quem decide quem entra
// é o servidor (api/routers/admin.py); aqui só se traduz cada recusa:
// 404 = não é admin, ou entrou por senha; 401 com o texto da API = 2 h sem uso;
// 401 sem texto = a senha do Caddy, que fica na frente de /api/admin.

interface Props {
  erro: unknown;
  ocupado: boolean;
  pausado: boolean;
  onTentarDeNovo: () => void;
}

export function FalhaAdmin({ erro, ocupado, pausado, onTentarDeNovo }: Props) {
  const { data: me } = useMe();
  const status = erro instanceof ApiError ? erro.status : null;

  if (status === 404) {
    // Para quem não é admin, o endereço é como qualquer outro que não existe.
    if (!me?.is_admin) return <Navigate to="/painel" replace />;
    return <PedirGoogle mensagem="O admin só abre com o login do Google, não com a senha." />;
  }
  if (status === 401 && (erro as ApiError).message.startsWith("A sessão de admin")) {
    return <PedirGoogle mensagem="A sessão de admin expirou depois de 2 horas sem uso." />;
  }
  if (status === 401) {
    return (
      <Caixa mensagem="Falta a senha do servidor, a mesma do admin antigo. Digite-a na página que vai abrir e volte aqui.">
        <a href={`${API_URL}/admin/sessao`} target="_blank" rel="noreferrer" className={BOTAO_PRIMARIO}>
          Digitar a senha
        </a>
        <button type="button" onClick={onTentarDeNovo} disabled={ocupado} className={BOTAO_SECUNDARIO}>
          {ocupado ? "Tentando…" : "Tentar de novo"}
        </button>
      </Caixa>
    );
  }
  return (
    <EstadoFalha
      mensagem={status === 429 ? (erro as ApiError).message : "Não deu para carregar o admin."}
      ocupado={ocupado}
      pausado={pausado}
      onTentarDeNovo={onTentarDeNovo}
    />
  );
}

function PedirGoogle({ mensagem }: { mensagem: string }) {
  return (
    <Caixa mensagem={mensagem}>
      <a href={`${API_URL}/auth/google/iniciar?proximo=/admin`} className={BOTAO_PRIMARIO}>
        Entrar com o Google
      </a>
    </Caixa>
  );
}

function Caixa({ mensagem, children }: { mensagem: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-card border border-line px-6 py-12 text-center">
      <p className="max-w-[52ch] text-corpo text-ink-2">{mensagem}</p>
      <div className="flex flex-wrap justify-center gap-3">{children}</div>
    </div>
  );
}
