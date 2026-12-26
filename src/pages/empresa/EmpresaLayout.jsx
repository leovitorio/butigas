import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, LifeBuoy, ClipboardList, Cylinder, Flame, Store, Truck, ChartColumn, Users, Wallet } from 'lucide-react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import MenuLateral from '../../components/MenuLateral.jsx';
import Sininho from '../../components/Sininho.jsx';
import { useNotificacoes } from '../../lib/notificacoes.js';
import { Carregando, Erro } from '../../components/Estados.jsx';
import { supabase, rpc, emSuporte, CHAVE_SUPORTE } from '../../lib/supabase.js';
import { definirRede, useAoVivo } from '../../lib/aoVivo.js';
import { idDoAparelho } from '../../lib/aparelho.js';
import { fecharAvisosDePedido, ouvirSomDasNotificacoes, prepararSomPedido } from '../../lib/push.js';
import { telefoneBonito } from '../../lib/formatar.js';
import ConfirmarCadastro from './ConfirmarCadastro.jsx';
import './empresa.css';
import { ativarConta, atualizarChaves, guardarConta, listarContas, removerConta } from '../../lib/contas.js';
import { BASE } from '../../lib/site.js';

const PAPEL = { dono: 'Dono', atendente: 'Atendente', entregador: 'Entregador' };
const SO_DONO = ['/empresa/botijoes', '/empresa/horarios', '/empresa/desempenho', '/empresa/membros', '/empresa/financeiro', '/empresa/dados', '/empresa/suporte'];

