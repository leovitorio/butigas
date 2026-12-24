import { useEffect, useState } from 'react';
import { Navigate, Outlet, useNavigate } from 'react-router-dom';
import { Building2, Handshake, Percent, KeyRound, LayoutDashboard, LifeBuoy, MessageSquareText, Nfc, ReceiptText, Store } from 'lucide-react';
import MenuLateral from '../../components/MenuLateral.jsx';
import Sininho from '../../components/Sininho.jsx';
import { useNotificacoes } from '../../lib/notificacoes.js';
import { avisarNotificacaoAdmin, CHAVE_SOM_ADMIN, ouvirSomAdmin, prepararSomPedido } from '../../lib/push.js';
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
  // Som do Butigás a cada notificação nova (pelo tempo real ou pelo celular)
  useEffect(() => prepararSomPedido(), []);
  useEffect(() => ouvirSomAdmin(), []);
  useEffect(() => { if (notif.nova) avisarNotificacaoAdmin(); }, [notif.nova]);

  async function verificar() {
    try {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) { setEstado('sair'); return; }
      if (!(await rpc(sb, 'sou_admin'))) {
        // Senha certa, mas falta o código do SMS: volta para a entrada, na etapa do código (sem sair)
        const st = await rpc(sb, 'admin_status').catch(() => null);
        if (!st?.precisa_codigo) await sb.auth.signOut();
        setEstado('sair'); return;
      }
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
    <MenuLateral rotulo="Menu do painel" classe="pagina-larga" onSair={sair} notificacoes={sb}
      som={{ chave: CHAVE_SOM_ADMIN, rotulo: 'Som das notificações' }}
      instalar={{ rotulo: 'Baixar o app', nomeApp: 'Butigás' }}
      topo={<Sininho n={notif} />}
      topoLateral={<Sininho n={notif} semAviso />}
      itens={[
        { para: '/admin', Icone: LayoutDashboard, nome: 'Visão geral', exato: true },
        { para: '/admin/revendas', Icone: Store, nome: 'Depósitos' },
        { para: '/admin/otp', Icone: KeyRound, nome: 'Códigos OTP', contador: otps },
        { para: '/admin/etiquetas', Icone: Nfc, nome: 'Etiquetas NFC' },
        { para: '/admin/pesquisa', Icone: Handshake, nome: 'Pesquisa' },
        { para: '/admin/avisos-sms', Icone: MessageSquareText, nome: 'Avisos SMS' },
        { para: '/admin/suporte', Icone: LifeBuoy, nome: 'Suporte' },
        { para: '/admin/faturas', Icone: ReceiptText, nome: 'Faturas' },
        { para: '/admin/valores', Icone: Percent, nome: 'Comissão' },
        { para: '/admin/empresa', Icone: Building2, nome: 'Empresa' },
      ]}>
      <Outlet context={{ sb }} />
    </MenuLateral>
  );
}
