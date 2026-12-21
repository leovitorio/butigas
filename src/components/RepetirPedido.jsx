import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { supabase, rpc } from '../lib/supabase.js';
import { botijoes, pedirDeNovo } from '../lib/botijoes.js';
import { dataCurta } from '../lib/formatar.js';
import { mensagemErro } from '../lib/erros.js';
import { Carregando } from './Estados.jsx';

const ABERTOS = ['aguardando_ofertas', 'oferta_escolhida', 'em_rota'];

// "Pedir de novo" no Jãozin: acha o último gás entregue neste aparelho (ou, sem nenhum, o último pedido) e abre o resumo,
// com os mesmos botijões e o endereço guardado. Tudo na própria conversa.
export default function RepetirPedido({ onFala, onRolar }) {
  const sb = supabase('cliente');
  const navegar = useNavigate();
  const loc = useLocation();
  const [res, setRes] = useState(null);
  const foi = useRef(false);

  useEffect(() => {
    if (foi.current) return;
    foi.current = true;
    (async () => {
      try {
        const { data: { session } } = await sb.auth.getSession();
        const lista = session ? (await rpc(sb, 'meus_pedidos', { p_limite: 20 })).itens : [];
        if (lista.some((p) => ABERTOS.includes(p.status))) { setRes({ aberto: true }); return; }
        // Referência: o último gás entregue; sem nenhum entregue, o último pedido (cancelado ou sem resposta)
        const ultimo = lista.find((p) => p.status === 'entregue') || lista[0];
        if (!ultimo) { setRes({ nada: true }); return; }
        setRes({ ultimo });
        // Um instante para a pessoa ler o que vai ser repetido, e o resumo abre na conversa
        setTimeout(() => { navegar(loc.pathname, { state: pedirDeNovo(ultimo) }); onFala?.('repetindo'); }, 1400);
      } catch (e) { setRes({ erro: mensagemErro(e) }); }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onRolar?.(); }, [res]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sem nenhum pedido para repetir, já começa um pedido novo
  useEffect(() => {
    if (!res?.nada) return undefined;
    const t = setTimeout(() => onFala?.('pedir'), 1600);
    return () => clearTimeout(t);
  }, [res]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!res) return <Carregando texto="Procurando o seu último pedido…" />;
  if (res.erro) return <p className="assistente-aviso erro" role="alert">{res.erro}</p>;
  if (res.aberto) {
    return (
      <p className="assistente-aviso">Você já tem um pedido em andamento! Vamos acompanhar ele primeiro?
        <button type="button" className="btn btn-peq mt" onClick={() => onFala?.('acompanhar')}>Ver meu pedido</button></p>
    );
  }
  if (res.nada) {
    return (
      <p className="assistente-aviso" role="status">Ainda não encontrei nenhum pedido neste aparelho para repetir, então vamos fazer um agora! É rapidinho.</p>
    );
  }
  const u = res.ultimo;
  return (
    <p className="assistente-aviso ok" role="status"><span>Achei! O seu último pedido foi <b>{botijoes(u)}</b>
      {u.status === 'entregue' && u.revenda_nome ? <> com <b>{u.revenda_nome}</b></> : null} em {dataCurta(u.criado_em)}. Já estou preparando o mesmo pedido, é só conferir e confirmar.</span></p>
  );
}
