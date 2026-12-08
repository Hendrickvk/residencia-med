# Conduta — sistema visual "Triagem"

> Especificação do app do aluno (`frontend/`). Substitui o `REDESIGN.md` ("laudo
> clínico") para o React; o `REDESIGN.md` segue valendo só para as 4 telas
> administrativas no Streamlit. Decidido em 2026-09-13 depois de duas rodadas de
> protótipo (canvas "Conduta Redesign", página "Rodada 2"). Comportamento e fluxos
> do MIGRACAO.md §0 continuam valendo sem exceção: feedback instantâneo, atalhos
> A–E / Enter / → / M, nada se desloca quando um dado chega, sem spinner de tela
> cheia.

## 1. Ideia central

A plataforma faz com o conhecimento do aluno o que o pronto-socorro faz com o
paciente: **classifica o risco e diz por onde começar**. A identidade inteira sai
daí:

- Cada área recebe um **nível de triagem** calculado pelo aproveitamento. O Painel é
  um quadro de triagem, não uma coleção de gráficos.
- A escala de cinco cores é a marca. Ela **só aparece quando significa um nível** —
  nunca como decoração, nunca como "cor da seção".
- Tudo o que não é nível é tinta sobre papel: preto, cinzas e branco. Botão
  primário é preto, não colorido.
- **Exceção: a cor que a pessoa escolhe** — avatar e pastas de flashcards. Ela sai
  de uma paleta própria (`frontend/src/lib/paleta.json`): dez famílias de oito
  tons, que desde 2026-09-24 incluem vermelho, laranja, amarelo, verde e azul
  (decisão do usuário, depois de as alunas acharem as cores poucas e parecidas).
  São outros hex, não os tokens `t1`–`t5`, e não significam nível; o que continua
  proibido é usar `t1`–`t5` fora do nível. O seletor é um disco radial
  (`components/SeletorCor.tsx`), e cada tom traz o texto que passa 4,5:1 por cima.
- **Segunda exceção: o metal das conquistas** (decisão do usuário, 31/10/2026, §6):
  bronze, prata e ouro pintam a medalha, a moeda e o trecho da barra de nível que a
  sessão rendeu. O grau também está no ícone da medalha, então a cor nunca carrega o significado sozinha, e o
  ouro é mais escuro e mais pardo que o amarelo de "Urgente", para não ser lido como
  nível.
- No Praticar e na Revisão, cada questão é um **caso** ("Caso 07", "Discussão do
  caso", "Conduta correta"). No Simulado continua "Questão", porque ali o aluno
  está reproduzindo a prova.

O que diferencia de concorrentes: nenhuma plataforma de questões usa a lógica da
classificação de risco para organizar o estudo, e nenhuma trata o botão primário
como tinta em vez de cor de marca.

## 2. Escala de triagem

| Nível | Nome          | Aproveitamento | Cor (claro) | Cor (escuro) | Texto sobre a cor |
|-------|---------------|----------------|-------------|--------------|-------------------|
| 1     | Emergência    | abaixo de 40%  | `#CF3328`   | `#F0574C`    | branco / tinta    |
| 2     | Muito urgente | 40 a 49%       | `#F17C1B`   | `#F58A34`    | tinta / tinta     |
| 3     | Urgente       | 50 a 59%       | `#EDBB1C`   | `#F2C94C`    | tinta / tinta     |
| 4     | Pouco urgente | 60 a 69%       | `#23804A`   | `#3DB372`    | branco / tinta    |
| 5     | Não urgente   | 70% ou mais    | `#2D6CD2`   | `#5B8FEA`    | branco / tinta    |

- **A escala gira em torno da nota de corte** (desde 26/09/2026): 60% separa "ainda
  não passa" (1 a 3) de "já passa" (4 e 5) — o corte do Revalida só objetivo foi 61
  na 2025/2 e 59 na 2026/1 —, e os 10 pontos que uma prova varia (o que o Painel
  explica ao lado da nota projetada) separam "passa, sem folga" (4) de "passa mesmo
  num dia ruim" (5). Abaixo do corte, cada 10 pontos é um nível a mais de urgência.
  As faixas antigas (40/55/70/85) foram escolhidas antes de se saber onde ficava a
  aprovação, e 68% saía "Urgente" 9 pontos acima do corte. O 60 é fixo de propósito,
  sem seguir cada edição, para as cores não mudarem a cada corte novo; rever só se
  os cortes do INEP se afastarem dele. A legenda do quadro diz isso numa linha ("Do
  verde em diante, no nível do corte do Revalida").
- "Tinta" = `--ink` do tema (quase preto no claro, quase branco no escuro). Os pares
  acima passam AA para texto de 13px em negrito; não trocar o texto de cor sem
  medir de novo.
- **Aproveitamento** é o acerto na primeira vez que o aluno responde cada questão
  (`db._PRIMEIRAS_TENTATIVAS`). Responder a mesma questão de novo mede se ele
  lembra dela, e isso é da Revisão ("Evolução da memória"), não do quadro.
- Áreas com **menos de 5 questões respondidas** não são classificadas: vão para a
  linha "Amostra insuficiente" (mesmo limite que já existia).
- A função de classificação é de apresentação e mora em `frontend/src/lib/triagem.ts`
  (mesmo precedente do limite de amostra, que já vivia no front). Se um dia a
  classificação alimentar regra de negócio (ex.: escolher questões), ela migra
  para `db.py`.
- **Semântica derivada da escala**: acerto = nível 4 (verde), erro = nível 1
  (vermelho), atenção = nível 2 (laranja, ex.: cronômetro do simulado com menos de
  10 min, ofensiva ainda não cumprida hoje). Amarelo e azul nunca significam
  acerto/erro.

## 3. Tokens

Todos como variáveis CSS em `src/styles/theme.css` (`:root` claro, `.dark` escuro)
e mapeados no `tailwind.config.js`. Nenhum hex solto em componente.

### Cor

```
                claro      escuro
--ground        #F2F3EF    #0E1012   fundo da aplicação
--surface       #FFFFFF    #16191C   cartões, barra superior, campos
--ink           #111315    #ECEDEA   texto principal, botão primário
--ink-2         #3E4247    #C3C6C2   texto secundário
--muted         #6C7178    #8E949A   rótulos, metadados
--faint         #8A8F96    #6B7077   placeholder, desabilitado
--line          #DFE1DC    #2A2E32   bordas
--line-soft     #ECEDE9    #22262A   trilhos de barra, divisores internos
--on-ink        #FFFFFF    #0E1012   texto sobre botão primário

--t1..--t5      ver §2
--t1-soft       #FCE4E1    #3A1714   fundo de alternativa errada
--t2-soft       #FDEBDB    #3A2410
--t3-soft       #FBF2D3    #3A3110
--t4-soft       #E1F2E7    #10301E   fundo de alternativa correta, ofensiva cumprida
--t5-soft       #E1EAF9    #142540
--focus         #2D6CD2    #5B8FEA   anel de foco (2px, offset 2px)

--bronze        #8A5A2B    #CF9A66   medalha de bronze (§1, segunda exceção)
--prata         #646C75    #AAB2BA   medalha de prata
--ouro          #8C6A0F    #D2A94B   medalha de ouro, moeda, o que a sessão rendeu na barra
```

### Tipografia

Uma família: **Archivo** (Google Fonts, variável em largura 62–125 e peso). A
personalidade vem de alternar a **largura**: condensada para rótulos, expandida
para números grandes.

```
display-xl  88px / 0.88 / 800 / largura 118% / tracking -0.045em  aproveitamento geral
display     60px / 0.85 / 800 / largura 118% / tracking -0.04em   número do caso, fila
h1          44px / 1.04 / 800 / tracking -0.03em                  título do Painel
h2          24px / 1.2  / 800 / tracking -0.02em                  "Resposta correta: B"
h3          17px / 1.3  / 700                                     títulos de bloco
corpo       15.5px / 1.55 / 400
enunciado   17.5px / 1.75 / 400 / largura 108% / tracking 0.005em   .leitura-enunciado
discussão   16.5px / 1.75 / 400 / largura 108% / tracking 0.005em   .leitura-discussao, cor --ink-2, em parágrafos
apoio       13.5px / 1.45 / 400, cor --muted
rótulo      13px / largura 70% / 700 / CAIXA ALTA / tracking 0.06em, cor --muted
```

- Números sempre com `tabular-nums` e no formato brasileiro (`63,9%`, `1.646`).
- Caixa alta só no **rótulo** (e nos nomes de nível dentro de etiquetas). Título,
  botão e texto corrido em caixa normal.
- A marca "Conduta": 21px, 800, largura 115%, tracking -0.03em, precedida do
  **símbolo**: cinco barras de 4px de largura, alturas 20/16/12/8/4px, nas cores t1→t5.
  Na barra superior, onde a marca é o link para o Painel, o cursor inverte a
  escala: cada barra vai à altura da sua oposta (`scaleY`, origem embaixo,
  320ms `suave`, 45ms de atraso entre elas) e volta ao sair — o t1 encolhe e o
  t5 cresce, que é o percurso que a plataforma existe para provocar. É a única
  animação decorativa do sistema, e só existe onde o hover já significa algo:
  no Login a marca não é link e fica parada, para não prometer clique.

### Forma, espaço, movimento

- Raios: 3px etiqueta · 4px cabeçalho de coluna · 5px botão e campo · 6px cartão e
  linha · 8px cartão do caso. Nada acima de 8px (a identidade é de ficha, não de app).
- Sem sombra. Separação por borda de 1px `--line` e contraste de superfície.
- Espaçamento em múltiplos de 4px; entre blocos do Painel, 28px.
- Ícones Lucide com traço 2px (combina com o peso da Archivo), 16px em linha, 18px
  em botão de ícone.
- **Movimento** (tokens em `tailwind.config.js`, ganchos em `src/lib/movimento.ts`).
  A plataforma não pode "cortar" de uma tela para outra; cada troca tem um
  movimento curto, sem quique e sem nada que atrase o aluno.
  - Curvas: `brand` `cubic-bezier(0.2, 0, 0.2, 1)` para troca de estado; `suave`
    `cubic-bezier(0.16, 1, 0.3, 1)` para o que entra, desliza ou cresce.
  - Durações: 120ms hover · 180ms revelação/troca de cor · 200ms caso ou tela
    entrando de lado · 240ms tela ou bloco subindo · 320ms deslizamentos
    (sublinhado da aba, traço da barra do rodapé, fundo de aba segmentada) · 700–1100ms só para
    barras enchendo, números contando e a linha do gráfico. Interface fica
    abaixo de 300ms (revisão das animações de 2026-09-25, pelas skills do Emil
    Kowalski).
  - Troca de tela entra pelo lado de onde vem: entre abas, pela ordem delas
    (Painel → Praticar → Simulado → Revisão → Baralhos); dentro de uma aba, pela
    profundidade do caminho (entrar num baralho vem da direita, voltar vem da
    esquerda) — `direcaoDaNavegacao`, em `lib/nav.ts`. Sem lado (perfil,
    primeira carga), sobe 8px (`animate-entrar`, também nas trocas de fase de
    Praticar/Simulado). O `main` tem `overflow-x-clip` para a entrada de lado
    não criar rolagem lateral.
  - Caso ou questão nova desliza no sentido da navegação
    (`animate-entrar-frente`/`-tras`, 12px em 200ms) e a página volta ao topo.
    É curto de propósito: numa sessão longa roda centenas de vezes, muitas pela
    tecla, e aí o movimento tem de ser quase imperceptível.
  - Menus, busca e diálogos crescem de 97% e saem encolhendo (`usePresenca`
    mantém montado durante a saída). Botões cedem ao clique (`active:scale`).
  - Avisos saem pelo caminho por onde entraram: o de respostas pendentes desce
    (`.presenca`, por transição, que retoma do meio se ele voltar), e o de
    relato resolvido, que é o primeiro bloco do Painel, encolhe junto com o
    vão, para a tela não pular quando ele some.
  - Só `transform` e `opacity` animam: o sublinhado da aba e a barra de
    progresso do estudo de cartões esticam por `scaleX`, não por `width`.
  - Painel é o único momento com coreografia: quadro em cascata (coluna mais
    grave primeiro), barras enchendo, aproveitamento e fila contando do valor
    anterior ao atual (só reanima se mudou) e a linha de 14 dias se desenhando.
  - Revelação da resposta: letra escolhida "carimba", etiquetas de conduta e
    discussão entram em sequência. O visto do fim de uma sessão de cartões
    carimba também: é raro, e é onde o movimento pode comemorar um pouco.
  - Seletor de cor: os oito tons saem de trás da cor tocada até o anel do disco
    (180ms `suave`, 30ms entre um e outro, o disco crescendo a partir dela) e
    voltam para ela ao fechar (120ms `brand`, todos juntos). Entrada por
    `@starting-style` e não por quadro de animação: aba que se declara escondida
    não roda `requestAnimationFrame`. A cor escolhida "carimba" na fileira.
  - Nada se desloca durante uma animação: números contam sobre a largura final
    reservada, percentuais entram em coluna já reservada.
  - `prefers-reduced-motion` zera durações e atrasos; contagens pulam direto ao valor.

### Ícone e instalação no celular

O ícone **é** o símbolo da marca (§3): as cinco barras da triagem, sem texto.
- `favicon.svg` (32×32, fundo transparente, tons do tema claro) serve a aba em
  qualquer tema. Um SVG em `public/` não é achado sozinho pelo navegador — o
  `<link rel="icon">` no `index.html` é obrigatório.
- `apple-touch-icon.png` (180), `icone-192.png` e `icone-512.png` são azulejos de
  fundo `--ground` escuro com as barras nos tons do tema escuro, ocupando 68% da
  largura para sobrar a zona segura do recorte circular do Android
  (`"purpose": "any maskable"` no `manifest.webmanifest`).
- `<meta name="theme-color">` existe porque a barra de endereço do celular não
  segue o CSS: o `aplicarTema` (`lib/theme.ts`) copia para ela o `--ground` do
  tema em vigor, senão a barra fica branca por cima do app escuro.
- Para refazer os PNGs: cinco retângulos de 4×{20,16,12,8,4} com vão de 2, raio 1,
  nas cores t1–t5 do tema escuro, centrados sobre `#0e1012`.
- O app instalado abre em `/painel` (`start_url`), porque `/` é a página pública.
- **Imagem de compartilhamento** (`public/compartilhar.png`, 1200×630, a prévia do
  link no WhatsApp e nas redes, pelas tags `og:*` do `index.html`): fundo escuro,
  símbolo e nome, a promessa da página pública e a escala de triagem com as faixas
  reais (0–39%, 40–54%...). A fonte é `frontend/marca/compartilhar.html`; manter
  abaixo de 300 KB, senão o WhatsApp não mostra.

## 4. Componentes

- **Botão primário**: fundo `--ink`, texto `--on-ink`, 600, altura 42–46px, raio 5.
  Pode carregar um `kbd` à direita ("Enter"). Hover: 88% de opacidade. Desabilitado:
  fundo `--line`, texto `--faint`.
- **Botão secundário**: fundo `--surface`, borda `--line`, texto `--ink-2`; hover
  troca a borda para `--muted`.
- **Etiqueta de nível**: fundo da cor do nível, texto conforme §2, rótulo condensado
  em caixa alta, raio 3.
- **Cabeçalho de coluna**: igual à etiqueta, altura 40px, largura total, nome à
  esquerda e contagem à direita.
- **Cartão de área**: superfície, borda, raio 6, padding 14. Nome (15px/600),
  percentual (30px/800, largura 110%), fração (13px `--muted`), barra de 4px na cor
  do nível. Clique leva ao Praticar filtrado, e o atalho "Praticar 10" fica
  **sempre visível** — botão de tinta no cartão de destaque, link de texto nos
  outros. Era revelado no hover até 2026-09-18, o que o tornava inalcançável em
  tela de toque: nenhuma ação pode depender de hover.
- **Dica de gráfico**: aparece em hover **e** em foco — ponto e barra levam
  `tabindex`, porque toque não gera hover. No gráfico de linha é texto de 12px/600
  com contorno na cor da superfície (`paint-order: stroke`), ancorado para dentro
  nas pontas; nas barras, caixa de superfície com borda `--line` e raio 3 acima da
  barra. Nunca usar o `title` nativo de HTML ou SVG: espera ~1s, não aceita estilo
  e não existe no celular.
- **Alternativa**: grade `[letra 32px] [texto] [extra]`, borda 1px, raio 6, padding
  12/14. Letra num quadrado de 32px, raio 4, fundo `--ground`.
  - Selecionada (antes de confirmar): borda 2px `--ink`, letra com fundo `--ink`.
  - Correta: borda 2px t4, fundo t4-soft, letra t4, etiqueta "Conduta correta".
  - Errada escolhida: borda 2px t1, fundo t1-soft, letra t1, etiqueta "Sua conduta".
  - Demais após confirmar: texto `--muted`, percentual de escolha à direita.
  - Abaixo de `sm` (640px) a etiqueta desce para baixo do texto e a coluna da
    direita fica só com o percentual: com os ~140px da etiqueta ali, o celular
    deixava ~30px para o texto, uma palavra por linha.
- **Campo / select**: altura 40px, borda `--line`, raio 5; foco com borda `--ink` e
  anel `--focus`.
- **kbd**: 11.5px, 600, padding 4/7, raio 4, fundo translúcido sobre o botão ou
  `--line-soft` fora dele.
- **Estado vazio**: caixa com borda tracejada `--line`, uma frase que orienta e no
  máximo um botão.
- **Estado de falha**: mesma caixa, borda **cheia** (a tracejada é do vazio), uma
  frase que não culpa o aluno e um "Tentar de novo". Sem cor de triagem: vermelho
  aqui seria decoração, e t1–t5 só codificam nível (§2). **Falha não é vazio** —
  até 2026-09-19 o Painel, a Revisão e o Praticar caíam no estado vazio quando a
  requisição não voltava, e a tela dizia "ainda não há respostas" ou "nenhuma
  revisão vencida hoje" a quem tinha histórico e fila. Toda tela cuja consulta
  principal pode falhar precisa distinguir `isError` de "não tem nada".
  São **três** estados, não dois, e a ordem é esta:
  1. **Tem dado** (mesmo velho): mostra o dado. Refetch que falhou não apaga a
     tela — é a regra que o `RequireAuth` já seguia.
  2. **Pausado** (`isPaused`): sem conexão ou aba em segundo plano. Aqui a caixa
     diz "Sem conexão agora. Assim que ela voltar, isto carrega sozinho." e
     **não tem botão**, porque o React Query retoma sozinho no foco/online e o
     `refetch()` não faz nada enquanto está pausado. Botão que não faz nada é
     pior que nenhum botão.
  3. **Falhou** (`isError`): aí sim a frase da tela e o "Tentar de novo".
- **Tela quebrada** (`BarreiraErro`, a barreira de erro na raiz do app): cartão de
  superfície centrado, "Esta tela quebrou.", uma frase e "Recarregar"; a mensagem
  técnica do erro aparece só em desenvolvimento. É o fundo do poço da interface,
  não um lugar para explicar o erro.
- **Skeleton**: blocos `--line-soft` com as dimensões finais.

## 5. Estrutura

**Barra superior (64px, `--surface`, borda inferior)** substitui o rail lateral.
Esquerda: marca. Centro-esquerda: abas Painel, Praticar, Simulado, Revisão (rótulo
curto de "Revisão espaçada") e Baralhos, com contagem numa etiqueta t1 quando
houver revisões ou cartões vencidos — aba ativa com sublinhado de 2px
`--ink`. Entre 1024 e 1279px a etiqueta de ofensiva mostra só o número. Direita: busca global (atalho
`/`), etiqueta de ofensiva (t4-soft se já estudou hoje — caso, revisão ou cartão,
`db.calcular_ofensiva` —, t2-soft se não e há dias em jogo; com a ofensiva em 0 não
há o que perder, e ela fica só com o contorno `--line` e o número em `--muted`, sem
o laranja de atenção), botão de
tema e avatar. O menu do avatar tem e-mail, prova alvo, **Acervo** (links do
Streamlit, só para `is_admin`) e Sair.

Abaixo de 1024px as abas descem para uma **barra no rodapé** (56px, `--surface`,
borda superior): cinco colunas iguais com ícone e rótulo curto, a contagem no
canto do ícone (com anel `--surface` que recorta o traço) e o mesmo traço de 2px
`--ink`, na borda de cima, deslizando até a aba ativa. Some no modo foco, e o
`main` reserva a altura dela no fim da página. Até 25/09 era um menu em gaveta
atrás de um botão ☰, e a contagem de revisões só aparecia com ele aberto — no
aparelho em que as alunas mais estudam. O aviso de respostas pendentes, que fica
no canto de baixo, sobe para baixo da barra superior nessa largura, para não
cobrir o rodapé. Abaixo de 640px a busca some da barra.

**Modo foco** (sessão de Praticar, Simulado em andamento, Revisão com fila): a barra
superior troca as abas por "Sessão de prática · {área}", progresso, cronômetro,
Marcar e Encerrar. O conteúdo fica numa coluna de 680px centralizada; é essa
largura, e não um limite no parágrafo, que mantém a linha curta com o texto indo
até a borda das alternativas. Medido com o texto real: ~63 caracteres por linha no
enunciado e ~68 na discussão (com 840px eram 85 e 98, cansativo de ler; um limite
em ch no parágrafo deixava um vão à direita das alternativas). Configurador e
resumo usam a mesma coluna, para nada mudar de largura entre as fases. Toda sessão
tem uma saída na própria barra (Encerrar, Finalizar ou Sair), e a marca à esquerda
é sempre um link para o Painel, inclusive no modo foco.

Conteúdo das demais telas: largura máxima 1360px, padding 36/40px.

## 6. Telas

### Painel
1. **Cabeçalho**: rótulo "Triagem de hoje · {dia da semana, data}"; h1 "{Área} é a
   sua maior lacuna." (com menos de 50 respostas: "Volume ainda baixo para
   conclusões." e apoio "Responda mais {n} questões para a triagem ficar
   confiável."); linha de apoio "{acertos} acertos em {total} questões · {hoje}
   questões hoje · prova em {n} dias" (até 25/09 era "{hoje} de 20": uma meta fixa
   que ninguém escolheu, ao lado da meta de revisão da Conduta de hoje); à direita, rótulo "Aproveitamento geral" e o
   percentual em display-xl.
2. **Conduta de hoje** (`pages/painel/CondutaHoje.tsx`, desde 25/09): logo abaixo
   do título, porque o Painel era um relatório de oito blocos e a fila de revisão —
   a única obrigação do dia — era o sétimo. Diagnóstico e conduta, nessa ordem.
   Cartão com o rótulo "Conduta de hoje" e, à direita, o seletor "Meta de revisão"
   (10/20/30/50, que decide quantos casos entram na primeira linha). Até três
   passos, na ordem em que valem: **revisão** ("{n} casos para revisar", duração
   estimada pelo tempo real do aluno e quantos podem esperar; em dia, "Revisão em
   dia" ou "Meta de revisão cumprida" com "Revisar mais"; sem nada vencido, "Nada
   para revisar hoje"), **cartões** (só quando há cartão vencido: quem não usa
   baralhos não é cobrada; abre o "Estudar tudo" por `/baralhos?estudar=tudo`) e o
   **tema nº 1** de "Onde você ganha mais pontos" ("Praticar {n}"). Cada passo com
   o ícone da sua aba num quadrado de 36px; feito vira um visto no t4-soft da
   ofensiva cumprida, sem nada a fazer fica apagado. **Um botão primário só**: o
   do primeiro passo pendente; os outros são secundários.
3. **Quadro de triagem**: 5 colunas, uma por nível, com cabeçalho e cartões de área
   ordenados do pior para o melhor. Coluna vazia: na tela larga, o cabeçalho fica só
   com o contorno da cor do nível (o cheio pesava como as colunas com área) e o
   estado vazio curto ("Nenhuma área com 70% ou mais ainda."); empilhadas, abaixo de
   1280px, as faixas vazias somem e uma linha diz "Nenhuma área em urgente, pouco
   urgente e não urgente." — antes eram três barras coloridas no celular dizendo 0. O primeiro cartão da coluna mais grave já mostra o
   botão "Praticar 10". Abaixo, legenda das faixas, a nota "Acerto no chute vale
   meio" e a linha "Amostra insuficiente". Em telas estreitas, as colunas viram
   grupos empilhados. Todo o Painel conta só a primeira resposta a cada questão, e
   nela o acerto marcado como chute vale 0,5 (`db._PRIMEIRAS_TENTATIVAS`): os
   acertos podem ter vírgula ("14,5 acertos").
4. **Nota projetada na prova** (`db.nota_projetada`), largura total, só com 50
   questões respondidas ou mais: a nota que o domínio de hoje dá numa prova do
   INEP (o domínio estimado de cada tema, o mesmo de "Onde você ganha mais pontos",
   pesado pelas questões de caderno do tema), com etiqueta de nível e
   "Provavelmente entre {x}% e {y}% numa prova de 100 questões". A faixa (95%) soma
   a incerteza das respostas à variação de uma prova só, então não fica menor que
   uns 10 pontos para cada lado, e a tela diz isso. Ao lado, "Provas oficiais
   feitas" (`db.simulados_oficiais_feitos`): as 5 últimas, com data, etiqueta de
   percentual e "já tinha visto {n} das {total}" quando o aluno respondeu questões
   do caderno antes de começar (o banco é feito dos cadernos, e nessas a nota mede
   memória). A prova feita em blocos entra numa linha só, "{prova} · em blocos",
   quando todos os blocos estão feitos; bloco solto não entra (25 questões não se
   comparam com a projeção numa prova de 100). Sem nenhuma, "Fazer uma prova
   oficial" abre o Simulado.
   **Nota de corte** (`db.corte_de_referencia`, a edição mais recente do Revalida só
   objetiva, hoje 59 de 100 na 2026/1): abaixo da faixa, uma régua de 0 a 100 com a
   faixa provável na cor suave do nível, o ponto da projeção na cor cheia e o corte
   como um traço `--ink` com "corte {n}" em cima; depois a frase "A nota de corte
   da 1ª etapa do Revalida {edição} foi {n} de 100. Sua projeção está {x} pontos
   abaixo do corte" (acima, ou "exatamente no corte"), com a projeção arredondada
   como no número grande. A régua é `aria-hidden`: a frase diz o mesmo. O
   veredito não ganha cor — t1–t5 são nível de triagem, não aprovação. Nas provas
   feitas, as do Revalida só objetivas ganham "· {x} pontos acima do corte" na
   linha de baixo (`db.comparar_com_corte`); as de 150 pontos, nada.
5. **Onde você ganha mais pontos** (`db.prioridades_estudo`), largura total: os 3
   temas com mais pontos a ganhar, pela fração dos cadernos do INEP (Revalida e
   ENAMED) que o tema ocupa × o que falta de domínio. Com poucas respostas, o
   domínio do tema é estimado a partir da especialidade, e o dela a partir da
   área, para uma resposta certa não virar 100%. Cada cartão: tema, especialidade ·
   área, o acerto ("Você ainda não praticou este tema", "Acertou 1 de 2 · pouca
   evidência" ou percentual com barra de nível a partir de 5 respostas), "Caiu em
   {n} das {total} provas do INEP" e "Praticar {n}" (10, ou o tema inteiro se tiver
   menos), que abre a sessão já filtrada. Todos os botões são secundários: o
   primeiro tema já é o passo "Praticar" da Conduta de hoje.
6. **O que mudou nesta semana** (`db.progresso_semana`), largura total, só quando
   houve questão nova desde segunda-feira: "{n} questões novas, {x} certas ({%})" e
   até 4 temas praticados, do mais praticado para o menos. Cada tema traz a
   especialidade, quantas novas e quantas certas, o que a Revisão cobrou dele na
   semana ("lembrou de {a} de {b}", a mesma definição de teste da Evolução da
   memória) e o domínio estimado na segunda → agora, o de agora em etiqueta de
   nível. Quem começou nesta semana não tem "antes": só aparece o agora.
7. **Evolução**, recolhida por padrão (desde 25/09): um botão da largura da página
   com o rótulo "Evolução", o que tem dentro ("Memória, tipos de pergunta, os
   últimos 14 dias e as revisões dos próximos 7") e uma seta que gira. Fechada,
   nada lá dentro é desenhado; aberta uma vez, fica aberta naquele aparelho
   (`localStorage`, preferência de tela). Dentro, os três blocos abaixo, que antes
   ocupavam o Painel inteiro depois da semana:
8. **Por tipo de pergunta** (`db.desempenho_por_tipo`), largura total: o mesmo
   aproveitamento do quadro separado pelo que a questão pede — Diagnóstico,
   Exames, Conduta e Conceitos (`db.TIPOS_PERGUNTA`). Cada tipo com percentual,
   fração e barra de nível a partir de 5 respostas ("Pouca evidência" antes), e o
   tipo inteiro é um botão para "Praticar 10" dele. Quando o melhor e o pior tipo
   com amostra diferem 15 pontos ou mais, uma frase aponta o ponto fraco.
9. **Duas colunas**: "Revisões dos próximos 7 dias" (barras — parte dentro da meta
   em `--ink`, o que passa dela em t2 (atenção), linha tracejada na meta, legenda
   só quando algum dia passa; a contagem de hoje, a meta e o "Revisar" moraram
   aqui até 25/09 e foram para a Conduta de hoje) e "Acerto nos últimos 14
   dias" (linha em `--ink` sobre as faixas de nível em transparência, último ponto
   marcado e rotulado; menos de 3 dias: "Histórico começa a aparecer no terceiro dia
   de estudo.").
10. **Evolução da memória** (`repeticao_espacada.evolucao_memoria`), largura total. Só
   conta como teste de memória o caso que voltou depois de pelo menos 1 dia sem ser
   visto (refazer 10 min depois do erro não conta). Frase da semana: "Nos últimos 7
   dias, {n} casos voltaram e você lembrou de {x} ({%})" com etiqueta de nível e,
   em apoio, a semana anterior, recuperados (errou e lembrou dias depois),
   consolidados e dias com revisão. Abaixo, três blocos: **Estágios dos casos**
   (barra empilhada aprendendo / consolidando / consolidado em `--faint` / `--muted`
   / `--ink` — não são níveis, então nada de t1–t5 — com legenda e contagem);
   **Retenção por semana** (8 blocos de 7 dias terminando hoje, escala 0–100%,
   o atual em `--ink` e os anteriores em `--muted`; semana com menos de 5 testes só
   marca o chão; nenhuma com amostra: caixa tracejada na altura do gráfico); **Onde
   você mais esquece** (até 4 especialidades com 5+ testes, da menor retenção, barra
   na cor do nível). O mesmo limite de amostra do quadro vale para todo percentual.

### Praticar
- **Configurador**: título "Praticar"; campos área, especialidade e tema (só os que
  têm casos, com a contagem; cada um depende do anterior, e o tema ocupa a linha
  inteira porque há nomes longos), banca, ano; tipo de pergunta (Todos e os quatro
  tipos) e quantidade como botões segmentados (10/20/30/50); dois interruptores; filtros escolhidos
  viram etiquetas removíveis; no rodapé, "{n} casos nesse recorte" à esquerda e
  o botão "Iniciar sessão de {n} casos" à direita. A contagem vem do servidor a
  cada mudança de filtro (`GET /praticar/contagem`) e manda no botão: ele
  anuncia o menor entre a quantidade escolhida e o que existe, e desliga em
  "Nenhum caso nesse recorte" — antes o recorte vazio só aparecia depois de
  começar a sessão. No celular esse rodapé gruda acima da barra de abas, com o
  botão na largura toda: o formulário é longo, e o botão e a contagem ficavam
  abaixo da dobra. Banca e ano só desligam quando não há opção nenhuma;
  carregando, ficam ativos com "Todas"/"Todos".
- **Sessão (modo foco)**: acima do cartão, "Caso" + número em display à esquerda,
  área · especialidade e selo de prova oficial à direita (o ícone dentro do texto,
  para acompanhar a primeira linha quando o selo quebra), com todas as provas em que
  o caso caiu ("Revalida 2025/2 · ENAMED 2025") e não só o caderno principal
  (`db.provas_das_questoes`). O tema não entra aí: numa
  questão que pede o diagnóstico ele entregaria o gabarito, então só aparece
  depois de confirmar, na discussão (decisão do usuário). Cartão com enunciado, imagem,
  pergunta, alternativas e, antes de confirmar, a dica "A–E selecionar", o
  interruptor **"Estou chutando"** (tecla `?`; "Chutando" no celular) e
  "Confirmar resposta". O chute se declara antes do gabarito, e não depois
  (decisão do usuário, 25/09): perguntado depois, quase todo mundo lembra de ter
  tido certeza e o dado sai inflado — e cada acerto custava um toque a mais. A
  tecla é `?` porque o `C` é a alternativa C. Progresso na barra superior: um
  quadrado por caso (t4 acerto, t1 erro, `--line` pendente).
- **Após confirmar**: estados de alternativa (§4) com percentual de escolha;
  bloco "Discussão do caso" com "Resposta correta: {letra}", "Você marcou {letra},
  como {x}% dos outros alunos" (só quando a distribuição chegar; o espaço fica
  reservado; com menos de 10 respostas de outros alunos
  (`db.MINIMO_RESPOSTAS_DISTRIBUICAO`): "Poucos alunos responderam este caso até
  agora." e nenhum percentual nas alternativas — "100% marcaram B" podia ser uma
  pessoa só), "Tema: {tema}" e a explicação em parágrafos (`src/lib/paragrafos.ts`: as explicações do banco
  são um bloco único, então a quebra é na exibição — um parágrafo para a resposta
  certa, um por alternativa discutida, alternativas curtas juntas, blocos longos
  divididos por frase; quebras escritas no texto têm prioridade). Depois de
  confirmar há um passo só, certo ou errado: "Próximo caso" com `Enter` ou `→`. Ao
  lado dele, a consequência do que foi gravado: errou, "Volta na sua revisão em 10
  min" (é verdade: o SM-2 agenda qualidade abaixo de 3 para 10 minutos,
  `repeticao_espacada.py`); acertou chutando, "Acerto no chute: vale meio no
  Painel"; acertou sem chutar, nada. O acerto sem a marca vai como `seguro`
  (qualidade 5), o chutado como `chute` (3), e o erro chutando também grava
  `chute`, para o dado dizer que era palpite (a qualidade do erro é 1 de todo
  jeito).
- **Resumo**: acertos em display, etiqueta de nível do aproveitamento da sessão,
  tempo médio por caso e desempenho por especialidade em linhas com barra de nível.
  No celular cada linha tem o nome em cima e a barra, o percentual e a fração
  embaixo: numa linha só, a barra (`minmax` com teto fixo) crescia antes da coluna
  `1fr` do nome, e a 393px o nome sumia inteiro (corrigido em 25/09).

### Simulado
- Configurador com duas abas. **Prova oficial**: as edições com caderno
  identificado, agrupadas por banca na ordem Revalida, ENAMED, USP, UNICAMP
  (`BANCAS_OFICIAIS`), com quem aplica a prova ao lado do nome. Cada linha tem a
  edição como título, total de questões e duração no ritmo oficial de 3 min por
  questão e, embaixo, o que a aluna já fez: "prova inteira" com a etiqueta da última
  vez; "em blocos" com a etiqueta da nota somada quando todos os blocos estão
  feitos, ou "{x} de {n} blocos" enquanto faltam (`db.edicoes_oficiais_do_aluno`,
  que calcula isso no servidor: o histórico do cliente vem cortado nos 10
  últimos). "Fazer esta prova" abre um diálogo que é escolha e confirmação ao
  mesmo tempo, porque o tempo não para depois do clique: a prova inteira (botão
  primário) ou um dos blocos (`db.dividir_em_blocos`: fatias seguidas do caderno
  com até 25 questões, tamanhos que diferem em no máximo 1 — 97 viram 25/24/24/24),
  cada um com "{n} questões · {tempo}", a etiqueta da última vez e "Começar" ou
  "Refazer". Edição de um bloco só não mostra a parte dos blocos. O foco do
  diálogo cai em "Agora não" (`data-autofocus`): um Enter distraído não começa uma
  prova de 5 horas. **Montar simulado**: área, banca, quantidade e tempo.
- Bloco em andamento e resultado de bloco levam o nome "{prova} · bloco {n}"
  (`nomeProvaOficial`); a linha de procedência da questão fica só com a edição e o
  número no caderno, e o resultado diz "neste bloco".
- No resultado da prova inteira do Revalida, logo abaixo dos números, a nota de
  corte da 1ª etapa daquela edição (`simulado.corte`, `db.comparar_com_corte`). Nas
  provas só objetivas (2025/2 em diante): "A nota de corte da 1ª etapa nesta edição
  foi 61 de 100. Contando o ponto das 7 questões anuladas, que o INEP deu a todos,
  a sua seria 70: 9 pontos acima do corte." Nas de 150 pontos (até a 2025/1), só o
  corte, sem veredito: a discursiva entrava na soma, e só a objetiva não diz se
  ela passaria. Bloco e simulado montado não mostram corte; o ENAMED também não
  (o corte dele é numa escala de TRI).
- Prova em andamento e ainda dentro do tempo aparece acima das abas, com borda
  `--ink` e "Continuar prova"; ao retomar, abre na primeira questão em branco.
- Mesmo cartão e alternativas do Praticar, sem feedback e sem o tema (o resultado
  mostra, junto da discussão). Na prova oficial, a linha
  de procedência mostra a edição e o número da questão no caderno.
- Cronômetro em h:mm:ss a partir de 1 hora (a prova oficial passa de 4 horas).
- Barra superior em modo foco com o cronômetro regressivo em display condensado:
  `--ink` normal, t2 com menos de 10 min, t1 com menos de 1 min. Sem piscar.
- Grade de navegação com três estados: respondida (fundo `--ink`), marcada (canto
  t3), em branco (só borda). Questão atual com anel `--focus`.
- Diálogo de finalização informa quantas ficaram em branco.
- Tempo de tela por questão (`simulado_itens.tempo_ms`): cada passagem pela questão
  vai para o servidor ao sair dela, ao finalizar e quando a aba some; aba escondida
  não conta.
- Resultado: aproveitamento com etiqueta de nível; "Tempo médio de {mm:ss} por
  questão respondida, dentro (ou acima) do ritmo de {mm:ss} da prova", em que o
  ritmo é o tempo do simulado dividido pelas questões (3 min na prova oficial), e em
  quantas questões passou dele; quadro de triagem por área do simulado; "Temas para
  revisar" (`db.temas_errados_simulado`): temas com erro ou em branco, mais erros
  primeiro e, no empate, os que mais caem no INEP, 8 visíveis e "Mostrar os {n}
  temas", cada um com especialidade, "acertou {x} de {y}" e "Praticar {n}" já
  filtrado pelo tema; na revisão
  completa, o tempo de cada questão, em `--ink` e negrito quando passou do ritmo, e
  um traço na que o aluno nem abriu.
  Simulado de antes da medição não mostra tempo.
- No resultado de um bloco, quando todos os blocos da edição já foram feitos, um
  painel "Prova completa, em blocos" (borda `--ink`, como a prova em andamento):
  o aproveitamento da prova inteira com a última vez de cada bloco
  (`db.prova_em_blocos`), a etiqueta do nível, "Com a última vez de cada bloco,
  a prova inteira fica em {x} de {y} questões" e a linha do corte. O
  aproveitamento do resultado — o do simulado e o da prova completa — tem uma
  casa decimal e o nível sai do valor exato: arredondado, 58,6% virava "59%" ao
  lado de "0,4 ponto abaixo do corte de 59". Com a casa decimal, a primeira coluna
  dos números ficou mais larga (1,5 para 1 nas outras duas): "100,0%" não cabia num
  terço. A distância ao corte usa o singular abaixo de 2 ("0,4 ponto", "1,5 ponto").
- **Cartão para compartilhar** (`lib/cartaoResultado.ts`), só no resultado da prova
  oficial inteira (um bloco não é o resultado de uma prova) ou, no bloco que fecha
  a prova, o da prova em blocos somada, com "{edição} · em blocos" no cartão e
  "Compartilhar a prova inteira" no botão — quatro sentadas não são cinco horas
  seguidas, e o cartão não finge que são: botão secundário
  "Compartilhar resultado" logo abaixo dos números. Imagem
  1080×1350 (4:5, o que o WhatsApp e o Instagram mostram inteiro), sempre nos tokens
  `.dark` como a prévia do link: marca, edição, aproveitamento grande, "{x} acertos
  em {y} questões", até cinco áreas do pior para o melhor com a barra na cor do
  nível, e a assinatura "Descubra onde você perde pontos." + endereço. **Sem a
  etiqueta do nível** (decisão do usuário): quem vê o cartão não conhece a escala, e
  "Urgente" ao lado de um bom resultado inibe quem postaria. **Nunca leva questão,
  alternativa ou gabarito**: o que circula é o
  resultado dela, a plataforma vai como assinatura. É desenhada quando o resultado
  chega, para o toque abrir o compartilhamento na hora (o `share` perde o gesto se
  esperar o desenho). Celular: compartilhamento do sistema; computador: baixa o PNG
  e avisa "A imagem foi para a pasta de downloads." — a janela de compartilhar do
  Windows não tem "salvar".

### Revisão espaçada
- A fila é o que o SM-2 já venceu mais as questões marcadas pelo aluno
  (`repeticao_espacada.fila_revisao`). Casos nunca respondidos não entram: não há
  o que revisar, e eles são do Praticar. A contagem da aba, do Painel e o
  "restantes" da barra saem dessa mesma fila e precisam sempre bater.
- Meta diária (padrão 20, `usuarios.meta_revisao_diaria`, `plano_revisao`): a tela
  oferece só os casos que cabem no que falta da meta, em ordem de prioridade —
  reaprendendo (errou), marcadas, depois as mais atrasadas em relação ao próprio
  intervalo e as de menor facilidade. Só avaliações na Revisão consomem a meta. O
  que passa dela espera sem alerta: meta cumprida mostra "Meta de hoje cumprida" e
  "Revisar mais 10". A barra mostra os restantes com a duração estimada.
- Um caso por vez, contagem restante na barra superior, "Recomeçar fila" e "Sair"
  (volta ao Painel; cada avaliação já foi gravada).
- O aluno responde de novo, como no Praticar (A–E, Enter), e vê a correção, o
  tema e a discussão. Quem decide se foi erro é o gabarito: resposta errada agenda sozinha
  ("Volta na sua revisão em 10 min" + "Próximo caso", Enter). Resposta certa pede
  "Como foi lembrar?": "Com esforço" (t2), "Lembrei" (t4), "Fácil" (t5), teclas
  1–3, cada botão com o prazo que vai de fato agendar ("volta em 6 dias"), vindo de
  `repeticao_espacada.prever_prazos` — nunca um prazo fixo escrito no front (os
  antigos "Bom — 4 dias"/"Fácil — 10 dias" não batiam com o SM-2). Quadrado de 10px
  da cor do nível antes do rótulo; nada de borda lateral colorida.
- Toda avaliação (Praticar, Simulado, Revisão) grava uma linha em
  `revisao_eventos`: nota, acerto, alternativa, estado antes/depois, atraso e
  tempo. É a base da estimativa de duração e da Evolução da memória no Painel.
- Fim da fila com casos avaliados: resumo "Lembrou {x} de {n} casos.", com a
  retenção de primeira (etiqueta de nível), quantos voltam em 10 min e a próxima
  leva; se houve, uma frase com os recuperados e consolidados da sessão (quem
  decide é o servidor, `classificar_eventos`).
- Fila vazia: estado vazio com a próxima leva ("As próximas 8 vencem na quinta.") e
  "Praticar casos novos".

### Progressão

Protótipo no canvas [Conduta Progressão](https://claude.ai/artifact/XTQLEHosgjB3osSZVYbRo7);
as regras do jogo estão em `progressao.py` e os porquês no `HISTORICO.md`. **Sóbria
durante o caso, forte nos marcos** (decisão do usuário, 31/10/2026). A intensidade
acompanha a raridade: o que se repete dezenas de vezes por dia quase não aparece.

- **Durante o caso**: só `+10 XP` em negrito, na linha de "Discussão do caso", do lado
  direito, numa linha que já existia (nada se desloca). Quem diz quanto é o servidor,
  no lote (`recompensa`), como os prazos da Revisão. No Simulado, nada até finalizar:
  XP durante a prova vazaria o gabarito.
- **Fim da sessão** (`components/RecompensaSessao.tsx`, em Praticar, Revisão, Baralhos
  e Simulado), logo abaixo do título: `+170` em `num-lg` contando, a barra de nível (o
  que já tinha em tinta, o que a sessão rendeu em `--ouro`), o que cada área ganhou e a
  próxima patente. A barra enche por `scaleX` e os números contam sobre a largura
  reservada, porque a última resposta da fila pode chegar depois de a tela abrir.
- **Subir de nível** acontece quase todo dia no começo, então não interrompe: o número
  do nível carimba dentro do próprio bloco. Só a **troca de patente** abre um diálogo,
  com o crachá novo e o que ela libera: são sete na carreira inteira.
- **Anel de nível** (`components/AnelNivel.tsx`): em volta do avatar na barra superior,
  em tinta sobre `--line`, sem ocupar largura nenhuma (o avatar encolhe de 36 para 28px
  dentro dos mesmos 36). Na barra o anel ocupa o lugar da moldura, que só aparece no
  crachá, no Perfil e nas prévias da loja.
- **Menu da conta**: o título equipado abaixo do nome; nível, patente, uma barra fina e o
  saldo de moedas, que levam a `/progresso`.
- **Faixa no Painel**, abaixo da Conduta de hoje: nível, barra e quanto falta, mais
  "Acertos em dobro hoje: 3 de 10" (some ao completar) e os avisos de que uma proteção
  segurou a ofensiva ontem e de até quando vale o XP em dobro. Sem botão primário, porque
  o da Conduta de hoje é o único da tela.
- **`/progresso`** é o "Seu perfil" do menu da conta (decisão do usuário, 31/10: ele abria
  a edição, e quem queria ver as customizações não as achava). Fora do `NAV`, com "Editar
  seu perfil" no cabeçalho, que leva a `/perfil`. Abaixo do título, a frase é o que falta ("Faltam 120 XP para o nível 15."), como o Painel é o diagnóstico; ao
  lado, o crachá; abaixo, a trilha das patentes, a experiência por área e o mapa de
  calor em tons de `--ink` (nenhum t1–t5, porque não é nível). A frase abaixo das áreas
  deixa claro que o nível de área mede trabalho, e que desempenho é o quadro do Painel.
- **Crachá** (`components/Cracha.tsx`): a identidade da aluna, com a faixa na cor
  dela, a fenda do cordão, a moldura, nome, título, patente, nível e um código de barras
  decorativo. Largura fixa de 300px, e o nome quebra com `[overflow-wrap:anywhere]`.
- **Moeda** (`components/Moeda.tsx`): um círculo em `--ouro` com as cinco barras da marca
  dentro, sempre junto do número. É a única coisa além dos metais das conquistas a usar
  esse tom.
- **Trilha de níveis** (`pages/progresso/TrilhaNiveis.tsx`, em Seu perfil): as oito patentes
  ligadas por um fio, com a moldura de cada uma, Usar ou Tirar. É o único lugar das molduras de
  patente; a loja só vende. No celular corre de lado e abre com a patente atual à vista.
- **Textos** (decisão do usuário em 01/11): nada de apontamento pequeno explicando o que a tela
  já mostra ("vem com a patente", "volta na sua revisão", "pode ser a conexão", subtítulo em
  cartão). Uma frase curta, só quando muda o que a pessoa faz.
- **Molduras** (`lib/cosmeticos.ts`, prop `moldura` do `Avatar`): traços de SVG em volta do
  avatar, desenhados por id. O servidor só diz o id, nunca o desenho, pelo mesmo motivo de
  `db.normalizar_cor`. A caixa do avatar cresce para caber a moldura (`tamanho / 0,74`), e
  quem chama reserva esse espaço. **As da loja** (Flor, Órbita, Dália, Leque, Noite estrelada;
  decisão do usuário em 01/11) trazem um tema: a cena da faixa do crachá e as cores dele e do
  painel do perfil, em `temaDaMoldura`. O tema só reescreve os tokens (`--surface`, `--ink`…)
  naquele bloco, então as telas de estudo nem sabem que ele existe; as cores não mudam com o
  claro ou escuro do app, e `tests/cosmeticos.test.ts` mede o contraste de cada uma. **As de patente
  são uma coroa de louros** (decisão do usuário em 01/11, depois de recusar anéis de metal e
  temas médicos): a coroa cresce com o posto e o metal diz a altura, de grafite a bronze, prata
  e ouro; a Preceptoria ganha uma folha a mais por nó, e a Chefia, a estrela no topo. Os tons de
  metal são fixos e não mudam com o tema. Da prata para cima, um reflexo sobe pelos dois ramos
  a cada 5 s (`brilho-folha`), e com movimento reduzido ele não acende.
- **Loja** (`/progresso/loja`, no menu da conta e em Seu perfil; fora das abas por decisão do
  usuário, 31/10, depois de testá-la ao lado de Baralhos: as abas são só o que é estudo. O
  lembrete que puxa para ela fica no fim da sessão, quando ela acabou de estudar):
  o saldo é o título, com "Editar seu perfil" ao lado. Depois, "Para a ofensiva" em linhas (proteção e XP em dobro, que se
  gastam e não têm prévia) e as seções em ladrilhos, cada um com um palco em `--ground` e o
  rodapé que muda: travado (cadeado + exigência, preço apagado), à venda (preço + "Comprar"),
  sem saldo ("Faltam 40"), dela ("Sua" + "Usar") e em uso ("Em uso" + "Tirar"). **Comprar abre um
  popup de confirmação** (decisão do usuário em 01/11, no lugar dos dois toques), com a prévia,
  o preço e o saldo depois; o foco cai em "Cancelar", e uma falha mantém o popup aberto. O liberado
  vem primeiro e a ordem não depende de ser dela: o item recém-comprado não sai de baixo do
  dedo. Item travado fica à vista, porque é ele que cria a vontade. No celular cada seção
  corre de lado com encaixe, em ladrilhos de 212px: em duas colunas a loja dava 4 mil pixels
  de rolagem.
- **Patentes**: por posto e não por pessoa, para não terem gênero: Ciclo básico,
  Ciclo clínico, Internato, R1, R2, R3, Preceptoria, Chefia.
- **Voz**: sem "Parabéns!". "Nível 20. R1." diz tudo.
- **Medalha de conquista** (`components/Conquista.tsx`): um círculo cheio no metal do grau,
  com o ícone do grau por cima (Award, Medal, Trophy), então a cor nunca carrega o significado
  sozinha. A que ainda não veio é o mesmo ícone em linha, sem preenchimento. Nenhum t1–t5, nem
  na série Triagem. Até 31/10 era um carimbo torto em caixa alta, trocado por decisão do
  usuário: tirava o ar profissional. A palavra na tela é sempre "conquista".
- **Conquistas** (`/progresso/conquistas`): o título é a contagem ("15 de 44 conquistas."), e
  cada série é uma ficha, com uma célula por conquista, o que falta e as moedas. Seis colunas
  no computador, três em 768, duas no celular.
- **A conquista nova aparece no bloco do fim da sessão**, com a medalha marcando
  (`animate-marcar`), as moedas e "Ver as conquistas". O protótipo tinha um aviso durante a
  sessão; ficou de fora, porque a decisão é sóbria durante o caso. Seu perfil mostra as 3 de
  maior grau.
- **Tabela no enunciado** (`components/TextoEnunciado.tsx`): título em `--ground`, fios de
  `--line-soft`, números tabulares. Rola dentro da própria caixa: em 320 px a terceira coluna
  fica para o lado, e a página não se move.
- **Ainda por vir** (no protótipo): estampas e efeitos (fase 4), perfil público (fase 5).

### Página pública (`/`)
Desde 26/09 (`pages/Inicio.tsx`). É a única tela de persuasão: quem chega por um
link sem ter conta. Decisões do usuário em 26/09: abrir com "As provas oficiais
do Revalida e do ENAMED, comentadas." e quatro blocos. **Revistas em 07/12**,
quando a plataforma quase não recebia alunos: a página diz que é **grátis** e
mostra **quantas provas e questões comentadas** tem, e o primeiro botão leva a
responder um caso **sem cadastro** (`/experimentar`, abaixo).
1. Promessa, "Responder um caso agora" (tinta) e "Criar conta grátis", a faixa
   de números (provas oficiais, questões comentadas, "Grátis"; os dois números
   vêm de `/publico/resumo`, nunca escritos no código, e a faixa tem altura
   reservada para não empurrar nada quando chegam), as bancas em caixa alta
   condensada como selo e, ao lado, o **painel de exemplo**: "Clínica Médica é a sua maior lacuna." e as
   cinco áreas, uma em cada nível, para a escala inteira aparecer de uma vez.
2. Como funciona, em três linhas que alternam texto e demonstração: o caso
   comentado (uma **questão real** do banco, Revalida 2022/1 Q46, com o começo da
   discussão que está no banco), a revisão ("Como foi lembrar?") e o simulado
   (cronômetro e a grade de 97 questões).
3. "Provas oficiais, revisadas questão por questão.", com as quatro bancas em
   blocos de nome grande (Revalida e ENAMED do INEP, USP da FUVEST, UNICAMP da
   COMVEST).
4. Convite final ("Descubra onde você perde pontos.") numa faixa `--surface`.
- Demonstração sempre com etiqueta: "Exemplo" no que é ilustrativo, "Questão real"
  no que veio do banco. É figura (`aria-hidden`), com a legenda para leitor de
  tela no `figcaption`.
- Contagem do banco: até 07/12 não havia nenhuma (perto dos concorrentes, número
  pequeno diminuía a plataforma); o usuário decidiu mostrá-la quando o problema
  passou a ser ninguém chegar. Só a faixa do topo mostra números do banco; os
  números dentro das demonstrações são da aluna de exemplo.
- Sem rótulo acima de título (é uma página de persuasão, não uma tela de
  operação), sem cartões iguais de ícone + título + texto.
- Movimento só no painel de exemplo, que repete a coreografia do Painel: as
  linhas entram em cascata e as barras enchem. O resto é parado.
- Quem já tem sessão vai ao Painel; a página espera o `/me` no máximo 800 ms
  antes de aparecer, para não piscar na frente de quem estuda.

### Responder sem cadastro (`/experimentar`)
Desde 07/12 (`pages/Experimentar.tsx`, `api/routers/publico.py`). O mesmo cartão
de caso do Praticar (`AlternativaLinha`, `TextoEnunciado`, `TextoDiscussao`),
sem o que depende de conta: marcar, chute, XP, cartões, relatar erro e o
percentual dos outros alunos. Acima do caso, "Caso N de 10 grátis hoje"; depois
da discussão, uma linha de convite com o que a conta dá a mais. No fim da cota,
o placar do dia ("7 de 10") e "Criar conta grátis". Só casos de prova oficial e
sem figura (a rota da imagem pede sessão). Quem tem sessão vai ao Praticar.

### Login
- Marca grande com o símbolo, a mesma frase da página pública ("As provas
  oficiais do Revalida e do ENAMED, comentadas."; até 07/12 era "Sua plataforma
  de estudos para residência médica", e as duas telas falavam de públicos
  diferentes), cartão com abas Entrar / Criar conta. Fundo `--ground`. Abaixo do
  cartão, "Responder um caso sem cadastro" e "Conheça o Conduta".
- `/login?criar` abre na aba Criar conta (é para onde vão os botões da página
  pública), e "Conheça o Conduta", abaixo do cartão, leva a ela.
- O tema é aplicado no `main.tsx`, antes do primeiro quadro, e não no `AppShell`:
  o login e a redefinição de senha ficam fora dele e apareciam sempre claros para
  quem usa o escuro.

## 7. Voz

Português do Brasil, direto, sem "Parabéns!". A metáfora da triagem aparece nos
nomes de nível e na organização, não em piadas: nada de "paciente", "óbito" ou
"alta" aplicados ao aluno. Botões no infinitivo ou com o objeto explícito
("Revisar agora", "Próximo caso").
