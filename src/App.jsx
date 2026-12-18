import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Carregando } from './components/Estados.jsx';
import { configurado } from './lib/supabase.js';
import Inicio from './pages/Inicio.jsx';
import TagPage from './pages/cliente/TagPage.jsx';
import Acompanhar from './pages/Acompanhar.jsx';
import Entrega from './pages/Entrega.jsx';
import PedirSite from './pages/cliente/PedirSite.jsx';
import MeusPedidos from './pages/cliente/MeusPedidos.jsx';

const EmpresaLogin = lazy(() => import('./pages/empresa/Login.jsx'));
const EmpresaLayout = lazy(() => import('./pages/empresa/EmpresaLayout.jsx'));
const EmpresaPedidos = lazy(() => import('./pages/empresa/Pedidos.jsx'));
const EmpresaSolicitacoes = lazy(() => import('./pages/empresa/Solicitacoes.jsx'));
const EmpresaEntregas = lazy(() => import('./pages/empresa/Entregas.jsx'));
const EmpresaConfirmar = lazy(() => import('./pages/empresa/Confirmar.jsx'));
const EmpresaBotijoes = lazy(() => import('./pages/empresa/Botijoes.jsx'));
const EmpresaHorarios = lazy(() => import('./pages/empresa/Horarios.jsx'));
const EmpresaDesempenho = lazy(() => import('./pages/empresa/Desempenho.jsx'));
const EmpresaMembros = lazy(() => import('./pages/empresa/Membros.jsx'));
const EmpresaFinanceiro = lazy(() => import('./pages/empresa/Financeiro.jsx'));
const EmpresaCadastro = lazy(() => import('./pages/empresa/Cadastro.jsx'));
const EmpresaAcesso = lazy(() => import('./pages/empresa/Acesso.jsx'));
const EmpresaDados = lazy(() => import('./pages/empresa/Dados.jsx'));

const Legal = lazy(() => import('./pages/Legal.jsx'));
const AdminLogin = lazy(() => import('./pages/admin/Login.jsx'));
const AdminLayout = lazy(() => import('./pages/admin/AdminLayout.jsx'));
const AdminVisao = lazy(() => import('./pages/admin/Visao.jsx'));
const AdminRevendas = lazy(() => import('./pages/admin/Revendas.jsx'));
const AdminValores = lazy(() => import('./pages/admin/Valores.jsx'));
const AdminOtp = lazy(() => import('./pages/admin/Otp.jsx'));
const AdminFaturas = lazy(() => import('./pages/admin/Faturas.jsx'));
const AdminEmpresa = lazy(() => import('./pages/admin/Empresa.jsx'));

export default function App() {
  if (!configurado) {
    return (
      <div className="pagina">
        <div className="aviso aviso-erro">
          App sem configuração: crie o arquivo <code>.env.local</code> com VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY (veja o README).
        </div>
      </div>
    );
  }
  return (
    <Suspense fallback={<Carregando />}>
      <Routes>
        <Route path="/" element={<Inicio />} />
        <Route path="/pedir" element={<PedirSite />} />
        <Route path="/meus-pedidos" element={<MeusPedidos />} />
        <Route path="/t/:codigo" element={<TagPage />} />
        <Route path="/p/:token" element={<Acompanhar />} />
        <Route path="/e/:token" element={<Entrega />} />
        <Route path="/privacidade" element={<Legal />} />
        <Route path="/termos" element={<Legal />} />
        <Route path="/termos-revendas" element={<Legal />} />

        <Route path="/empresa/login" element={<EmpresaLogin />} />
        <Route path="/empresa/cadastro" element={<EmpresaCadastro />} />
        <Route path="/empresa/acesso/:token" element={<EmpresaAcesso />} />
        <Route path="/empresa" element={<EmpresaLayout />}>
          <Route path="solicitacoes" element={<EmpresaSolicitacoes />} />
          <Route index element={<EmpresaPedidos />} />
          <Route path="entregas" element={<EmpresaEntregas />} />
          <Route path="entregas/:id/confirmar" element={<EmpresaConfirmar />} />
          <Route path="botijoes" element={<EmpresaBotijoes />} />
          <Route path="horarios" element={<EmpresaHorarios />} />
          <Route path="desempenho" element={<EmpresaDesempenho />} />
          <Route path="membros" element={<EmpresaMembros />} />
          <Route path="financeiro" element={<EmpresaFinanceiro />} />
          <Route path="dados" element={<EmpresaDados />} />
        </Route>

        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<AdminVisao />} />
          <Route path="prospeccao" element={<Navigate to="/admin/revendas" replace />} />
          <Route path="revendas" element={<AdminRevendas />} />
          <Route path="valores" element={<AdminValores />} />
          <Route path="tags" element={<Navigate to="/admin" replace />} /> {/* avisos antigos do sininho */}
          <Route path="otp" element={<AdminOtp />} />
          <Route path="faturas" element={<AdminFaturas />} />
          <Route path="empresa" element={<AdminEmpresa />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
