import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { useMe } from "../../lib/auth";
import { BOTAO_SECUNDARIO } from "../../lib/estilos";
import type { QuestaoMarcada } from "../../lib/types";
import { Identidade } from "./Identidade";
import { Lembretes } from "./Lembretes";
import { Marcadas } from "./Marcadas";
import { Plano } from "./Plano";
import { ProvaAlvo } from "./ProvaAlvo";

// Página da conta: quem ela é aqui, quando é a prova dela e o que ela guardou
// para rever. Não é um segundo Painel — nada aqui mede desempenho, que é
// assunto de lá.
export default function Perfil() {
  const { data: me } = useMe();
  const marcadas = useQuery({
    queryKey: ["marcadas"],
    queryFn: () => api.get<{ questoes: QuestaoMarcada[] }>("/me/marcadas"),
  });

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-3.5">
        <h1 className="text-titulo text-ink">Sua conta</h1>
        <Link to="/progresso" className={BOTAO_SECUNDARIO}>
          Ver seu crachá
        </Link>
      </div>

      <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Identidade me={me} />
        <ProvaAlvo me={me} />
        <Lembretes me={me} />
        <Plano me={me} />
      </div>

      <Marcadas
        questoes={marcadas.data?.questoes}
        isError={marcadas.isError}
        isPaused={marcadas.isPaused}
        isLoading={marcadas.isLoading}
        onTentarDeNovo={() => void marcadas.refetch()}
      />
    </div>
  );
}
