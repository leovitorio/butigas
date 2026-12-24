import { useEffect, useRef, useState } from 'react';
import { Link2Off } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import Marca from '../../components/Marca.jsx';
import { Carregando } from '../../components/Estados.jsx';
import { supabase, rpc } from '../../lib/supabase.js';
import { idDoAparelho } from '../../lib/aparelho.js';
import { mensagemErro } from '../../lib/erros.js';
import './empresa.css';
import { tokenCaptcha } from '../../lib/turnstile.js';
import { guardarContaAnterior } from '../../lib/contaAnterior.js';

// /empresa/acesso/:token — link de acesso direto que o dono criou para um atendente ou entregador
export default function Acesso() {
  const sb = supabase('empresa');
  const { token } = useParams();
  const navegar = useNavigate();
  const [erro, setErro] = useState(null);
  const foi = useRef(false);

  useEffect(() => {
    if (foi.current) return; // o React em desenvolvimento roda o efeito duas vezes
    foi.current = true;
    (async () => {
      try {
        const r = await rpc(sb, 'entrar_com_link', { p_token: token });
        if (!r.ok) { setErro('link'); return; }
        // O link vale para a pessoa dele, mesmo que outra conta estivesse aberta neste celular. A outra conta só sai
        // daqui (scope local: continua aberta nos outros aparelhos) e fica guardada para voltar ao sair do link.
        const { data: { session: antes } } = await sb.auth.getSession();
        guardarContaAnterior(antes, r.email);
        await sb.auth.signOut({ scope: 'local' }).catch(() => {});
        const { error } = await sb.auth.signInWithPassword({ email: r.email, password: r.senha, options: { captchaToken: await tokenCaptcha() } });
        if (error) throw error;
        await rpc(sb, 'registrar_acesso', { p_aparelho_id: idDoAparelho(), p_user_agent: navigator.userAgent }).catch(() => {});
        navegar('/empresa', { replace: true }); // todos começam em Pedidos (para aceitar)
      } catch (e) { setErro(mensagemErro(e)); }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!erro) return <Carregando texto="Entrando no depósito…" />;
  return (
    <div className="pagina">
      <header className="cabecalho"><Marca /></header>
      <div className="cartao acesso-invalido">
        <Link2Off size={40} className="acesso-invalido-ic" />
        <h1>Este link não funciona mais</h1>
        <p>{erro === 'link'
          ? 'O link foi trocado ou o seu acesso foi desativado. Peça um link novo ao dono do depósito.'
          : `Não conseguimos entrar agora: ${erro}`}</p>
      </div>
    </div>
  );
}
