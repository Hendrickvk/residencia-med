import { ImagemQuestao } from "../../components/ImagemQuestao";
import { TextoDiscussao } from "../../components/TextoDiscussao";
import { TextoEnunciado } from "../../components/TextoEnunciado";

// A questão como o admin a confere: enunciado, imagem, alternativas com o
// gabarito apontado e a explicação.

interface Props {
  questao: {
    id: number;
    enunciado: string;
    alternativas: Record<string, string>;
    resposta_correta: string;
    explicacao: string | null;
    tem_imagem: boolean;
  };
}

export function QuestaoCompleta({ questao: q }: Props) {
  return (
    <div className="flex flex-col gap-4 [overflow-wrap:anywhere]">
      <TextoEnunciado texto={q.enunciado} />
      {q.tem_imagem && <ImagemQuestao questaoId={q.id} alt={`Imagem da questão ${q.id}`} />}
      <ul className="flex flex-col gap-2">
        {Object.entries(q.alternativas).map(([letra, texto]) => (
          <li
            key={letra}
            className={`rounded-btn border px-3 py-2 text-corpo ${
              letra === q.resposta_correta ? "border-ink font-semibold text-ink" : "border-line-soft text-ink-2"
            }`}
          >
            {letra}) {texto}
            {letra === q.resposta_correta && " (gabarito)"}
          </li>
        ))}
      </ul>
      {q.explicacao ? (
        <TextoDiscussao texto={q.explicacao} />
      ) : (
        <p className="text-corpo text-muted">Sem explicação cadastrada.</p>
      )}
    </div>
  );
}
