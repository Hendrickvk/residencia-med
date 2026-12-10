import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { EsqueletoApp, RequireAuth } from "./components/RequireAuth";
import { ACERVO } from "./lib/nav";
import Inicio from "./pages/Inicio";
import Login from "./pages/Login";
import Confirmar from "./pages/Confirmar";
import Senha from "./pages/Senha";
import NaoEncontrada from "./pages/NaoEncontrada";
import { PermaneceNoStreamlit } from "./pages/PermaneceNoStreamlit";

// O app por trás do login vem sob demanda. Quem chega pela página pública — o
// link compartilhado, quase sempre no celular — baixava o app inteiro (533 KB)
// para ver uma página que usa uma fração dele. As telas públicas ficam no pacote
// de entrada; a casca e cada tela do app, num arquivo próprio.
// O "responder sem conta" também é público, mas traz o cartão do caso do
// Praticar: num arquivo próprio, para não pesar a página de entrada.
const Experimentar = lazy(() => import("./pages/Experimentar"));
const Privacidade = lazy(() => import("./pages/Privacidade"));

// As páginas das provas (`/provas/...`) são HTML estático, gerado no deploy
// (scripts/gerar_paginas_publicas.py), e o Caddy só as acha com a barra no fim.
// Sem a barra o pedido cai aqui: põe a barra e recarrega, para o servidor
// entregar a página. Com a barra e ainda aqui, a página não existe (ou o
// script não rodou): diz isso, sem recarregar de novo. Não manda para a home —
// o Google lia esse Navigate como redirecionamento e tirava a página do índice.
function PaginaDeProva() {
  const { pathname, search } = useLocation();
  if (pathname.endsWith("/")) return <NaoEncontrada />;
  window.location.replace(`${pathname}/${search}`);
  return null;
}

const carregarCasca = () => import("./components/shell/AppShell");
const TELAS = {
  painel: () => import("./pages/painel"),
  praticar: () => import("./pages/praticar"),
  revisao: () => import("./pages/revisao"),
  baralhos: () => import("./pages/baralhos"),
  perfil: () => import("./pages/perfil"),
  progresso: () => import("./pages/progresso"),
  simulado: () => import("./pages/simulado"),
};
const carregarBaralho = () => import("./pages/baralhos/Baralho");
const carregarLoja = () => import("./pages/progresso/Loja");
const carregarConquistas = () => import("./pages/progresso/Conquistas");

const AppShell = lazy(() => carregarCasca().then((m) => ({ default: m.AppShell })));
const Painel = lazy(TELAS.painel);
const Praticar = lazy(TELAS.praticar);
const Revisao = lazy(TELAS.revisao);
const Baralhos = lazy(TELAS.baralhos);
const Baralho = lazy(carregarBaralho);
const PaginaPerfil = lazy(TELAS.perfil);
const PaginaProgresso = lazy(TELAS.progresso);
const PaginaLoja = lazy(carregarLoja);
const PaginaConquistas = lazy(carregarConquistas);
const Simulado = lazy(TELAS.simulado);
const AdminUso = lazy(() => import("./pages/admin/Uso"));
const AdminRelatos = lazy(() => import("./pages/admin/Relatos"));
const AdminBanco = lazy(() => import("./pages/admin/Banco"));
const AdminQuestao = lazy(() => import("./pages/admin/Questao"));
const AdminFormulario = lazy(() => import("./pages/admin/Formulario"));
const AdminImportar = lazy(() => import("./pages/admin/Importar"));
const AdminRevisao = lazy(() => import("./pages/admin/Revisao"));

// Quem abre direto numa tela do app (o app instalado abre em /painel) começa a
// baixar a casca e a tela junto com o /me, em vez de esperar por ele. O erro
// fica para quando a tela for de fato aberta.
const [, secao, detalhe] = window.location.pathname.split("/");
if (secao in TELAS) {
  const ignorar = () => {};
  carregarCasca().catch(ignorar);
  const tela =
    secao === "baralhos" && detalhe
      ? carregarBaralho
      : secao === "progresso" && detalhe === "loja"
        ? carregarLoja
        : secao === "progresso" && detalhe === "conquistas"
          ? carregarConquistas
          : TELAS[secao as keyof typeof TELAS];
  tela().catch(ignorar);
}

export default function App() {
  return (
    <Routes>
      {/* Página pública: quem tem sessão é mandado ao Painel lá dentro. */}
      <Route path="/" element={<Inicio />} />
      <Route path="/login" element={<Login />} />
      <Route
        path="/privacidade"
        element={
          <Suspense fallback={<div className="min-h-screen bg-ground" />}>
            <Privacidade />
          </Suspense>
        }
      />
      <Route
        path="/experimentar"
        element={
          <Suspense fallback={<div className="min-h-screen bg-ground" />}>
            <Experimentar />
          </Suspense>
        }
      />
      <Route path="/provas" element={<PaginaDeProva />} />
      <Route path="/provas/*" element={<PaginaDeProva />} />
      {/* Link do e-mail de redefinição: público, porque quem chega aqui é
          exatamente quem não consegue entrar. */}
      <Route path="/senha/:token" element={<Senha />} />
      {/* Link de confirmação: também público, e pelo mesmo motivo — ele costuma
          ser aberto no celular, não no navegador onde a conta foi criada. */}
      <Route path="/confirmar/:token" element={<Confirmar />} />

      <Route element={<RequireAuth />}>
        <Route
          element={
            <Suspense fallback={<EsqueletoApp />}>
              <AppShell />
            </Suspense>
          }
        >
          <Route path="/painel" element={<Painel />} />
          <Route path="/praticar" element={<Praticar />} />
          <Route path="/revisao" element={<Revisao />} />
          <Route path="/baralhos" element={<Baralhos />} />
          <Route path="/baralhos/:id" element={<Baralho />} />
          {/* Fora do NAV de propósito: a conta não é uma aba de estudo, e o
              caminho para ela é o menu da conta. */}
          <Route path="/perfil" element={<PaginaPerfil />} />
          {/* "Seu perfil" no menu da conta: o crachá e as customizações. Fora do
              NAV, como a edição e a Loja: as abas são só o que é estudo. */}
          <Route path="/progresso" element={<PaginaProgresso />} />
          <Route path="/progresso/loja" element={<PaginaLoja />} />
          <Route path="/progresso/conquistas" element={<PaginaConquistas />} />
          <Route path="/simulado" element={<Simulado />} />
          {/* Só para o ADMIN_EMAILS com sessão pelo Google: quem decide é a
              API (/admin), a tela só mostra o que ela responder. */}
          <Route path="/admin" element={<AdminUso />} />
          <Route path="/admin/relatos" element={<AdminRelatos />} />
          <Route path="/admin/explicacoes" element={<AdminRevisao />} />
          <Route path="/admin/questoes" element={<AdminBanco />} />
          <Route path="/admin/questoes/:id" element={<AdminQuestao />} />
          <Route path="/admin/questoes/nova" element={<AdminFormulario />} />
          <Route path="/admin/questoes/:id/editar" element={<AdminFormulario />} />
          <Route path="/admin/questoes/importar" element={<AdminImportar />} />
          {/* Fase 7 do MIGRACAO.md §5: as telas do Acervo ficam no Streamlit
              e não ganham rota React própria. */}
          {ACERVO.map((item) => (
            <Route key={item.path} path={item.path} element={<PermaneceNoStreamlit titulo={item.label} />} />
          ))}
          <Route path="*" element={<Navigate to="/painel" replace />} />
        </Route>
      </Route>
    </Routes>
  );
}
