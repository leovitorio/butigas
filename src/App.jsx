import { Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import ProtecaoErro from './components/ProtecaoErro.jsx';
import { tela } from './lib/carregarTela.js';
import { Carregando } from './components/Estados.jsx';
import { configurado } from './lib/supabase.js';
import Inicio from './pages/Inicio.jsx';
import TagPage from './pages/cliente/TagPage.jsx';
import Acompanhar from './pages/Acompanhar.jsx';
import Entrega from './pages/Entrega.jsx';
import PedirSite from './pages/cliente/PedirSite.jsx';
import MeusPedidos from './pages/cliente/MeusPedidos.jsx';

const EmpresaLogin = tela(() => import('./pages/empresa/Login.jsx'));
const EmpresaLayout = tela(() => import('./pages/empresa/EmpresaLayout.jsx'));
const EmpresaPedidos = tela(() => import('./pages/empresa/Pedidos.jsx'));
const EmpresaSolicitacoes = tela(() => import('./pages/empresa/Solicitacoes.jsx'));
const EmpresaEntregas = tela(() => import('./pages/empresa/Entregas.jsx'));
const EmpresaConfirmar = tela(() => import('./pages/empresa/Confirmar.jsx'));
const EmpresaBotijoes = tela(() => import('./pages/empresa/Botijoes.jsx'));
const EmpresaHorarios = tela(() => import('./pages/empresa/Horarios.jsx'));
const EmpresaDesempenho = tela(() => import('./pages/empresa/Desempenho.jsx'));
const EmpresaMembros = tela(() => import('./pages/empresa/Membros.jsx'));
const EmpresaSuporte = tela(() => import('./pages/empresa/AcessoSuporte.jsx'));
const EmpresaFinanceiro = tela(() => import('./pages/empresa/Financeiro.jsx'));
const EmpresaCadastro = tela(() => import('./pages/empresa/Cadastro.jsx'));
const EmpresaAcesso = tela(() => import('./pages/empresa/Acesso.jsx'));
const EmpresaDados = tela(() => import('./pages/empresa/Dados.jsx'));

const Legal = tela(() => import('./pages/Legal.jsx'));
const PesquisaParceria = tela(() => import('./pages/Pesquisa.jsx'));
const AdminPesquisa = tela(() => import('./pages/admin/Pesquisa.jsx'));
const AdminAvisosSms = tela(() => import('./pages/admin/AvisosSms.jsx'));
const AdminLogin = tela(() => import('./pages/admin/Login.jsx'));
const AdminLayout = tela(() => import('./pages/admin/AdminLayout.jsx'));
const AdminVisao = tela(() => import('./pages/admin/Visao.jsx'));
const AdminRevendas = tela(() => import('./pages/admin/Revendas.jsx'));
const AdminValores = tela(() => import('./pages/admin/Valores.jsx'));
const AdminOtp = tela(() => import('./pages/admin/Otp.jsx'));
const AdminEtiquetas = tela(() => import('./pages/admin/Etiquetas.jsx'));
const AdminFaturas = tela(() => import('./pages/admin/Faturas.jsx'));
const AdminEmpresa = tela(() => import('./pages/admin/Empresa.jsx'));
const AdminSuporte = tela(() => import('./pages/admin/Suporte.jsx'));

export default function App() {
  // A proteção recomeça a cada troca de tela: um erro numa tela não trava as outras
  const { pathname } = useLocation();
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
    <ProtecaoErro chave={pathname}>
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
        <Route path="/pesquisa/:token" element={<PesquisaParceria />} />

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
          <Route path="suporte" element={<EmpresaSuporte />} />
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
          <Route path="etiquetas" element={<AdminEtiquetas />} />
          <Route path="pesquisa" element={<AdminPesquisa />} />
          <Route path="avisos-sms" element={<AdminAvisosSms />} />
          <Route path="faturas" element={<AdminFaturas />} />
          <Route path="empresa" element={<AdminEmpresa />} />
          <Route path="suporte" element={<AdminSuporte />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
    </ProtecaoErro>
  );
}
