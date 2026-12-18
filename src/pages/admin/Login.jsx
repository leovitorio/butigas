import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import Marca from '../../components/Marca.jsx';
import { Erro } from '../../components/Estados.jsx';
import { supabase, rpc } from '../../lib/supabase.js';
import { tokenCaptcha } from '../../lib/turnstile.js';

export default function AdminLogin() {
  const sb = supabase('admin');
  const navegar = useNavigate();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function entrar(e) {
    e.preventDefault();
    if (!email.trim() || !senha) { setErro('Preencha o e-mail e a senha.'); return; }
    setErro(null); setOcupado(true);
    try {
      const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: senha, options: { captchaToken: await tokenCaptcha() } });
      if (error) throw error;
      if (!(await rpc(sb, 'sou_admin'))) {
        await sb.auth.signOut();
        throw new Error('Este usuário não é administrador.');
      }
      navegar('/admin', { replace: true });
    } catch (err) {
      setErro(err.message === 'Este usuário não é administrador.' ? err.message : err);
    } finally { setOcupado(false); }
  }

  return (
    <div className="pagina">
      <header className="cabecalho"><Marca /></header>
      <form noValidate className="cartao" onSubmit={entrar}>
        <h1>Administração</h1>
        <Erro erro={erro} />
        <label className="campo"><span>E-mail</span>
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="campo"><span>Senha</span>
          <input type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} required />
        </label>
        <button className="btn btn-bloco" disabled={ocupado}>{ocupado ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </div>
  );
}
