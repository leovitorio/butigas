import { useEffect, useRef, useState } from 'react';
import { LogIn, MessageCircle, Store } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Marca from '../../components/Marca.jsx';
import { Aviso, Erro } from '../../components/Estados.jsx';
import { CampoCodigo, CampoTelefone } from '../../components/Campos.jsx';
import { supabase, rpc, rpcProtegido } from '../../lib/supabase.js';
import { mascaraTelefone, telefoneE164 } from '../../lib/formatar.js';
import { idDoAparelho } from '../../lib/aparelho.js';
import { Concordancia } from '../../components/RodapeLegal.jsx';
import { tokenCaptcha } from '../../lib/turnstile.js';
import { esquecerContaAnterior } from '../../lib/contaAnterior.js';

// A revenda entra com o número e o código que chega por SMS.
// "Receber código" serve para confirmar a empresa no primeiro acesso ou pedir um novo.
export default function EmpresaLogin() {
  const sb = supabase('empresa');
  const navegar = useNavigate();
  const [params] = useSearchParams();
  const [tel, setTel] = useState(() => mascaraTelefone(params.get('tel') || '')); // o link da mensagem traz o número
  const [cod, setCod] = useState('');
  const [erro, setErro] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [ocupado, setOcupado] = useState(null); // 'entrar' | 'pedir'

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => { if (data.session) navegar('/empresa', { replace: true }); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Link do Jãozin ("toque aqui e receba seu código"): já pede o código ao abrir, uma vez só
  const pediuSozinho = useRef(false);
  useEffect(() => {
    if (pediuSozinho.current || params.get('pedir') !== '1' || !telefoneE164(tel)) return;
    pediuSozinho.current = true;
    pedir();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function pedir() {
    setErro(null); setAviso(null);
    const e164 = telefoneE164(tel);
    if (!e164) { setErro('Informe o celular com DDD para receber o código por SMS.'); return; }
    setOcupado('pedir');
    try {
      await rpcProtegido(sb, 'pedir_codigo_empresa', { p_telefone: e164 });
      setCod('');
      setAviso('Pedido recebido! Se este número estiver cadastrado, um código novo chega por SMS em instantes, e o anterior deixa de valer. Digite acima e toque em Entrar. Se não chegar, a equipe do Butigás envia pelo WhatsApp.');
    } catch (err) { setErro(err); } finally { setOcupado(null); }
  }

  async function entrar(e) {
    e.preventDefault(); setErro(null); setAviso(null);
    const e164 = telefoneE164(tel);
    if (!e164) { setErro('Informe o celular com DDD.'); return; }
    if (cod.length < 6) { setErro('Digite o código de 6 números.'); return; }
    setOcupado('entrar');
    try {
      const r = await rpc(sb, 'entrar_com_codigo', { p_telefone: e164, p_codigo: cod });
      if (!r.ok) throw new Error(r.erro === 'codigo_incorreto' ? 'acesso_incorreto' : r.erro);
      const { error } = await sb.auth.signInWithPassword({ email: r.email, password: r.senha, options: { captchaToken: await tokenCaptcha() } });
      if (error) throw error;
      const perfil = await rpc(sb, 'meu_perfil_empresa');
      if (!perfil) {
        // Empresa convidada: o primeiro acesso já confirma (EmpresaLayout)
        if (await rpc(sb, 'meu_convite')) { navegar('/empresa', { replace: true }); return; }
        await sb.auth.signOut();
        throw new Error('sem_acesso_empresa');
      }
      esquecerContaAnterior(); // entrou com o WhatsApp: nada para voltar
      await rpc(sb, 'registrar_acesso', { p_aparelho_id: idDoAparelho(), p_user_agent: navigator.userAgent }).catch(() => {});
      navegar('/empresa', { replace: true }); // todos começam em Pedidos (para aceitar)
    } catch (err) { setErro(err); } finally { setOcupado(null); }
  }

  return (
    <div className="pagina">
      <header className="cabecalho"><Marca /></header>
      <div className="colunas">
        <form noValidate className="cartao" onSubmit={entrar}>
          <h1>Entrar como depósito</h1>
          <Erro erro={erro} />
          <CampoTelefone valor={tel} onMudar={setTel} rotulo="Seu celular" autoFocus={!tel} />
          <CampoCodigo valor={cod} onMudar={setCod} rotulo="Código recebido por SMS" autoFocus={Boolean(tel)} />
          {aviso && <Aviso tipo="ok">{aviso}</Aviso>}
          <button className="btn btn-bloco btn-gigante" disabled={Boolean(ocupado)}><LogIn />{ocupado === 'entrar' ? 'Entrando…' : 'Entrar'}</button>
          <Concordancia acao="entrar" revenda />
        </form>
        <div className="cartao">
          <h2>Ainda não tem o código?</h2>
          <p>Peça aqui para <strong>confirmar sua empresa</strong> no primeiro acesso ou para <strong>receber um novo</strong>. Ao entrar com o código, sua empresa já fica confirmada. O último código vale até você pedir outro.</p>
          <button type="button" className="btn btn-sec btn-bloco" disabled={Boolean(ocupado)} onClick={pedir}><MessageCircle />{ocupado === 'pedir' ? 'Pedindo…' : 'Receber código'}</button>
        </div>
        <div className="cartao login-cadastro">
          <h2>Ainda não está no Butigás?</h2>
          <p>Cadastre seu depósito em poucos minutos: nome, celular e endereço. O código de acesso chega por SMS e, ao entrar com ele, o depósito é ativado.</p>
          <Link to="/empresa/cadastro" className="btn btn-bloco"><Store />Cadastrar meu depósito</Link>
        </div>
      </div>
    </div>
  );
}
