import { useCallback, useEffect, useState } from 'react';
import { supabase, rpc, ErroApp } from '../lib/supabase.js';
import { useAoVivo } from '../lib/aoVivo.js';
import { botijoes } from '../lib/botijoes.js';
import { dataHora, moeda } from '../lib/formatar.js';
import { mensagemErro } from '../lib/erros.js';
import { Carregando } from './Estados.jsx';

const ABERTOS = ['aguardando_ofertas', 'oferta_escolhida', 'em_rota'];
const STATUS = {
  aguardando_ofertas: ['Recebendo ofertas', 'selo-alerta'],
  oferta_escolhida: ['Pedido confirmado', 'selo-chama'],
  em_rota: ['Saiu para entrega', 'selo-info'],
  entregue: ['Entregue', 'selo-ok'],
  cancelado: ['Cancelado', 'selo-erro'],
  expirado: ['Sem resposta', 'selo-alerta'],
};

// Pedidos deste aparelho, na própria conversa do Jãozinho. O em andamento abre o acompanhamento.
export default function PedidosAnteriores({ onFala, onRolar }) {
  const sb = supabase('cliente');
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState(null);

  const carregar = useCallback(async () => {
    try {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) { setLista([]); return; } // nunca pediu aqui: não cria conta à toa
      const { data, error } = await sb.from('pedidos').select('id, criado_em').order('criado_em', { ascending: false }).limit(10);
      if (error) throw new ErroApp(error.message, error);
      // Revenda, valor e situação só saem por esta função, para o dono do pedido
      const detalhes = await Promise.all(data.map((p) => rpc(sb, 'pedido_do_cliente', { p_pedido_id: p.id })));
      setLista(data.map((p, i) => ({ ...p, ...detalhes[i] }))); setErro(null);
    } catch (e) { setErro(e); }
  }, [sb]);
  useEffect(() => { carregar(); }, [carregar]);
  useAoVivo(sb, ['pedidos'], carregar, { ativo: Boolean(lista?.length) });
  useEffect(() => { onRolar?.(); }, [lista, erro]); // eslint-disable-line react-hooks/exhaustive-deps

  if (erro && !lista) return <p className="assistente-aviso erro" role="alert">{mensagemErro(erro)}<button type="button" className="btn btn-peq mt" onClick={carregar}>Tentar de novo</button></p>;
  if (!lista) return <Carregando texto="Procurando seus pedidos…" />;
  if (!lista.length) {
    return <p className="fala">Ainda não encontrei pedidos neste aparelho. Eles ficam guardadinhos no mesmo aparelho e navegador em que você pediu. Que tal fazer o primeiro agora?</p>;
  }
  const abertos = lista.filter((p) => ABERTOS.includes(p.status)).length;
  return (
    <>
      <p className="fala">{lista.length === 1 ? 'Prontinho! Achei 1 pedido' : `Prontinho! Achei ${lista.length} pedidos`} neste aparelho{abertos ? `, ${abertos === 1 ? '1 em andamento' : `${abertos} em andamento`}` : ''}:</p>
      <ul className="assistente-pedidos">
        {lista.map((p) => {
          const [rotulo, cor] = STATUS[p.status] || [p.status, ''];
          const aberto = ABERTOS.includes(p.status);
          return (
            <li key={p.id} className={aberto ? 'aberto' : ''}>
              <div>
                <strong>{p.revenda_nome || 'Nenhuma revenda escolhida'}</strong>
                <small>{dataHora(p.criado_em)} · {botijoes(p)}{p.valor != null && ` · ${moeda(p.valor)}`}</small>
              </div>
              <span className={`selo ${cor}`}>{rotulo}</span>
              {aberto && <button type="button" className="btn btn-peq" onClick={() => onFala?.('acompanhar')}>Acompanhar</button>}
            </li>
          );
        })}
      </ul>
    </>
  );
}
