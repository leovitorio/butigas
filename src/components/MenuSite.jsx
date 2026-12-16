import { useLocation } from 'react-router-dom';
import { ClipboardList, Flame, House, Store } from 'lucide-react';
import MenuLateral from './MenuLateral.jsx';
import { supabase } from '../lib/supabase.js';
import RodapeLegal from './RodapeLegal.jsx';

// Menu das telas de pedido do cliente (a página de apresentação não tem menu lateral)
export default function MenuSite({ topo, children }) {
  const { pathname } = useLocation();
  return (
    <MenuLateral rotulo="Menu" notificacoes={supabase('cliente')} topo={topo} topoSempre={Boolean(topo)} itens={[
      { para: '/', Icone: House, nome: 'Início', exato: true },
      { para: '/pedir', Icone: Flame, nome: 'Pedir gás', ativo: pathname === '/pedir' || pathname.startsWith('/t/') },
      { para: '/meus-pedidos', Icone: ClipboardList, nome: 'Meus pedidos' },
      { para: '/empresa/login', Icone: Store, nome: 'Sou depósito de gás' },
    ]}>
      {children}
      <RodapeLegal />
    </MenuLateral>
  );
}
