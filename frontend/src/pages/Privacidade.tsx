import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Marca } from "../components/shell/Marca";
import { useRolou } from "../lib/movimento";
import { CARTAO_CASO } from "../lib/estilos";

// Política de privacidade (`/privacidade`). Rota pública: é o link que o Google
// exige na tela de permissão do "Continuar com o Google" antes de publicar o
// app, e o que a LGPD pede de quem guarda dados de conta.
//
// O texto descreve o que o código faz hoje. Mudou o que se guarda (uma tabela
// nova com dado pessoal, outro serviço que recebe dados, outro prazo), muda
// aqui também e atualiza ATUALIZADA_EM.

const ATUALIZADA_EM = "8 de dezembro de 2026";
const CONTATO_EMAIL = "contato@qualaconduta.com.br";
const RESPONSAVEL = "Hendrick van Kampen";

function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-bloco text-ink">{titulo}</h2>
      {children}
    </section>
  );
}

function Lista({ itens }: { itens: ReactNode[] }) {
  return (
    <ul className="flex list-disc flex-col gap-2 pl-5">
      {itens.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

export default function Privacidade() {
  const rolou = useRolou();
  return (
    <div className="min-h-dvh bg-ground">
      <link rel="canonical" href="https://qualaconduta.com.br/privacidade" />
      {/* O mesmo topo translúcido da página inicial: a marca fica à mão no texto longo. */}
      <div className="vidro-topo top-0 z-30" data-rolou={rolou || undefined}>
        <div className="mx-auto flex h-16 w-full max-w-[720px] items-center px-4">
          <Link to="/" aria-label="Conduta, página inicial">
            <Marca />
          </Link>
        </div>
      </div>
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-8 px-4 pb-10 pt-4">

        <header className="flex flex-col gap-2">
          <h1 className="text-subtitulo text-ink">Política de privacidade</h1>
          <p className="text-apoio text-muted">Atualizada em {ATUALIZADA_EM}.</p>
        </header>

        <div className={`flex flex-col gap-8 ${CARTAO_CASO} p-6 text-corpo text-ink-2 md:p-8`}>
          <p>
            O Conduta é uma plataforma de estudo para as provas de residência médica e do Revalida. Esta página
            explica quais dados guardamos sobre você, para que eles servem e como pedir que sejam corrigidos ou
            apagados. Seguimos a Lei Geral de Proteção de Dados (Lei 13.709/2018). O responsável pelos seus dados
            (controlador, na linguagem da lei) é {RESPONSAVEL}, que mantém o Conduta.
          </p>

          <Secao titulo="O que guardamos quando você cria uma conta">
            <Lista
              itens={[
                "Seu e-mail e a data em que a conta foi criada e confirmada.",
                "Sua senha, guardada só como um código embaralhado (hash bcrypt). Nem nós conseguimos ler a senha.",
                "O que você escolher pôr no perfil: nome de exibição, cor, foto e data da prova que vai fazer. Tudo opcional.",
                "Seu estudo: as respostas que você dá, o tempo de cada caso, as questões que marca, os simulados, a agenda da revisão espaçada, os cartões e baralhos que cria e os pontos e conquistas da plataforma.",
                "Os erros que você relatar numa questão, com o comentário que escrever.",
                "Suas preferências, como o tema claro ou escuro, a meta diária e se quer receber o lembrete de revisão por e-mail.",
              ]}
            />
          </Secao>

          <Secao titulo="Se você entra com o Google">
            <p>
              O Google nos envia seu nome, seu e-mail e um número que identifica a sua conta Google. Usamos o e-mail
              para criar ou achar a sua conta no Conduta, o número para reconhecer você nas próximas vezes e o nome
              como nome de exibição. Não recebemos a sua senha do Google nem acesso a mais nada da sua conta Google.
            </p>
          </Secao>

          <Secao titulo="O que registramos de quem só visita">
            <Lista
              itens={[
                "Quem responde casos sem conta tem um limite diário. Para contar, guardamos um código feito a partir do endereço IP e do dia, e não o IP em si.",
                "Para barrar tentativas repetidas de login e de cadastro, o servidor conta as tentativas por IP por alguns minutos, só na memória, sem gravar em banco.",
                "Quando o app dá erro no seu navegador, ele nos envia a mensagem do erro, a página e o tipo de navegador, para podermos corrigir. Esses registros são apagados depois de 30 dias.",
                "Como todo site, o servidor mantém registros técnicos dos acessos, que podem incluir o IP, por tempo limitado e só para segurança e diagnóstico.",
              ]}
            />
          </Secao>

          <Secao titulo="Para que usamos esses dados">
            <Lista
              itens={[
                "Para fazer a plataforma funcionar para você: entrar na conta, guardar seu progresso, montar a revisão espaçada e mostrar o seu desempenho.",
                "Para mandar os e-mails da conta: confirmação do e-mail, troca de senha e, só se você ligar, o lembrete de revisão.",
                "Para proteger a plataforma contra abuso, como cópia em massa do banco de questões e tentativas de invadir contas.",
                "Para melhorar o conteúdo e o app, olhando números de uso agregados e as questões com mais erros ou mais relatos.",
              ]}
            />
            <p>
              Não vendemos seus dados, não mostramos anúncios e não usamos ferramentas de rastreamento de terceiros.
            </p>
          </Secao>

          <Secao titulo="Com quem os dados ficam">
            <p>Usamos alguns serviços para hospedar e operar o Conduta. Cada um só recebe o que precisa:</p>
            <Lista
              itens={[
                "Oracle Cloud, em São Paulo: o servidor onde o Conduta roda.",
                "Neon, com servidores da Amazon em São Paulo: o banco de dados.",
                "Brevo: o envio dos e-mails da conta. Recebe seu e-mail e o texto da mensagem.",
                "ImprovMX: encaminha as mensagens que você manda para o nosso e-mail de contato.",
                "Google: o login com o Google, se você usar, e as fontes do site, que o seu navegador baixa dos servidores do Google.",
              ]}
            />
            <p>
              Alguns desses serviços podem tratar dados fora do Brasil. Fora isso, só entregamos dados a alguém se a
              lei ou uma ordem judicial exigir.
            </p>
          </Secao>

          <Secao titulo="Cookies e dados no seu navegador">
            <p>
              Usamos um único cookie, o da sessão, que mantém você conectado por até 12 horas e não serve para mais
              nada. O app também guarda algumas coisas no próprio navegador, como o tema escolhido, uma sessão de
              estudo em andamento e respostas que ainda não chegaram ao servidor, para você não perder nada se a
              internet cair. Isso fica só no seu aparelho.
            </p>
          </Secao>

          <Secao titulo="Por quanto tempo">
            <p>
              Os dados da conta ficam guardados enquanto ela existir. Se você pedir para apagar a conta, apagamos o
              e-mail, o perfil e todo o histórico de estudo. Os códigos de troca de senha e de confirmação de e-mail
              valem por 60 minutos e 48 horas, e os registros de erro são apagados em 30 dias.
            </p>
          </Secao>

          <Secao titulo="Seus direitos">
            <p>
              Você pode pedir a qualquer momento para ver os dados que temos sobre você, corrigir algum, receber uma
              cópia ou apagar a conta com tudo o que está nela. Nome, cor, foto e preferências você mesmo muda na
              página da sua conta. Para o resto, escreva para{" "}
              <a href={`mailto:${CONTATO_EMAIL}`} className="font-medium text-ink underline underline-offset-2">
                {CONTATO_EMAIL}
              </a>{" "}
              a partir do e-mail da conta, e respondemos em até 15 dias.
            </p>
          </Secao>

          <Secao titulo="Mudanças nesta política">
            <p>
              Se mudarmos o que guardamos ou com quem os dados ficam, atualizamos esta página e a data no topo. Se a
              mudança for grande, avisamos também dentro do app.
            </p>
          </Secao>
        </div>

        <Link to="/" className="self-center text-apoio text-muted underline-offset-2 transition-colors duration-hover hover:text-ink hover:underline">
          Voltar para o Conduta
        </Link>
      </div>
    </div>
  );
}
