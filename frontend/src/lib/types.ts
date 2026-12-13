import type { Brincadeira } from "./brincadeira";

// Caderno oficial em que a questão caiu (db.provas_das_questoes). A mesma questão
// pode estar em mais de um: o Revalida 2025/2 e o ENAMED 2025 dividem 43 delas.
export interface ProvaDaQuestao {
  banca: string;
  edicao: string;
  numero_prova: number | null;
  gabarito_preliminar?: boolean; // db.EDICOES_GABARITO_PRELIMINAR: publicada antes do gabarito definitivo do INEP
}

export interface Questao {
  id: number;
  area_id: number;
  especialidade_id: number | null;
  subtopico_id: number | null;
  area: string;
  especialidade: string | null;
  subtopico: string | null;
  enunciado: string;
  alternativas: Record<string, string>;
  resposta_correta: string;
  explicacao: string | null;
  banca: string | null;
  ano: number | null;
  marcada: boolean;
  tem_imagem: boolean;
  provas?: ProvaDaQuestao[]; // vazio na questão que não veio de caderno oficial
  // O XP que a resposta rende (progressao.prever_casos), para a discussão mostrar
  // na hora: a resposta só é gravada ao ir para o próximo caso.
  recompensa?: { certo: number; errado: number } | null;
}

export interface FiltrosPratica {
  area_id?: number;
  especialidade_id?: number;
  subtopico_id?: number;
  tipo_pergunta?: string;
  banca?: string;
  ano?: number;
  apenas_erros: boolean;
  excluir_respondidas: boolean;
  // Só as marcadas: entra pela página de perfil, não pelo Configurador.
  apenas_marcadas?: boolean;
  quantidade: number;
}

// O resumo que a lista de marcadas mostra. Não tem alternativas, gabarito nem
// explicação de propósito — esse conteúdo sai por um caminho só, a sessão de
// Praticar, que tem teto diário.
export interface QuestaoMarcada {
  id: number;
  enunciado: string;
  area: string;
  especialidade: string | null;
  tema: string | null;
  banca: string | null;
  ano: number | null;
  tipo_pergunta: string | null;
  tem_imagem: boolean;
  marcada_em: string;
}

export interface RespostaPayload {
  questao_id: number;
  alternativa: string;
  confianca?: "seguro" | "chute";
  tempo_ms?: number;
}

export interface Area {
  id: number;
  nome: string;
}

// Segundo nível da taxonomia (grande área > especialidade). Os totais servem
// para os filtros esconderem especialidades sem conteúdo.
export interface Especialidade {
  id: number;
  area_id: number;
  nome: string;
  total_questoes: number;
}

// Terceiro nível: o tema da especialidade (db.TEMAS). Na API e no banco se
// chama subtópico (tabela `subtopicos`, campo `subtopico_id` da questão).
export interface Subtopico {
  id: number;
  area_id: number;
  especialidade_id: number | null;
  nome: string;
  total_questoes: number;
}

export interface RespondidaResumo {
  id: number;
  correta: boolean;
  area: string;
  especialidade: string | null;
  tempoMs: number;
  // Opcionais: uma sessão salva antes de guardá-las ainda pode ser retomada.
  alternativa?: string;
  chute?: boolean;
}

export interface ResumoSessao {
  respondidas: RespondidaResumo[];
  duracaoTotalMs: number;
  // O lote da própria sessão, que já trouxe gabarito e discussão: rever não pede nada novo
  // ao servidor nem gasta a cota.
  questoes: Questao[];
}

export interface AreaDesempenho {
  area_id: number;
  area: string;
  total: number;
  acertos: number;
  pct_acerto: number;
}

export interface DiaEvolucao {
  dia: string;
  total: number;
  acertos: number;
  pct_acerto: number;
}

export interface PainelData {
  // `acertos` são pontos: o acerto no chute vale meio. `acertos_no_chute` diz quantos.
  totais: { respostas: number; acertos: number; acertos_no_chute: number; pct_acerto_geral: number };
  por_area: AreaDesempenho[];
  evolucao_14_dias: DiaEvolucao[];
  respondidas_hoje: number;
  revisoes_hoje: number;
  revisao: RevisaoHoje & { hoje: number; proximos_dias: PrevisaoDia[] };
  memoria: EvolucaoMemoria;
  prioridades: PrioridadeEstudo[];
  nota_projetada: NotaProjetada | null; // null sem nenhuma resposta
  simulados_oficiais: SimuladoOficialFeito[];
  corte_revalida: CorteRevalida;
  semana: ProgressoSemana;
  por_tipo: DesempenhoTipo[];
  bonus_do_dia: { feitos: number; total: number };
  // Falso na conta grátis com a cobrança ligada: prioridades, nota projetada
  // e por tipo vêm vazios, e o Painel mostra o convite no lugar.
  conduta_mais: boolean;
}

