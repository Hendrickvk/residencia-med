import { Link } from "react-router-dom";

// Quando o servidor recusa porque é do Conduta+ (ApiError com codigo
// "conduta_mais"), a tela mostra a mensagem dele e o caminho para os planos,
// em vez de um erro sem saída.
export function ConviteCondutaMais({ mensagem }: { mensagem: string }) {
  return (
    <p role="alert" className="text-apoio text-ink-2">
      {mensagem}{" "}
      <Link to="/planos" className="font-semibold text-ink underline underline-offset-2">
        Conhecer o Conduta+
      </Link>
    </p>
  );
}
