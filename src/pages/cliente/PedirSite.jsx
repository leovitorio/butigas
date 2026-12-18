import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import MenuSite from '../../components/MenuSite.jsx';
import { Carregando, Erro } from '../../components/Estados.jsx';
import { supabase, rpc } from '../../lib/supabase.js';
import { idDoAparelho } from '../../lib/aparelho.js';
import './cliente.css';
import { tokenCaptcha } from '../../lib/turnstile.js';

// /pedir — pedido direto pelo site, sem ímã.
// Usa o endereço já cadastrado neste aparelho ou abre um cadastro novo (igual ao do ímã).
export default function PedirSite() {
  const sb = supabase('cliente');
  const navegar = useNavigate();
  const escolha = useLocation().state; // botijão escolhido na apresentação ou no assistente
  const [erro, setErro] = useState(null);
  const indo = useRef(false);

  const ir = useCallback(async () => {
    if (indo.current) return;
    indo.current = true; setErro(null);
    try {
      idDoAparelho();
      const { data: { session } } = await sb.auth.getSession();
      if (!session) {
        const { error } = await sb.auth.signInAnonymously({ options: { captchaToken: await tokenCaptcha() } });
        if (error) throw error;
      }
      const r = await rpc(sb, 'pedir_pelo_site');
      navegar(`/t/${r.codigo}`, { replace: true, state: escolha });
    } catch (e) { setErro(e); indo.current = false; }
  }, [sb, navegar, escolha]);

  useEffect(() => { ir(); }, [ir]);

  return (
    <MenuSite>
      {erro ? <Erro erro={erro} onTentar={ir} /> : <Carregando texto="Preparando seu pedido…" />}
    </MenuSite>
  );
}