// Nota esperada numa prova do INEP (db.projetar_nota), em %: o domínio estimado
// de cada tema pesado pelo tema nos cadernos. A faixa soma a incerteza das
// respostas à variação de uma prova de 100 questões.
export interface NotaProjetada {
  nota: number;
  minimo: number;
  maximo: number;
  respondidas: number; // primeiras respostas que sustentam a projeção
  cobertura: number; // % das questões dos cadernos em temas que ela já respondeu
}

// Prova oficial terminada (db.simulados_oficiais_feitos), da mais recente para a mais antiga:
// de uma vez ou em blocos, estes somados e só com todos feitos.
export interface SimuladoOficialFeito {
  id: number;
  banca: string;
  edicao: string;
  finalizado_em: string;
  num_questoes: number;
  acertos: number;
  pct_acerto: number;
  ja_vistas: number; // já respondidas antes de começar: nelas a nota mede memória
  em_blocos: boolean;
  corte: ComparacaoCorte | null;
}

// A nota de corte da 1ª etapa do Revalida na edição (db.comparar_com_corte). `nota` é a que o
// aluno teria tirado, com o ponto das anuladas, e só existe nas provas só objetivas contadas em
// acertos: até a 2025/1 a discursiva entrava na soma de 150 pontos, e da 2026/2 em diante a nota
// é a TRI do ENAMED (`escala`), que os acertos sozinhos não reproduzem.
export interface ComparacaoCorte {
  edicao: string;
  corte: number;
  maximo: number;
  nota: number | null;
  anuladas: number | null;
  escala: "TRI" | null;
}

// A prova feita em blocos, com a última vez de cada bloco somada (db.prova_em_blocos).
export interface ProvaEmBlocos {
  acertos: number;
  num_questoes: number;
  pct_acerto: number;
  areas: DesempenhoAreaSimulado[];
  corte: ComparacaoCorte | null;
}

// O corte da edição mais recente do Revalida só objetiva (db.corte_de_referencia): a escala da nota projetada.
export interface CorteRevalida {
  edicao: string;
  corte: number;
  maximo: number;
}

// Um tema praticado desde segunda-feira (db.progresso_semana).
export interface TemaDaSemana {
  subtopico_id: number;
  tema: string;
  area_id: number;
  area: string;
  especialidade_id: number;
  especialidade: string;
  novas: number; // questões do tema respondidas pela primeira vez na semana
  acertos: number;
  dominio_antes: number | null; // 0–100 na segunda; null se o aluno começou nesta semana
  dominio_agora: number;
  testes: number; // casos do tema que a Revisão cobrou na semana
  lembrou: number;
}

// O ciclo da semana fechado: prioridade, prática, mudança (db.progresso_semana).
export interface ProgressoSemana {
  inicio: string; // segunda-feira
  novas: number;
  acertos: number;
  temas: TemaDaSemana[]; // os mais praticados primeiro
}

// Acerto na primeira resposta por tipo de pergunta (db.desempenho_por_tipo), na
// ordem de db.TIPOS_PERGUNTA, incluindo os tipos ainda sem resposta.
export interface DesempenhoTipo {
  tipo: string;
  total: number;
  acertos: number;
}

// Tema com mais pontos a ganhar (db.prioridades_estudo): fração dos cadernos do
// INEP que ele ocupa × o que falta de domínio. Já vem na ordem de prioridade.
export interface PrioridadeEstudo {
  subtopico_id: number;
  tema: string;
  especialidade_id: number;
  especialidade: string;
  area_id: number;
  area: string;
  questoes_provas: number; // questões de caderno do INEP deste tema
  provas: number; // em quantas provas do INEP ele caiu
  total_provas: number;
  questoes_banco: number;
  respondidas: number; // primeira resposta a questões do tema
  acertos: number;
  dominio_estimado: number; // 0–100; com poucas respostas, puxado para a especialidade
  peso_prova: number; // % das questões de caderno
}

// Acompanhamento da memória (repeticao_espacada.evolucao_memoria). "Teste" é um
// caso que voltou depois de pelo menos 1 dia sem ser visto; retenção = lembrou/testes.
export interface EvolucaoMemoria {
  estagios: { aprendendo: number; consolidando: number; consolidado: number };
  // Blocos de 7 dias terminando hoje, do mais antigo para o atual.
  semanas: { inicio: string; testes: number; lembrou: number }[];
  // Da menor retenção para a maior, nas mesmas semanas.
  especialidades: { area: string; especialidade: string | null; testes: number; lembrou: number }[];
  ultimos_7_dias: { testes: number; lembrou: number; recuperados: number; consolidados: number; dias_com_revisao: number };
}

