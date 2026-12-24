import { useEffect, useRef, useState } from 'react';
import { Check, FlaskConicalOff, LayoutDashboard, LogIn, Menu, Store, Truck, Headset } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { ativarConta, listarContas, rotuloConta, temAdminNoAparelho } from '../lib/contas.js';
import { supabase } from '../lib/supabase.js';

const ICONE = { dono: Store, atendente: Headset, entregador: Truck };
// No ambiente de teste o menu ☰ aparece sempre, com a opção de voltar ao site real
const TESTE = import.meta.env.VITE_AMBIENTE === 'teste';

/**
 * Contas abertas neste celular, no topo da página inicial.
 * Nenhuma: botão "Depósitos" (entrar). Uma: só ela, direto. Mais de uma: o menu ☰ com todas.
 */
export default function ContasMenu() {
  const navegar = useNavigate();
  const [contas] = useState(listarContas);
  const [admin] = useState(temAdminNoAparelho);
  const [aberto, setAberto] = useState(false);
  const [ativa, setAtiva] = useState(null);
  const [trocando, setTrocando] = useState(null);
  const caixa = useRef(null);

  // Qual conta de depósito está aberta no painel agora (marcada no menu)
  useEffect(() => {
    if (!contas.length) return;
    supabase('empresa').auth.getSession().then(({ data }) => setAtiva(data.session?.user?.id || null)).catch(() => {});
  }, [contas.length]);

  // Fecha ao tocar fora ou com Esc
  useEffect(() => {
    if (!aberto) return undefined;
    const fora = (e) => { if (caixa.current && !caixa.current.contains(e.target)) setAberto(false); };
    const esc = (e) => { if (e.key === 'Escape') setAberto(false); };
    document.addEventListener('pointerdown', fora);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', fora); document.removeEventListener('keydown', esc); };
  }, [aberto]);

  async function abrirConta(uid) {
    setTrocando(uid);
    const ok = await ativarConta(uid).catch(() => false);
    setTrocando(null);
    navegar(ok ? '/empresa' : '/empresa/login');
  }

  const itens = [
    ...(admin ? [{ id: 'admin', titulo: 'Admin', detalhe: 'Painel do admin', Icone: LayoutDashboard, abrir: () => navegar('/admin') }] : []),
    ...contas.map((c) => ({ id: c.uid, ...rotuloConta(c), Icone: ICONE[c.papel] || Store, abrir: () => abrirConta(c.uid) })),
  ];

  if (!itens.length && !TESTE) {
    return <Link to="/empresa/login" className="btn btn-texto btn-peq inicio-admin"><Store size={16} />Depósitos</Link>;
  }

  if (itens.length === 1 && !TESTE) {
    const [i] = itens;
    return (
      <button type="button" className="btn btn-texto btn-peq inicio-admin contas-uma" onClick={i.abrir} disabled={Boolean(trocando)}
        aria-label={`Abrir ${i.titulo} (${i.detalhe})`} title={i.detalhe}>
        <i.Icone size={16} /><span className="contas-uma-nome">{i.titulo}</span>
      </button>
    );
  }

  return (
    <div className="contas" ref={caixa}>
      <button type="button" className="contas-botao" aria-haspopup="menu" aria-expanded={aberto} aria-label="Contas neste celular"
        onClick={() => setAberto((a) => !a)}>
        <Menu size={22} />
      </button>
      {aberto && (
        <div className="contas-lista" role="menu" aria-label="Contas neste celular">
          {itens.length > 0 && <p className="contas-titulo">Contas neste celular</p>}
          {itens.map((i) => (
            <button key={i.id} type="button" role="menuitem" className="contas-item" disabled={Boolean(trocando)}
              onClick={() => { setAberto(false); i.abrir(); }}>
              <span className="contas-ic"><i.Icone size={18} /></span>
              <span className="contas-texto"><strong>{i.titulo}</strong><small>{trocando === i.id ? 'Abrindo…' : i.detalhe}</small></span>
              {i.id === ativa && <Check size={18} className="contas-ativa" aria-label="aberta agora" />}
            </button>
          ))}
          <Link to="/empresa/login" role="menuitem" className={`contas-item${itens.length ? ' contas-entrar' : ''}`} onClick={() => setAberto(false)}>
            <span className="contas-ic"><LogIn size={18} /></span>
            <span className="contas-texto"><strong>{itens.length ? 'Entrar em outro depósito' : 'Entrar no painel do depósito'}</strong></span>
          </Link>
          {TESTE && (
            <a href={`${window.location.origin}/`} role="menuitem" className="contas-item contas-sair-teste">
              <span className="contas-ic"><FlaskConicalOff size={18} /></span>
              <span className="contas-texto"><strong>Sair do teste</strong><small>Voltar para o Butigás real</small></span>
            </a>
          )}
        </div>
      )}
    </div>
  );
}
