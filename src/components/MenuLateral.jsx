import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LogOut, Menu, X } from 'lucide-react';
import Marca from './Marca.jsx';
import NotificacoesMenu from './NotificacoesMenu.jsx';
import SomMenu from './SomMenu.jsx';
import InstalarMenu from './InstalarMenu.jsx';
import './menu-lateral.css';

/**
 * Casca de todas as áreas (site, empresa e admin): menu lateral fixo em telas largas e
 * gaveta, aberta pelo botão ☰, no celular.
 * itens: [{ para, Icone, nome, exato, contador, ativo }] (itens falsos são ignorados;
 *        ativo força o destaque quando a rota não é a do próprio item).
 * info: quem está conectado, abaixo da marca. topo: ações do canto superior direito.
 * notificacoes: cliente do Supabase da área; mostra o interruptor das notificações no celular.
 * som: mostra, acima das notificações, o interruptor do som (true no depósito; { chave, rotulo } no admin).
 * topoSempre: mantém a barra do topo também em telas largas; senão as ações vão para o menu (topoLateral).
 */
export default function MenuLateral({ rotulo, itens, info, topo, topoSempre, topoLateral, onSair, rotuloSair = 'Sair', notificacoes, som, instalar, classe = 'pagina', children }) {
  const [aberto, setAberto] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => { setAberto(false); }, [pathname]);
  useEffect(() => {
    if (!aberto) return undefined;
    const tecla = (e) => { if (e.key === 'Escape') setAberto(false); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [aberto]);

  const total = itens.filter(Boolean).reduce((s, i) => s + (i.contador > 0 ? i.contador : 0), 0);
  return (
    <div className={`casca${aberto ? ' menu-aberto' : ''}${topoSempre ? ' casca-topo-sempre' : ''}`}>
      <header className="casca-topo">
        <button type="button" className="btn-icone casca-abrir" aria-label="Abrir menu" aria-expanded={aberto} onClick={() => setAberto(true)}>
          <Menu size={24} />
          {total > 0 && <span className="sininho-contador" aria-label={`${total} pendências no menu`}>{total > 99 ? '99+' : total}</span>}
        </button>
        <span className="casca-topo-marca"><Marca /></span>
        <div className="casca-topo-acoes">{topo}</div>
      </header>

      <div className="casca-veu" onClick={() => setAberto(false)} aria-hidden="true" />

      <aside className="casca-lateral" aria-label={rotulo}>
        <div className="casca-marca">
          <Marca />
          {topoLateral && <span className="casca-lateral-acoes">{topoLateral}</span>}
          <button type="button" className="btn-icone casca-fechar" aria-label="Fechar menu" onClick={() => setAberto(false)}><X size={22} /></button>
        </div>
        {info && <div className="casca-info">{info}</div>}
        <nav className="casca-nav" aria-label={rotulo}>
          {itens.filter(Boolean).map(({ para, Icone, nome, exato, contador, ativo }) => {
            const atual = ativo ?? (pathname === para || (!exato && pathname.startsWith(`${para}/`)));
            return (
              <Link key={para} to={para} className={atual ? 'active' : ''} aria-current={atual ? 'page' : undefined} onClick={() => setAberto(false)}>
                <Icone size={20} /><span>{nome}</span>{contador > 0 && <span className="contador">{contador > 99 ? '99+' : contador}</span>}
              </Link>
            );
          })}
        </nav>
        {instalar && <InstalarMenu {...instalar} />}
        {som && <SomMenu {...(som === true ? {} : som)} />}
        {notificacoes && <NotificacoesMenu sb={notificacoes} />}
        {onSair && <button type="button" className="btn btn-texto casca-sair" onClick={onSair}><LogOut size={20} />{rotuloSair}</button>}
      </aside>

      <main className={`${classe} casca-conteudo`}>{children}</main>
    </div>
  );
}
