import { Flag, Flame, LogOut, Moon, Sparkles, Sun, Terminal } from "lucide-react";
import { formatarNumeroBR, textoProva } from "../../lib/format";
import { nomeExibido } from "../../lib/perfil";
import { AnelNivel } from "../AnelNivel";
import { BarraNivel } from "../BarraNivel";
import { Moeda } from "../Moeda";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { PRESSAO } from "../../lib/estilos";
import { useFoco } from "../../lib/focoContexto";
import { usePresenca, useRolou } from "../../lib/movimento";
import { criarMola, type Mola } from "../../lib/mola";
import { useMolas } from "../../lib/useMolas";
import { useEncolherAoRolar } from "../../lib/useEncolherAoRolar";
import { ACERVO, indiceDaAba, NAV } from "../../lib/nav";
import type { Tema } from "../../lib/theme";
import type { Me } from "../../lib/types";
import { BuscaGlobal } from "./BuscaGlobal";
import { Marca } from "./Marca";
import { TrocaIcone } from "../TrocaIcone";

interface TopbarProps {
  tema: Tema;
  onAlternarTema: () => void;
  me?: Me;
  revisoesHoje?: number;
  onSair: () => void;
  onNovidades: () => void;
  temNovidade: boolean;
  // Só a convidada da brincadeira recebe esta opção; para todo mundo vem
  // `undefined` e o item não existe.
  onRever?: () => void;
}

// O sublinhado é 1px de largura esticado por `scaleX`: só transform anima,
// sem refazer o layout a cada quadro, como acontecia com `width`.
function desenharSublinhado(el: HTMLElement, [x, largura]: readonly number[]) {
  el.style.transform = `translateX(${x}px) scaleX(${largura})`;
}

// O destaque do rodapé anda pelas bordas, em colunas × 100: a borda da frente
// sai mais depressa e a de trás alcança depois, então ele estica no caminho e
// chega do tamanho de uma coluna (vídeo de transições que o Hendrick mandou em
// 16/12: "tab pill glide"). `left` e `width` em vez de `scaleX`, para as pontas
// redondas não virarem elipse; é um elemento só, solto, e o custo é pequeno.
// Com menos movimento pedido, as molas já fixam no alvo.
const RESPOSTA_FRENTE = 0.24;
const RESPOSTA_TRAS = 0.42;
function useDestaqueQueEstica(aba: number) {
  const elemento = useRef<HTMLSpanElement | null>(null);
  const molas = useRef<{ esq: Mola; dir: Mola } | null>(null);
  const anterior = useRef(aba);

  const pintar = useRef(() => {
    const el = elemento.current;
    const m = molas.current;
    if (!el || !m) return;
    const colunas = 5;
    el.style.left = `${m.esq.valor / colunas}%`;
    el.style.width = `${(m.dir.valor - m.esq.valor) / colunas}%`;
  });

  useLayoutEffect(() => {
    if (!molas.current) {
      molas.current = {
        esq: criarMola(aba * 100, () => pintar.current()),
        dir: criarMola(aba * 100 + 100, () => pintar.current()),
      };
      pintar.current();
      anterior.current = aba;
      return;
    }
    const { esq, dir } = molas.current;
    const paraDireita = aba > anterior.current;
    anterior.current = aba;
    esq.para(aba * 100, { response: paraDireita ? RESPOSTA_TRAS : RESPOSTA_FRENTE });
    dir.para(aba * 100 + 100, { response: paraDireita ? RESPOSTA_FRENTE : RESPOSTA_TRAS });
  }, [aba]);

  useEffect(
    () => () => {
      molas.current?.esq.parar();
      molas.current?.dir.parar();
    },
    [],
  );

  return (el: HTMLSpanElement | null) => {
    elemento.current = el;
    if (el) pintar.current();
  };
}

// A pílula do rodapé e o botão pequeno que fica no lugar dela quando a página
// desce (lib/encolherAoRolar.ts), numa mola só: 0 é a pílula inteira, 1 o
// botão. A pílula encolhe um pouco e some depressa; o botão cresce do centro.
// Só transform e opacity, para não refazer o layout a cada quadro. Com menos
// movimento pedido, a mola já fixa no alvo e a troca é seca.
function desenharRodape(el: HTMLElement, [p]: readonly number[]) {
  const pilula = el.querySelector<HTMLElement>("[data-pilula]");
  const botao = el.querySelector<HTMLElement>("[data-botao-curto]");
  if (pilula) {
    pilula.style.opacity = String(Math.max(0, 1 - p * 1.6));
    pilula.style.transform = `translateY(${p * 6}px) scale(${1 - p * 0.15})`;
  }
  if (botao) {
    botao.style.opacity = String(Math.min(1, Math.max(0, (p - 0.25) / 0.75)));
    botao.style.transform = `scale(${0.55 + p * 0.45})`;
  }
}