// Carga do dia sob a meta diária (repeticao_espacada.plano_revisao / resumo_revisao_hoje).
export interface RevisaoHoje {
  meta: number;
  feitas_hoje: number;
  excedente: number; // venceram, mas passam da meta: esperam, por prioridade
  segundos_por_caso: number; // mediana do próprio aluno, para estimar a duração
}

// Um dia da previsão de carga (repeticao_espacada.previsao_revisoes).
export interface PrevisaoDia {
  dia: string;
  vencem: number;
  dentro_meta: number;
  acima_meta: number;
}

export interface ProximaLeva {
  dia: string;
  total: number;
}

// Prazo que uma nota agenda (repeticao_espacada.prever_prazos): minutos só no erro.
export type PrazoRevisao = { minutos: number } | { dias: number };
export type PrazosRevisao = Record<"1" | "3" | "4" | "5", PrazoRevisao>;

export interface QuestaoRevisao extends Questao {
  prazos: PrazosRevisao;
}

export interface LevaRevisao {
  fila: QuestaoRevisao[];
  proxima_leva: ProximaLeva | null;
  hoje: RevisaoHoje;
}

export interface AvaliacaoRevisao {
  ok: boolean;
  correta: boolean | null;
  qualidade: number;
  proxima_revisao: string | null;
  // Previstos a partir do novo estado: o caso errado reaparece na sessão com eles.
  // null quando o servidor reconheceu um reenvio já gravado.
  prazos: PrazosRevisao | null;
  recuperado: boolean; // tinha errado e lembrou depois de pelo menos 1 dia
  consolidou: boolean; // o intervalo passou a 21 dias ou mais
  ganho: Ganho | null;
}

export interface Simulado {
  id: number;
  area_id: number | null;
  banca: string | null;
  edicao: string | null; // preenchida só no simulado por edição oficial, ex. "2025/1"
  bloco: number | null; // bloco da prova oficial (db.dividir_em_blocos); null na prova inteira
  corte?: ComparacaoCorte | null; // só em GET /simulados/{id}: o resultado da prova inteira do Revalida
  prova_em_blocos?: ProvaEmBlocos | null; // só no resultado de um bloco, com todos os blocos feitos
  gabarito_preliminar?: boolean; // só em GET /simulados/{id}
  num_questoes: number;
  tempo_limite_min: number;
  iniciado_em: string;
  finalizado_em: string | null;
  acertos: number | null;
  total_respondidas: number | null;
  xp_ganho?: number | null; // o que rendeu (progressao.fechar_simulado); null antes de finalizar
  moedas_ganhas?: number | null;
}

export interface SimuladoEmAndamento extends Simulado {
  respondidas: number;
}

export interface EdicaoOficial {
  banca: string;
  edicao: string;
  ano: number;
  total: number;
  tempo_limite_min: number;
  gabarito_preliminar: boolean;
  ultima_pct: number | null; // da última vez que o aluno fez a prova inteira
  blocos: BlocoOficial[];
  pct_blocos: number | null; // a prova feita em blocos, só com todos eles feitos
}

// Fatia contígua do caderno (db.edicoes_oficiais_do_aluno), com a última nota do aluno nela.
export interface BlocoOficial {
  bloco: number;
  total: number;
  tempo_limite_min: number;
  ultima_pct: number | null;
}

export interface HistoricoSimulado extends Simulado {
  area: string | null;
  pct_acerto: number | null;
}

export interface ItemSimulado extends Omit<Questao, "resposta_correta" | "explicacao"> {
  item_id: number;
  ordem: number;
  resposta_dada: string | null;
  correta: number | null; // 0/1/null — coluna INTEGER, não convertida pra bool
  tempo_ms: number | null; // tempo de tela somado das passagens; null se nunca vista ou simulado antigo
  resposta_correta?: string; // só vem preenchido depois de finalizado
  explicacao?: string | null;
  edicao: string | null;
  numero_prova: number | null; // número da questão no caderno oficial
}

export interface DesempenhoAreaSimulado {
  area: string;
  total: number;
  acertos: number;
  pct_acerto: number;
}

// Tema com questão errada ou em branco num simulado terminado (db.temas_errados_simulado).
export interface TemaErradoSimulado {
  subtopico_id: number;
  tema: string;
  especialidade_id: number;
  especialidade: string;
  area_id: number;
  area: string;
  total: number;
  acertos: number;
  questoes_banco: number;
}

export interface ResultadoBuscaQuestao {
  id: number;
  enunciado: string;
  area: string;
  especialidade: string | null;
}

// A curva mora no servidor (progressao.progresso_do_xp): o front só desenha.
export interface ProgressoNivel {
  xp: number;
  nivel: number;
  patente: string;
  falta: number;
  pct: number;
  proxima_patente: { nome: string; nivel: number } | null;
  libera: {
    nivel: number;
    frase: string;
    itens: { id: string; tipo: "moldura" | "titulo"; nome: string; preco: number; de_patente: boolean }[];
  } | null;
}

