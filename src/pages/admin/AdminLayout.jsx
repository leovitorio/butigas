import { useEffect, useState } from 'react';
import { Link, Navigate, Outlet, useNavigate } from 'react-router-dom';
import { KeyRound, LayoutDashboard, MapPinned, QrCode, ReceiptText, Store } from 'lucide-react';
import MenuLateral from '../../components/MenuLateral.jsx';
import Sininho from '../../components/Sininho.jsx';
import { useNotificacoes } from '../../lib/notificacoes.js';
import { Carregando, Erro } from '../../components/Estados.jsx';
import { supabase, rpc } from '../../lib/supabase.js';
import { useIntervalo } from '../../lib/hooks.js';
import './admin.css';

export default function AdminLayout() {
  const sb = supabase('admin');
  const navegar = useNavigate();
  const [estado, setEstado] = useState('carregando'); // carregando | ok | sair | erro
  const [erro, setErro] = useState(null);
  const [otps, setOtps] = useState(0);
  const notif = useNotificacoes(sb, estado === 'ok');

  async function verificar() {
    try {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) { setEstado('sair'); return; }
      if (!(await rpc(sb, 'sou_admin'))) { await sb.auth.signOut(); setEstado('sair'); return; }
      setEstado('ok');
    } catch (e) { setErro(e); setEstado('erro'); }
  }
  useEffect(() => { verificar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Contador de códigos OTP aguardando envio manual
  async function contarOtps() {
    if (estado !== 'ok') return;
    const desde = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    // O código de empresa vale até pedirem outro; o de cliente, 10 minutos
    const { count } = await sb.from('otp_pendentes').select('id', { count: 'exact', head: true })
      .is('enviado_em', null).or(`tipo.in.(empresa,empresa_negado),and(criado_em.gte."${desde}",or(tipo.is.null,tipo.neq.empresa_trocado))`);
    setOtps(count || 0);
  }
  useIntervalo(contarOtps, estado === 'ok' ? 15000 : null, true);
  useEffect(() => {
    if (estado !== 'ok') return undefined;
    const canal = sb.channel('admin-otp-contador')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'otp_pendentes' }, () => contarOtps())
      .subscribe();
    return () => { sb.removeChannel(canal); };
  }, [estado]); // eslint-disable-line react-hooks/exhaustive-deps

  if (estado === 'carregando') return <Carregando />;
  if (estado === 'sair') return <Navigate to="/admin/login" replace />;
  if (estado === 'erro') return <div className="pagina"><Erro erro={erro} onTentar={verificar} /></div>;

  async function sair() { await sb.auth.signOut(); navegar('/admin/login', { replace: true }); }

  return (
    <MenuLateral rotulo="Menu do painel" classe="pagina-larga" onSair={sair}
      topo={<>
        {otps > 0 && <Link to="/admin/otp" className="contador" aria-label={`${otps} códigos OTP aguardando`}>{otps}</Link>}
        <Sininho n={notif} />
      </>}
      topoLateral={<Sininho n={notif} semAviso />}
      itens={[
        { para: '/admin', Icone: LayoutDashboard, nome: 'Visão geral', exato: true },
        { para: '/admin/prospeccao', Icone: MapPinned, nome: 'Prospecção' },
        { para: '/admin/revendas', Icone: Store, nome: 'Revendas' },
        { para: '/admin/tags', Icone: QrCode, nome: 'Tags' },
        { para: '/admin/otp', Icone: KeyRound, nome: 'Códigos OTP', contador: otps },
        { para: '/admin/faturas', Icone: ReceiptText, nome: 'Faturas' },
      ]}>
      <Outlet context={{ sb }} />
    </MenuLateral>
  );
}