// Sublinhado único que desliza até a aba ativa, em vez de um por aba que só
// liga e desliga. Mede a aba marcada com aria-current (o NavLink põe) depois
// de cada troca de rota e sempre que a barra muda de largura (fonte
// carregando, contagem de revisões aparecendo). Vai na mesma mola do seletor
// da página inicial (useMolas), que fixa a primeira medida sem animar: o
// sublinhado não entra deslizando do canto.
function useIndicadorAba(ativo: boolean) {
  const location = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const [posicao, setPosicao] = useState<{ x: number; largura: number } | null>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!ativo || !nav) return;
    function medir() {
      const aba = nav!.querySelector<HTMLElement>('[aria-current="page"]');
      setPosicao(aba ? { x: aba.offsetLeft, largura: aba.offsetWidth } : null);
    }
    medir();
    const observador = new ResizeObserver(medir);
    observador.observe(nav);
    return () => observador.disconnect();
  }, [ativo, location.pathname]);

  const sublinhadoRef = useMolas(posicao ? [posicao.x, posicao.largura] : null, desenharSublinhado);

  return { navRef, posicao, sublinhadoRef };
}

// DESIGN_TRIAGEM.md §5: barra superior com abas no lugar do rail lateral. Em
// modo foco (sessão em andamento) as abas dão lugar à barra da sessão.
export function Topbar({ tema, onAlternarTema, me, revisoesHoje, onSair, onRever, onNovidades, temNovidade }: TopbarProps) {
  const { ativo: emFoco, setSlot } = useFoco();
  const [contaAberta, setContaAberta] = useState(false);
  const menuConta = usePresenca(contaAberta);
  const rolou = useRolou();
  const { navRef, posicao: posicaoAba, sublinhadoRef } = useIndicadorAba(!emFoco);
  const prova = textoProva(me?.prova_alvo ?? null);
  const abaAtual = indiceDaAba(useLocation().pathname);
  // Fora das abas (perfil) o traço do rodapé some, mas guarda a posição: ao
  // voltar ele sai de onde estava, e não do canto da tela.
  const [ultimaAba, setUltimaAba] = useState(Math.max(abaAtual, 0));
  if (abaAtual >= 0 && abaAtual !== ultimaAba) setUltimaAba(abaAtual);
  const destaqueRodapeRef = useDestaqueQueEstica(ultimaAba);
  const { encolhida, abrir } = useEncolherAoRolar(!emFoco, useLocation().pathname);
  const rodapeRef = useMolas([encolhida ? 1 : 0], desenharRodape);
  const AbaDoBotao = NAV[ultimaAba].icon;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setContaAberta(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // Mesma etiqueta para as duas abas que têm fila vencida: é a mesma
  // pergunta ("o que me espera hoje?"), e dois tratamentos diferentes para a
  // mesma coisa fariam a aluna achar que significam coisas diferentes. No
  // rodapé ela vai no canto do ícone, com um anel da cor da barra para
  // recortar o traço do ícone.
  function contagemDaAba(path: string, noIcone = false) {
    const total = path === "/revisao" ? revisoesHoje : path === "/baralhos" ? me?.cartoes_hoje : 0;
    if (!total) return null;
    const base = "animate-surgir rounded-etq bg-t1 font-bold tabular-nums text-t1-on";
    return (
      <span
        className={
          noIcone
            ? `${base} absolute -top-1.5 left-3 px-1 text-[11px] leading-4 ring-2 ring-surface`
            : `${base} px-1.5 py-px text-[12px]`
        }
      >
        {total}
      </span>
    );
  }

  return (
    <header className="vidro-topo top-0 z-30" data-rolou={rolou || undefined}>
      <div className="flex h-16 items-center gap-4 px-4 md:px-6 xl:gap-6 xl:px-10">
        {/* Saída universal: vale também no modo foco, em que as abas somem.
            Nada se perde ao sair — respostas e avaliações são gravadas na hora
            e o simulado em andamento pode ser retomado. */}
        <Link
          to="/painel"
          aria-label="Conduta, ir para o Painel"
          title="Ir para o Painel"
          className="group/marca shrink-0 rounded-btn transition-opacity duration-hover hover:opacity-80"
        >
          <Marca />
        </Link>

        {/* `gap-3` no celular: com 24px entre os itens, a barra da Revisão
            estourava 390px e comia o "Sair", que o DESIGN_TRIAGEM.md §5 exige
            visível em toda sessão. */}
        {emFoco ? (
          <div ref={setSlot} className="flex min-w-0 flex-1 animate-desvanecer items-center gap-3 sm:gap-6" />
        ) : (
          <>
            <nav ref={navRef} className="relative hidden h-16 animate-desvanecer gap-5 lg:flex xl:gap-7">
              {NAV.map((item) => (
                <NavLink
                  key={item.path}
                  to={item.path}
                  className={({ isActive }) =>
                    `flex h-16 items-center gap-2 whitespace-nowrap text-[14.5px] transition-colors duration-hover ${
                      isActive ? "font-semibold text-ink" : "font-medium text-muted hover:text-ink"
                    }`
                  }
                >
                  {item.curto ?? item.label}
                  {contagemDaAba(item.path)}
                </NavLink>
              ))}
              <span
                ref={sublinhadoRef}
                aria-hidden="true"
                className={`pointer-events-none absolute bottom-0 left-0 h-0.5 w-px origin-left bg-ink ${
                  posicaoAba ? "" : "opacity-0"
                }`}
              />
            </nav>

            <div className="ml-auto flex animate-desvanecer items-center gap-2.5">
              <BuscaGlobal />

              {me && (
                <span
                  className={`rotulo flex h-9 items-center gap-1.5 whitespace-nowrap rounded-btn px-3 transition-colors duration-toggle ${
                    me.respondeu_hoje
                      ? "bg-t4-soft text-ink"
                      : me.ofensiva_dias === 0
                        ? // Sem ofensiva não há o que perder: o laranja de "atenção"
                          // (DESIGN_TRIAGEM.md §2) só vale quando há dias em jogo.
                          "border border-line text-muted"
                        : "bg-t2-soft text-ink"
                  }`}
                  title={
                    me.ofensiva_dias === 0 && !me.respondeu_hoje
                      ? "Estude hoje para começar uma ofensiva"
                      : `Ofensiva de ${me.ofensiva_dias} dia${me.ofensiva_dias !== 1 ? "s" : ""}${
                          me.respondeu_hoje ? ", mantida hoje" : ": estude hoje para manter"
                        }`
                  }
                >
                  <Flame size={14} strokeWidth={2} />
                  {/* A chave faz o número pular quando a ofensiva sobe. */}
                  <span key={me.ofensiva_dias} className="inline-block animate-marcar">
                    {me.ofensiva_dias}
                  </span>
                  {/* Abaixo de 1280px só o número: a barra não comporta tudo. */}
                  <span className="hidden xl:inline">dia{me.ofensiva_dias !== 1 ? "s" : ""}</span>
                </span>
              )}

              <button
                type="button"
                onClick={onAlternarTema}
                className={`toque-44 relative flex h-9 w-9 items-center justify-center rounded-btn text-muted transition duration-hover hover:bg-ground hover:text-ink ${PRESSAO}`}
                aria-label={tema === "light" ? "Usar tema escuro" : "Usar tema claro"}
              >
                <TrocaIcone
                  ligado={tema === "light"}
                  ativo={<Moon size={18} strokeWidth={2} />}
                  inativo={<Sun size={18} strokeWidth={2} />}
                />
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setContaAberta((v) => !v)}
                  className={`toque-44 relative flex rounded-pill transition duration-hover hover:opacity-90 ${PRESSAO}`}
                  aria-label={me?.progresso ? `Abrir menu da conta. Nível ${me.progresso.nivel}` : "Abrir menu da conta"}
                  aria-expanded={contaAberta}
                >
                  <AnelNivel me={me} />
                </button>
                {contaAberta && <div className="fixed inset-0 z-40" onClick={() => setContaAberta(false)} />}
                {menuConta.montado && (
                  <div
                    className={`elevada absolute right-0 top-11 z-50 w-64 origin-top-right rounded-card border border-line bg-surface shadow-flutua dark:shadow-none p-2 ${
                      menuConta.saindo ? "pointer-events-none animate-sumir" : "animate-surgir"
                    }`}
                  >
                    {/* O topo do menu é um cartão só, como o da conta nos
                        Ajustes do iPhone: nome, patente e nível levam ao mesmo
                        lugar, e antes eram dois itens (o cartão e "Seu
                        perfil") para a mesma página. Conquistas e Loja moram
                        nessa página e saíram daqui. */}
                    <NavLink
                      to="/progresso"
                      onClick={() => setContaAberta(false)}
                      aria-label={`Seu crachá: ${nomeExibido(me)}${me?.progresso ? `, nível ${me.progresso.nivel}` : ""}`}
                      className="flex flex-col gap-1.5 rounded-btn px-2.5 py-2 transition duration-hover hover:bg-ground"
                    >
                      <span className="break-all text-corpo font-semibold text-ink">{nomeExibido(me)}</span>
                      {/* O e-mail vira apoio quando já existe um nome; sem
                          nome ele já é a linha de cima e não se repete. */}
                      {(me?.equipados?.titulo || me?.nome || prova) && (
                        <span className="-mt-1 flex flex-col">
                          {me?.equipados?.titulo && <span className="text-apoio text-ink-2">{me.equipados.titulo}</span>}
                          {me?.nome && <span className="break-all text-apoio text-muted">{me.email}</span>}
                          {prova && <span className="text-apoio text-muted">{prova}</span>}
                        </span>
                      )}
                      {me?.progresso && (
                        <>
                          <span className="mt-1 flex items-center justify-between gap-2 text-apoio tabular-nums text-muted">
                            <span className="font-semibold text-ink">
                              Nível {me.progresso.nivel} · {me.progresso.patente}
                            </span>
                            <span className="flex items-center gap-1">
                              <Moeda tamanho={15} />
                              {formatarNumeroBR(me.moedas)}
                            </span>
                          </span>
                          <BarraNivel pct={me.progresso.pct} fina />
                          <span className="text-apoio tabular-nums text-muted">
                            Faltam {formatarNumeroBR(me.progresso.falta)} XP para o nível {me.progresso.nivel + 1}
                          </span>
                        </>
                      )}
                    </NavLink>

                    <div className="mt-1 border-t border-line-soft py-1">
                      <NavLink
                        to="/perfil#marcadas"
                        onClick={() => setContaAberta(false)}
                        className="flex items-center gap-2.5 rounded-btn px-2.5 py-2 text-corpo text-ink-2 transition duration-hover hover:bg-ground hover:text-ink"
                      >
                        <Flag size={16} strokeWidth={2} />
                        Questões marcadas
                      </NavLink>
                      <button
                        type="button"
                        onClick={() => {
                          setContaAberta(false);
                          onNovidades();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-btn px-2.5 py-2 text-corpo text-ink-2 transition duration-hover hover:bg-ground hover:text-ink"
                      >
                        <Sparkles size={16} strokeWidth={2} />
                        O que mudou
                        {/* Ponto de pendência, não etiqueta colorida: a escala
                            de triagem só codifica nível (DESIGN_TRIAGEM.md §2),
                            então aqui é tinta. */}
                        {temNovidade && <span className="ml-auto h-2 w-2 rounded-pill bg-ink" aria-label="novidade não lida" />}
                      </button>
                      {onRever && (
                        <button
                          type="button"
                          onClick={() => {
                            setContaAberta(false);
                            onRever();
                          }}
                          className="flex w-full items-center gap-2.5 rounded-btn px-2.5 py-2 text-corpo text-ink-2 transition duration-hover hover:bg-ground hover:text-ink"
                        >
                          <Terminal size={16} strokeWidth={2} />
                          Rever as boas-vindas
                        </button>
                      )}
                    </div>

                    {me?.is_admin && (
                      <div className="border-t border-line-soft py-1">
                        <div className="rotulo px-2.5 py-1.5 text-muted">Acervo</div>
                        {ACERVO.map((item) => (
                          <NavLink
                            key={item.path}
                            to={item.path}
                            end
                            onClick={() => setContaAberta(false)}
                            className="flex items-center gap-2.5 rounded-btn px-2.5 py-2 text-corpo text-ink-2 transition duration-hover hover:bg-ground hover:text-ink"
                          >
                            <item.icon size={16} strokeWidth={2} />
                            {item.label}
                          </NavLink>
                        ))}
                      </div>
                    )}

                    <div className="border-t border-line-soft pt-1">
                      <button
                        type="button"
                        onClick={onSair}
                        className="flex w-full items-center gap-2.5 rounded-btn px-2.5 py-2 text-corpo text-ink-2 transition duration-hover hover:bg-ground hover:text-ink"
                      >
                        <LogOut size={16} strokeWidth={2} />
                        Sair da conta
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Abaixo de 1024px as abas moram no rodapé, ao alcance do polegar, com
          as mesmas contagens. Antes ficavam num menu ☰, e a contagem de
          revisões só aparecia com ele aberto: a aluna abria o app no celular
          sem ver o que vencia hoje. Some no modo foco, em que o rodapé é da
          ação da sessão. Fixa dentro do cabeçalho, que não tem transform, e
          por isso fica acima do conteúdo pelo z-30 dele. */}
      {!emFoco && (
        <nav
          ref={rodapeRef}
          className="pointer-events-none fixed inset-x-0 bottom-[calc(0.75rem_+_env(safe-area-inset-bottom))] animate-desvanecer px-3 lg:hidden"
        >
          {/* Pílula solta, como nos apps de celular: não toca as bordas, e o
              conteúdo passa por baixo dela. O destaque do item ativo desliza
              de uma aba à outra. Rolando para baixo ela dá lugar ao botão
              pequeno (abaixo), como a barra do Safari; `inert` tira dela os
              toques e o foco enquanto está escondida. */}
          <div
            data-pilula=""
            inert={encolhida}
            className={`elevada vidro-pilula mx-auto max-w-md origin-bottom rounded-full border border-line p-1.5 shadow-flutua ${
              encolhida ? "" : "pointer-events-auto"
            }`}
          >
          <div className="relative grid grid-cols-5">
            {NAV.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive }) =>
                  `relative z-10 flex h-14 flex-col items-center justify-center gap-1 rounded-full text-[12px] transition-colors duration-hover ${
                    isActive ? "font-semibold text-ink" : "font-medium text-muted"
                  }`
                }
              >
                <span className="relative">
                  <item.icon size={20} strokeWidth={2} />
                  {contagemDaAba(item.path, true)}
                </span>
                {item.curto ?? item.label}
              </NavLink>
            ))}
            {/* O destaque do item ativo. As colunas têm a mesma largura: a
                posição é o índice, sem medir nada. Desliza na mesma mola do
                seletor da página inicial; agora pelas bordas, e estica no caminho
                (useDestaqueQueEstica). */}
            <span
              ref={destaqueRodapeRef}
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 left-0 w-1/5 rounded-full bg-ground ${
                abaAtual < 0 ? "opacity-0" : ""
              }`}
            />
          </div>
          </div>
          {/* Pílula encolhida: só o ícone da aba atual e a contagem de
              revisões de hoje. Um toque traz a pílula inteira de volta (não
              troca de tela). Fica no centro da pílula, na mesma altura. */}
          <button
            type="button"
            data-botao-curto=""
            inert={!encolhida}
            aria-label={`Mostrar as abas. Aba atual: ${NAV[ultimaAba].label}`}
            onClick={(e) => {
              abrir();
              // Pelo teclado (Enter, espaço), o foco segue para a aba atual,
              // porque este botão sai de cena.
              if (e.detail === 0) {
                requestAnimationFrame(() =>
                  document.querySelector<HTMLElement>('[data-pilula] [aria-current="page"]')?.focus(),
                );
              }
            }}
            className={`elevada vidro-pilula absolute bottom-[7px] left-1/2 -ml-7 flex h-14 w-14 items-center justify-center rounded-full border border-line text-ink opacity-0 shadow-flutua ${
              encolhida ? "pointer-events-auto" : ""
            }`}
          >
            {/* A resposta ao toque vai aqui dentro: o botão em si é desenhado
                pela mola, que escreve o transform dele. */}
            <span className={`relative transition-transform duration-hover ${PRESSAO}`}>
              <AbaDoBotao size={22} strokeWidth={2} />
              {contagemDaAba("/revisao", true)}
            </span>
          </button>
        </nav>
      )}
    </header>
  );
}