export default function EmpresaLayout() {
  // Som do Butigás: fica pronto no primeiro toque e toca quando chega a notificação de pedido
  useEffect(() => prepararSomPedido(), []);
  useEffect(() => ouvirSomDasNotificacoes(), []);
  // Suporte do Butigás: o admin usa a própria sessão, dentro do depósito que liberou o acesso
  const [suporte] = useState(emSuporte);
  const sb = supabase(suporte ? 'admin' : 'empresa');
  const navegar = useNavigate();
  const { pathname } = useLocation();
  const [perfil, setPerfil] = useState(undefined);
  const [convite, setConvite] = useState(null); // convidada no primeiro acesso: vira revenda sozinha
  const [erro, setErro] = useState(null);
  const [semSessao, setSemSessao] = useState(false);
  const notif = useNotificacoes(sb, Boolean(perfil));
  const [contagens, setContagens] = useState({ aceitar: 0, faturas: 0 });

  const registrou = useRef(false);

  const recarregarPerfil = useCallback(async () => {
    try {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) { setSemSessao(true); return null; }
      const p = await rpc(sb, 'meu_perfil_empresa');
      setConvite(p ? null : await rpc(sb, 'meu_convite').catch(() => null));
      setPerfil(p); setErro(null);
      if (p && !suporte) guardarConta(session, p); // entra no menu de contas da página inicial
      // Uma vez por abertura do app: o perfil também recarrega sozinho a cada mudança
      if (p && !suporte && !registrou.current) { registrou.current = true; rpc(sb, 'registrar_acesso', { p_aparelho_id: idDoAparelho(), p_user_agent: navigator.userAgent }).catch(() => {}); }
      return p;
    } catch (e) { setErro(e); return null; }
  }, [sb]);

  useEffect(() => {
    recarregarPerfil();
    // Sessão encerrada (membro desativado) leva para o login
    const { data } = sb.auth.onAuthStateChange((evento, sessao) => {
      if (evento === 'SIGNED_OUT') setSemSessao(true);
      if (!suporte && (evento === 'TOKEN_REFRESHED' || evento === 'SIGNED_IN')) atualizarChaves(sessao); // a conta guardada fica com a chave nova
    });
    return () => data.subscription.unsubscribe();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Bloqueio, horários, raio, tipos, papel e entregas pendentes mudam na hora em todas as telas
  useAoVivo(sb, ['revendas', 'revenda_membros', 'pedidos', 'config'], recarregarPerfil, { ativo: perfil !== undefined && !convite && !semSessao, rede: false });
  // Contadores do menu: pedidos esperando o aceite (Pedidos) e faturas a pagar (Financeiro)
  const carregarContagens = useCallback(async () => {
    try {
      const c = await rpc(sb, 'contagens_menu');
      setContagens(c);
      if (!c.aceitar) fecharAvisosDePedido();
    } catch { /* o menu fica sem número */ }
  }, [sb]);
  const comPerfil = Boolean(perfil) && !semSessao;
  useEffect(() => { if (comPerfil) carregarContagens(); }, [comPerfil, carregarContagens, perfil?.papel, perfil?.revenda?.raio_km, perfil?.revenda?.tipos_botijao]); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['pedidos', 'ofertas', 'faturas', 'revendas'], carregarContagens, { ativo: comPerfil, minimo: 3000 });
  // Avisos da rede: só os de pedidos dentro do raio deste depósito fazem a tela buscar de novo
  useEffect(() => { if (perfil?.revenda) definirRede(sb, { lat: perfil.revenda.lat, lng: perfil.revenda.lng, raio: perfil.revenda.raio_km }); }, [sb, perfil?.revenda?.lat, perfil?.revenda?.lng, perfil?.revenda?.raio_km]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ao abrir o app: o entregador começa em Pedidos, mas, com uma entrega dele em andamento, vai direto para Entregas
  const abriu = useRef(false);
  useEffect(() => {
    if (!perfil || abriu.current) return;
    abriu.current = true;
    if (perfil.papel !== 'entregador' || pathname !== '/empresa') return;
    rpc(sb, 'minhas_entregas')
      .then((l) => { if (l.some((p) => p.entregador_membro_id === perfil.membro_id && ['oferta_escolhida', 'em_rota'].includes(p.status))) navegar('/empresa/entregas', { replace: true }); })
      .catch(() => { /* fica em Pedidos */ });
  }, [perfil]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sair só deste celular. Com outra conta de depósito guardada aqui, o painel abre nela.
  async function sairSuporte() {
    await rpc(sb, 'admin_sair_suporte').catch(() => {});
    sessionStorage.removeItem(CHAVE_SUPORTE);
    navegar('/admin/suporte', { replace: true });
  }

  async function sair() {
    if (suporte) { await sairSuporte(); return; }
    const { data: { session } } = await sb.auth.getSession();
    await sb.auth.signOut({ scope: 'local' }).catch(() => {});
    if (session) removerConta(session.user.id);
    const outra = listarContas()[0];
    if (outra && await ativarConta(outra.uid).catch(() => false)) { window.location.assign(`${BASE}empresa`); return; }
    navegar('/empresa/login', { replace: true });
  }

  if (semSessao) return <Navigate to={suporte ? '/admin/login' : '/empresa/login'} replace />;
  if (erro && perfil === undefined) return <div className="pagina"><Erro erro={erro} onTentar={recarregarPerfil} /></div>;
  if (perfil === undefined) return <Carregando />;
  if (perfil === null && suporte) {
    return (
      <div className="pagina">
        <div className="aviso">O acesso de suporte a este depósito terminou: o prazo acabou ou o dono encerrou.</div>
        <button type="button" className="btn" onClick={sairSuporte}>Voltar ao painel do Butigás</button>
      </div>
    );
  }
  if (perfil === null && convite) {
    return <ConfirmarCadastro sb={sb} convite={convite} onConfirmado={recarregarPerfil} onSair={sair} />;
  }
  if (perfil === null) {
    return (
      <div className="pagina">
        <div className="aviso aviso-erro">Este número não está ativo em nenhum depósito. Fale com o dono do depósito ou com o Butigás.</div>
        <button type="button" className="btn" onClick={sair}>Sair</button>
      </div>
    );
  }

  const dono = perfil.papel === 'dono';
  const entregador = perfil.papel === 'entregador';
  if (entregador && pathname === '/empresa/solicitacoes') return <Navigate to="/empresa" replace />;
  if (!dono && SO_DONO.includes(pathname)) return <Navigate to="/empresa" replace />;

  return (
    <MenuLateral rotulo="Menu do depósito" onSair={sair} rotuloSair={suporte ? 'Sair do suporte' : listarContas().length > 1 ? 'Sair desta conta' : 'Sair'} notificacoes={sb} som topoSempre
      info={<><strong>{perfil.revenda.nome}</strong>{suporte ? 'Suporte do Butigás' : <>{PAPEL[perfil.papel]} · {telefoneBonito(perfil.telefone)}</>}</>}
      topo={<Sininho n={notif} />}
      itens={[
        { para: '/empresa', Icone: Flame, nome: 'Pedidos', exato: true, contador: contagens.aceitar },
        !entregador && { para: '/empresa/solicitacoes', Icone: ClipboardList, nome: 'Solicitações' },
        { para: '/empresa/entregas', Icone: Truck, nome: 'Entregas' },
        dono && { para: '/empresa/botijoes', Icone: Cylinder, nome: 'Produtos e valores' },
        dono && { para: '/empresa/horarios', Icone: CalendarClock, nome: 'Horários' },
        dono && { para: '/empresa/desempenho', Icone: ChartColumn, nome: 'Desempenho' },
        dono && { para: '/empresa/membros', Icone: Users, nome: 'Membros' },
        dono && { para: '/empresa/financeiro', Icone: Wallet, nome: 'Financeiro', contador: contagens.faturas },
        dono && { para: '/empresa/dados', Icone: Store, nome: 'Dados do depósito' },
        dono && { para: '/empresa/suporte', Icone: LifeBuoy, nome: 'Suporte' },
      ]}>
        {suporte && (
          <div className="aviso suporte-faixa">
            <LifeBuoy size={20} />
            <span>Você está no painel de <strong>{perfil.revenda.nome}</strong> como suporte, até {new Date(perfil.suporte_ate).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Tudo o que fizer fica registrado para o dono.</span>
            <button type="button" className="btn btn-sec btn-peq" onClick={sairSuporte}>Sair do suporte</button>
          </div>
        )}
        {perfil.revenda.bloqueada_financeiro && (
          <div className="aviso aviso-erro">
            Depósito bloqueado por pendência financeira: você não recebe pedidos novos, mas pode concluir as entregas aceitas.
            {dono ? ' Veja o Financeiro para pagar.' : ' Avise o dono do depósito.'}
          </div>
        )}
        <Outlet context={{ sb, perfil, recarregarPerfil }} />
    </MenuLateral>
  );
}
