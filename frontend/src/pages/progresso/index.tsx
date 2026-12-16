import { Link } from "react-router-dom";
import { Avatar } from "../../components/Avatar";
import { BarraNivel } from "../../components/BarraNivel";
import { LinhaConquista } from "../../components/Conquista";
import { Cracha } from "../../components/Cracha";
import { EstadoFalha } from "../../components/EstadoFalha";
import { Moeda } from "../../components/Moeda";
import { useMe } from "../../lib/auth";
import { temaDaMoldura } from "../../lib/cosmeticos";
import { BOTAO_SECUNDARIO, CARTAO_CASO } from "../../lib/estilos";
import { formatarNumeroBR } from "../../lib/format";
import { useProgresso } from "../../lib/progresso";
import { CalendarioEstudo } from "./CalendarioEstudo";
import { TrilhaNiveis } from "./TrilhaNiveis";
import { useRevelaAoCarregar } from "../../lib/movimento";


export default function PaginaProgresso() {
  const { data: me } = useMe();
  const { data, isLoading, isPaused, refetch } = useProgresso();
  const revela = useRevelaAoCarregar(isLoading);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-7">
        <div className="h-[46px] w-56 esqueleto rounded-card" />
        <div className="h-[460px] esqueleto rounded-caso" />
        <div className="h-[320px] esqueleto rounded-caso" />
      </div>
    );
  }

  // A ordem de sempre: com dado em cache a tela segue, e falha não é "nível 1".
  if (!data) {
    return (
      <EstadoFalha
        mensagem="Não deu para carregar o seu progresso."
        pausado={isPaused}
        onTentarDeNovo={() => refetch()}
      />
    );
  }

  const { nivel, patentes, areas, dias, maior_sequencia: maiorSequencia, vitrine } = data;
  const ofensiva = me?.ofensiva_dias ?? 0;
  const tema = temaDaMoldura(me?.equipados?.moldura);

  return (
    <div className={`flex flex-col gap-7 ${revela}`}>
      <div className="flex flex-wrap items-center justify-between gap-3.5">
        <h1 className="text-titulo">Seu crachá</h1>
        <div className="flex flex-wrap gap-2">
          <Link to="/progresso/loja" className={BOTAO_SECUNDARIO}>
            Ver a loja
          </Link>
          <Link to="/perfil" className={BOTAO_SECUNDARIO}>
            Sua conta
          </Link>
        </div>
      </div>

      {/* Com o tema da moldura, este bloco vira um painel nas cores dela. Só ele: o resto da
          página, como as telas de estudo, segue o tema do app. */}
      <section
        className={`flex flex-wrap items-start gap-7 ${tema ? `${CARTAO_CASO} p-4 text-ink sm:p-6` : ""}`}
        style={tema?.variaveis as React.CSSProperties | undefined}
      >
        <div className="mx-auto w-full max-w-[300px] shrink-0 sm:mx-0">
          <Cracha me={me} nivel={nivel.nivel} patente={nivel.patente} />
        </div>

        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-6">
          <div className="flex flex-col gap-3">
            <h2 className="text-[34px] font-extrabold leading-[1.08] tracking-[-0.015em]">
              Faltam {formatarNumeroBR(nivel.falta)} XP para o nível {nivel.nivel + 1}.
            </h2>
            <BarraNivel pct={nivel.pct} rotulo={`${Math.round(nivel.pct)}% do caminho até o nível ${nivel.nivel + 1}`} />
            <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-apoio tabular-nums text-muted">
              <span>
                <strong className="font-semibold text-ink">{formatarNumeroBR(nivel.xp)} XP</strong> no total
              </span>
              <span className="flex items-center gap-1.5">
                <Moeda tamanho={15} />
                <strong className="font-semibold text-ink">{formatarNumeroBR(me?.moedas ?? 0)}</strong> moedas
              </span>
              {ofensiva > 0 && (
                <span>
                  <strong className="font-semibold text-ink">
                    {ofensiva} dia{ofensiva !== 1 ? "s" : ""}
                  </strong>{" "}
                  de ofensiva
                  {me?.protecoes_ofensiva
                    ? `, com ${me.protecoes_ofensiva} ${me.protecoes_ofensiva === 1 ? "proteção guardada" : "proteções guardadas"}`
                    : ""}
                </span>
              )}
            </p>
          </div>

          {nivel.libera && (
            <div className={`flex flex-col gap-3 ${CARTAO_CASO} px-5 py-4`}>
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-bloco">O nível {nivel.libera.nivel} libera</h3>
                <Link
                  to="/progresso/loja"
                  className="text-apoio font-semibold text-ink underline decoration-line underline-offset-[3px] hover:decoration-ink"
                >
                  Ver a loja
                </Link>
              </div>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
                {nivel.libera.itens.map((item) => (
                  <div key={item.id} className="flex min-w-0 items-center gap-2.5">
                    {item.tipo === "moldura" ? (
                      <Avatar me={me} tamanho={36} moldura={item.id} />
                    ) : (
                      <span className="flex h-[49px] w-[49px] shrink-0 items-center justify-center rounded-card border border-line text-[11px] font-bold leading-tight text-muted">
                        Título
                      </span>
                    )}
                    <div className="flex min-w-0 flex-col">
                      <span className="text-corpo font-semibold [overflow-wrap:anywhere]">
                        {item.tipo === "moldura" ? "Moldura" : "Título"} {item.nome}
                      </span>
                      {!item.de_patente && (
                        <span className="text-apoio tabular-nums text-muted">{formatarNumeroBR(item.preco)} moedas</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <h3 className="text-bloco">Conquistas</h3>
              <Link
                to="/progresso/conquistas"
                className="text-apoio font-semibold tabular-nums text-ink underline decoration-line underline-offset-[3px] hover:decoration-ink"
              >
                Ver todas, {vitrine.obtidos} de {vitrine.total}
              </Link>
            </div>
            {vitrine.itens.length > 0 ? (
              <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
                {vitrine.itens.map((c) => (
                  <LinhaConquista key={c.id} nome={c.nome} grau={c.grau} obtidaEm={c.obtida_em} />
                ))}
              </div>
            ) : (
              <p className="text-apoio text-muted">Nenhuma ainda.</p>
            )}
          </div>

        </div>
      </section>

      <TrilhaNiveis me={me} nivel={nivel.nivel} patentes={patentes} />

      <section className="flex flex-col gap-3">
        <h2 className="text-bloco">Experiência por área</h2>
        <div className={`${CARTAO_CASO}`}>
          {areas.map((a) => (
            <div
              key={a.id}
              className="grid grid-cols-[minmax(0,1fr)_44px] items-center gap-x-4 gap-y-1.5 border-b border-line-soft px-4 py-3.5 last:border-0 md:grid-cols-[minmax(0,1.2fr)_44px_minmax(120px,2fr)_minmax(0,1.2fr)] md:px-5"
            >
              <span className="min-w-0 text-corpo font-semibold">{a.nome}</span>
              <span className="num-md text-right" aria-label={`Nível ${a.nivel}`}>
                {a.nivel}
              </span>
              <span className="max-md:col-span-2">
                <BarraNivel pct={a.pct} fina />
              </span>
              <span className="text-apoio tabular-nums text-muted max-md:col-span-2">
                {a.falta > 0
                  ? `Faltam ${formatarNumeroBR(a.falta)} XP para o nível ${a.nivel + 1}`
                  : "Nível máximo"}
              </span>
            </div>
          ))}
        </div>
        <p className="text-apoio text-muted">
          Mede o quanto você estudou. O seu desempenho está no{" "}
          <Link to="/painel" className="font-semibold text-ink underline decoration-line underline-offset-[3px] hover:decoration-ink">
            quadro de triagem do Painel
          </Link>
          .
        </p>
      </section>

      <CalendarioEstudo hoje={data.hoje} dias={dias} maiorSequencia={maiorSequencia} ofensiva={ofensiva} />
    </div>
  );
}
