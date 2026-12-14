# Conduta

As provas oficiais do Revalida e do ENAMED, comentadas. O Conduta é uma plataforma de estudo para o Revalida, o ENAMED e provas de residência médica, no ar em **[qualaconduta.com.br](https://qualaconduta.com.br)**.

## O que tem

- **Provas oficiais, questão por questão.** Os cadernos do Revalida e do ENAMED na ordem em que caíram, e provas de residência de São Paulo (USP e UNICAMP). As questões anuladas ficam de fora.
- **O porquê de cada alternativa.** Você responde, vê na hora qual era a conduta e lê por que cada alternativa está certa ou errada.
- **Painel.** O desempenho por grande área, em níveis ancorados na nota de corte, e os temas onde você mais perde pontos.
- **Revisão espaçada.** Cada caso respondido volta no dia certo: dez minutos depois de um erro, e cada vez mais espaçado quando você lembra.
- **Simulados.** A prova inteira ou em blocos de até 25 questões, com 3 minutos por questão, como no dia. No Revalida, o resultado vem ao lado da nota de corte da edição.
- **Cartões.** Flashcards próprios, que seguem o mesmo ritmo da revisão.

As questões são das provas oficiais publicadas pelo INEP, pela FUVEST e pela COMVEST. As explicações são próprias do Conduta, escritas para cada questão e revisadas uma a uma.

## Como é feito

```
api/          API em FastAPI (rotas em api/routers/); a sessão fica num cookie httpOnly
conduta/      Regra de negócio: banco, filtros, revisão espaçada (SM-2), progressão e conquistas
admin/        Admin antigo, em Streamlit; sai depois que o admin do app (`/admin`) assentar
frontend/     App dos alunos: React 19, Vite, TypeScript e Tailwind CSS 3
scripts/      Rotina diária, backup do banco, importação de provas e páginas públicas
tests/        Testes da API e da regra de negócio (pytest)
deploy/       Serviços do systemd, Caddyfile e modelo do .env de produção
```

O banco é Postgres (Neon), o e-mail sai pelo Brevo, e a produção roda num servidor da Oracle Cloud atrás do Caddy, com HTTPS.

## Rodar localmente

Precisa de Python 3, Node.js e um banco Postgres. A conexão vem de `DATABASE_URL`, como variável de ambiente ou em `.streamlit/secrets.toml` (fora do git).

```bash
pip install -r requirements-dev.txt
uvicorn api.main:app --reload     # API em http://localhost:8000

cd frontend
npm install
npm run dev                       # app em http://localhost:5173

streamlit run admin/app.py        # admin antigo em http://localhost:8501
```

Outras variáveis, todas opcionais para desenvolver:

| Variável | Para quê |
|---|---|
| `JWT_SECRET_KEY` | Assina as sessões. Sem ela, cada processo sorteia uma e as sessões caem quando a API reinicia. |
| `ADMIN_EMAILS` | E-mails com acesso de admin, separados por vírgula. Sem ela, ninguém é admin. |
| `BREVO_API_KEY`, `EMAIL_REMETENTE` | Envio de e-mail: a chave do Brevo e o endereço de quem envia. Sem as duas, o e-mail — com o link de confirmação ou de troca de senha — vai para o log da API. |
| `EMAIL_REMETENTE_NOME` | Nome de quem envia os e-mails (padrão: Conduta). |
| `COOKIE_SECURE` | `true` quando o site é servido em HTTPS. |
| `CORS_ORIGENS` | Origens que podem chamar a API, separadas por vírgula. |
| `DATABASE_URL_TESTES` | Banco separado para os testes (abaixo). |

## Testes

```bash
pytest                                  # tudo
pytest tests/test_sm2.py                # um arquivo
pytest tests/test_sm2.py::test_nome     # um teste
cd frontend && npm run lint && npm run build
```

Os testes gravam no banco, por isso só rodam com `DATABASE_URL_TESTES` apontando para um branch do Neon. Sem ela, o pytest para antes de começar.

## Subir uma versão

O código fica no servidor em `/var/www/residencia-med`, como usuário `residenciamed` (todo `git` e `pip` ali vão com `sudo -u residenciamed`).

**API e admin:**

```bash
ssh residencia-med
cd /var/www/residencia-med
sudo -u residenciamed git pull
sudo -u residenciamed .venv/bin/pip install -r requirements.txt   # só se o requirements.txt mudou
sudo systemctl restart residencia-api residencia-streamlit
```

Se algum arquivo de `deploy/*.service` mudou, copie-o antes para `/etc/systemd/system/` e rode `sudo systemctl daemon-reload`.

**Front:** o build sai daqui, não do servidor (a máquina tem pouca memória), e entra com troca atômica:

```bash
bash scripts/empacotar_front.sh   # build + páginas das provas + sitemap + /tmp/dist.tgz, sempre juntos
scp /tmp/dist.tgz residencia-med:/tmp/dist.tgz
ssh residencia-med 'cd /var/www/residencia-med/frontend \
  && sudo -u residenciamed tar -xzf /tmp/dist.tgz --transform "s|^dist|dist.novo|" \
  && sudo -u residenciamed rm -rf dist.antigo \
  && sudo -u residenciamed mv dist dist.antigo && sudo -u residenciamed mv dist.novo dist'
```

O script existe porque o `npm run build` apaga o `dist/` e deixa o `sitemap.xml` mínimo do `public/`: o gerador tem de rodar depois, e o script falha se o sitemap não tiver as provas. Para voltar atrás, troque `dist.antigo` e `dist` de lugar.

O servidor roda três serviços (`deploy/`): `residencia-api`, `residencia-streamlit` e o timer `residencia-rotina` (rotina diária às 8h). O Caddy (`deploy/Caddyfile`) serve o front, a API em `/api` e o admin em `admin.qualaconduta.com.br`. Segredos ficam só no `/var/www/residencia-med/.env.production` do servidor (modelo em `deploy/.env.production.example`).

## Entrar com o Google

O botão só aparece quando a API tem `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` no `.env.production`. No Google Cloud, crie um ID do cliente OAuth do tipo "Aplicativo da Web", com a tela de permissão publicada ("Em produção") e este URI de redirecionamento: `https://qualaconduta.com.br/api/auth/google/retorno`. Depois de pôr as duas linhas no servidor, `sudo systemctl restart residencia-api`; `curl -s https://qualaconduta.com.br/api/auth/google` deve responder `{"ativo":true}`.

## Cuidados

- **Backup antes de mexer em dados de produção.** Rode `python scripts/backup_banco.py` antes de qualquer importação ou correção em massa. Ele é o único jeito de reconstruir o banco de questões. O backup semanal roda por `scripts/backup_semanal.cmd`.
- **Prova nova** entra por `scripts/importar_prova.py`, que simula primeiro e só grava com `--aplicar`.
- **Nunca ponha senha, chave ou e-mail de admin no código.** O repositório é público. Se vazar, troque a credencial: apagar do código não basta, porque o histórico do git continua público.
