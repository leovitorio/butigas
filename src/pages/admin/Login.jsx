import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound, LogIn, ShieldCheck } from 'lucide-react';
import Marca from '../../components/Marca.jsx';
import { Erro, Carregando } from '../../components/Estados.jsx';
import { CampoCodigo } from '../../components/Campos.jsx';
import { supabase, rpc } from '../../lib/supabase.js';
import { tokenCaptcha } from '../../lib/turnstile.js';

// Entrada do admin em duas etapas: e-mail e senha, depois o código de 6 números por SMS
// (só para admin com celular cadastrado). O banco só trata a sessão como admin depois do código.
export default function AdminLogin() {
  const sb = supabase('admin');
  const navegar = useNavigate();
  const [etapa, setEtapa] = useState('inicio'); // inicio | senha | codigo
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [final, setFinal] = useState('');
  const [espera, setEspera] = useState(0);
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const iniciou = useRef(false);

  useEffect(() => {
    if (espera <= 0) return undefined;
    const id = setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [espera]);

  async function pedirCodigo() {
    setErro(null); setCodigo('');
    try {
      const r = await rpc(sb, 'admin_pedir_codigo');
      if (r?.dispensado) { navegar('/admin', { replace: true }); return; }
      setFinal(r?.final || ''); setEspera(30);
    } catch (e) { setErro(e); }
  }

  // Depois da senha (ou ao voltar com a senha já certa): decide se falta o código
  async function seguir(pedir) {
    const st = await rpc(sb, 'admin_status');
    if (!st?.admin) { await sb.auth.signOut(); throw new Error('Este usuário não é administrador.'); }
    if (!st.precisa_codigo) { navegar('/admin', { replace: true }); return; }
    setFinal(st.final || ''); setEtapa('codigo');
    if (pedir) await pedirCodigo();
  }

  useEffect(() => {
    if (iniciou.current) return;
    iniciou.current = true;
    (async () => {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) { setEtapa('senha'); return; }
      try { await seguir(true); } catch { setEtapa('senha'); }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function entrar(e) {
    e.preventDefault();
    if (!email.trim() || !senha) { setErro('Preencha o e-mail e a senha.'); return; }
    setErro(null); setOcupado(true);
    try {
      const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: senha, options: { captchaToken: await tokenCaptcha() } });
      if (error) throw error;
      await seguir(true);
    } catch (err) {
      setErro(err.message === 'Este usuário não é administrador.' ? err.message : err);
    } finally { setOcupado(false); }
  }

  async function confirmar(e) {
    e.preventDefault();
    if (codigo.length !== 6) { setErro('Digite os 6 números do código que chegou por SMS.'); return; }
    setErro(null); setOcupado(true);
    try {
      const r = await rpc(sb, 'admin_confirmar_codigo', { p_codigo: codigo });
      if (!r?.ok) { setErro({ codigo: r?.erro || 'codigo_invalido' }); setCodigo(''); return; }
      navegar('/admin', { replace: true });
    } catch (err) { setErro(err); } finally { setOcupado(false); }
  }

  async function outraConta() { await sb.auth.signOut(); setEtapa('senha'); setCodigo(''); setErro(null); }

  if (etapa === 'inicio') return <Carregando />;

  return (
    <div className="pagina">
      <header className="cabecalho"><Marca /></header>
      {etapa === 'senha' ? (
        <form noValidate className="cartao" onSubmit={entrar}>
          <h1>Administração</h1>
          <Erro erro={erro} />
          <label className="campo"><span>E-mail</span>
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="campo"><span>Senha</span>
            <input type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} required />
          </label>
          <button className="btn btn-bloco" disabled={ocupado}><LogIn />{ocupado ? 'Entrando…' : 'Entrar'}</button>
        </form>
      ) : (
        <form noValidate className="cartao" onSubmit={confirmar}>
          <h1><ShieldCheck /> Confirme que é você</h1>
          <p>Enviamos um código de 6 números por SMS para o celular de final <strong>{final}</strong>.</p>
          <Erro erro={erro} />
          <CampoCodigo valor={codigo} onMudar={(v) => { setErro(null); setCodigo(v); }} digitos={6} rotulo="Código do SMS" />
          <button className="btn btn-bloco" disabled={ocupado}><KeyRound />{ocupado ? 'Conferindo…' : 'Confirmar e entrar'}</button>
          <div className="centro mt">
            <button type="button" className="btn btn-texto btn-peq" disabled={ocupado || espera > 0} onClick={() => { setEspera(30); pedirCodigo(); }}>
              {espera > 0 ? `Não chegou? Reenviar em ${espera}s` : 'Não chegou? Reenviar código'}
            </button>
            <button type="button" className="btn btn-texto btn-peq" disabled={ocupado} onClick={outraConta}>Entrar com outra conta</button>
          </div>
        </form>
      )}
    </div>
  );
}