// O que uma resposta ou um cartão rendeu. `null` no servidor quando não rendeu
// nada (a mesma questão no mesmo dia).
export interface Ganho {
  xp: number;
  moedas: number;
  areas: Record<string, number>;
  antes: ProgressoNivel;
  depois: ProgressoNivel;
  trocou_patente: boolean;
  // Este ganho cumpriu a meta de revisão do dia. Opcional: servidor antigo não manda.
  meta?: boolean;
}

export interface ResumoGanhos {
  xp: number;
  moedas: number;
  areas: { nome: string; xp: number }[];
  antes: ProgressoNivel;
  depois: ProgressoNivel;
  // A sessão cumpriu a meta de revisão de hoje (acende o destaque do resumo).
  meta?: boolean;
}

export interface AreaProgresso {
  id: number;
  nome: string;
  xp: number;
  nivel: number;
  falta: number;
  pct: number;
}

// Um dia do calendário de estudo. As contagens vêm do servidor desde o
// calendário (PR do calendário); um servidor mais antigo manda só o XP.
export interface DiaEstudo {
  dia: string;
  xp: number;
  casos?: number;
  acertos?: number;
  cartoes?: number;
  meta?: boolean;
}

export interface Progresso {
  nivel: ProgressoNivel;
  patentes: { nome: string; nivel: number; moldura: string | null }[];
  areas: AreaProgresso[];
  hoje: string;
  dias: DiaEstudo[];
  maior_sequencia: number;
  vitrine: {
    obtidos: number;
    total: number;
    itens: { id: string; nome: string; grau: GrauConquista; obtida_em: string }[];
  };
}

export type GrauConquista = "bronze" | "prata" | "ouro";

export interface ConquistaNova {
  id: string;
  nome: string;
  grau: GrauConquista;
  moedas: number;
  obtida_em: string;
}

// A página de conquistas (conquistas.pagina). A secreta não obtida vem sem nome real.
export interface PaginaConquistas {
  obtidos: number;
  total: number;
  novas: ConquistaNova[];
  series: {
    nome: string;
    feitos: number;
    qtd: number;
    itens: {
      id: string;
      nome: string;
      grau: GrauConquista;
      moedas: number;
      obtida_em: string | null;
      nota: string | null;
      pct: number | null;
    }[];
  }[];
}

// A loja: quem decide o que está liberado, o que é dela e o que está em uso é o
// servidor (progressao.loja).
export interface ItemLoja {
  id: string;
  tipo: "moldura" | "titulo";
  nome: string;
  preco: number;
  exige: string;
  de_patente: boolean;
  liberado: boolean;
  seu: boolean;
  em_uso: boolean;
}

export interface Loja {
  moedas: number;
  nivel: number;
  protecao: { id: string; preco: number; tem: number; maximo: number };
  xp_dobro: { id: string; preco: number; minutos: number; ate: string | null };
  secoes: { tipo: ItemLoja["tipo"]; nome: string; itens: ItemLoja[] }[];
}

export interface Me {
  id: number;
  email: string;
  is_admin: boolean;
  email_confirmado: boolean;
  novidades_vistas: string | null;
  nome: string | null;
  cor_perfil: string;
  foto_versao: string | null;
  cartoes_hoje: number;
  // Lembrete de revisão por e-mail: opcional, desligado por padrão (Perfil).
  lembrete_revisao: boolean;
  tema: "light" | "dark";
  prova_alvo: string | null;
  ofensiva_dias: number;
  respondeu_hoje: boolean;
  respondidas_hoje: number;
  total_questoes: number;
  meta_revisao_diaria: number;
  // Só a conta da convidada recebe o roteiro (lib/brincadeira.ts).
  brincadeira: Brincadeira | null;
  progresso: ProgressoNivel;
  moedas: number;
  // A moldura (id, o desenho está em lib/cosmeticos.ts) e o título (nome) em uso.
  equipados: { moldura: string | null; titulo: string | null };
  protecoes_ofensiva: number;
  ofensiva_protegida_ontem: boolean;
  xp_dobro_ate: string | null;
  plano: PlanoResumo;
}

// Conduta+ (conduta/plano.py). Com `cobranca` desligada todo mundo é assinante
// e nenhuma tela fala de plano.
export interface PlanoResumo {
  cobranca: boolean;
  assinante: boolean;
  ate: string | null; // fim do acesso pago, cortesia ou teste
  origem: string | null; // "teste", "cortesia", ...
  teste_usado: boolean;
  limites: { casos_por_dia: number; questoes_simulado: number | null; simulados_por_semana: number | null };
  precos: { mensal: number; anual: number }; // em centavos
  dias_teste: number;
}

export interface Assinante {
  id: number;
  email: string;
  nome: string | null;
  plano_ate: string;
  plano_origem: string | null;
}
