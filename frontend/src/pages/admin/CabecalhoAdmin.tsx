import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { BOTAO_SECUNDARIO } from "../../lib/estilos";

// O topo comum das telas do admin: as abas entre elas, o título, Atualizar e
// Sair do admin.

const ABAS = [
  { rotulo: "Uso", path: "/admin" },
  { rotulo: "Relatos", path: "/admin/relatos" },
  { rotulo: "Banco", path: "/admin/questoes" },
  { rotulo: "Explicações", path: "/admin/explicacoes" },
  { rotulo: "Assinantes", path: "/admin/assinantes" },
];

interface Props {
  titulo: string;
  // Sem `onAtualizar` (o formulário), não há o que atualizar.
  atualizando?: boolean;
  onAtualizar?: () => void;
}

export function CabecalhoAdmin({ titulo, atualizando, onAtualizar }: Props) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [saindo, setSaindo] = useState(false);
  const [falhouSair, setFalhouSair] = useState(false);

  async function sairDoAdmin() {
    setSaindo(true);
    setFalhouSair(false);
    try {
      await api.post("/admin/sair");
      // Os e-mails das contas não ficam em cache depois de sair.
      queryClient.removeQueries({ queryKey: ["admin"] });
      navigate("/painel");
    } catch {
      setSaindo(false);
      setFalhouSair(true);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Telas do admin" className="flex gap-5 border-b border-line">
        {ABAS.map((aba) => (
          <NavLink
            key={aba.path}
            to={aba.path}
            end={aba.path === "/admin"}
            className={({ isActive }) =>
              `-mb-px border-b-2 py-2 text-corpo transition-colors duration-hover ${
                isActive ? "border-ink font-semibold text-ink" : "border-transparent text-muted hover:text-ink"
              }`
            }
          >
            {aba.rotulo}
          </NavLink>
        ))}
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-3.5">
        <h1 className="text-titulo">{titulo}</h1>
        <div className="flex gap-3">
          {onAtualizar && (
            <button type="button" onClick={onAtualizar} disabled={atualizando} className={BOTAO_SECUNDARIO}>
              {atualizando ? "Atualizando…" : "Atualizar"}
            </button>
          )}
          <button type="button" onClick={() => void sairDoAdmin()} disabled={saindo} className={BOTAO_SECUNDARIO}>
            Sair do admin
          </button>
        </div>
      </div>
      {falhouSair && (
        <p role="alert" className="text-apoio text-ink">
          Não deu para sair do admin. Tente de novo.
        </p>
      )}
    </div>
  );
}

export function EsqueletoAdmin() {
  return (
    <div className="flex flex-col gap-7">
      <div className="h-[46px] w-72 animate-pulse rounded-card bg-line-soft" />
      <div className="h-[120px] animate-pulse rounded-caso bg-line-soft" />
      <div className="h-[300px] animate-pulse rounded-caso bg-line-soft" />
    </div>
  );
}
