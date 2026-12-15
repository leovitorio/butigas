import { useState } from 'react';
import { Check } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import TiposBotijao from '../../components/TiposBotijao.jsx';
import { Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useRascunho } from '../../lib/aoVivo.js';
import { TIPOS_BOTIJAO } from '../../lib/botijoes.js';
import { mensagemErro } from '../../lib/erros.js';

// /empresa/botijoes — o dono marca os tipos que vende; só chegam pedidos que a revenda consegue atender inteiros
export default function Botijoes() {
  const { sb, perfil, recarregarPerfil } = useOutletContext();
  const salvos = perfil.revenda.tipos_botijao; // nulo: ainda não escolheu e recebe todos
  const [tipos, setTipos] = useRascunho(salvos || TIPOS_BOTIJAO.map((t) => t.id));
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const mudou = !salvos || salvos.length !== tipos.length || tipos.some((t) => !salvos.includes(t));

  function alternar(id) {
    setMsg(null);
    setTipos((l) => (l.includes(id) ? l.filter((t) => t !== id) : [...l, id]));
  }

  async function salvar() {
    setOcupado(true); setMsg(null);
    try {
      await rpc(sb, 'definir_tipos_botijao', { p_tipos: tipos });
      await recarregarPerfil();
      setMsg({ tipo: 'ok', texto: 'Tipos salvos. Já valem para os próximos pedidos.' });
    } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); } finally { setOcupado(false); }
  }

  return (
    <div>
      <h1>Botijões que você vende</h1>
      <div className="cartao">
        {!salvos && <Aviso>Você ainda não escolheu os tipos, por isso recebe pedidos de todos. Desmarque os que não vende e salve.</Aviso>}
        <p className="suave">Você só recebe os pedidos que consegue atender inteiros. Se o cliente pedir P13 e P45 juntos, o pedido chega só a quem vende os dois.</p>
        <TiposBotijao marcados={tipos} onAlternar={alternar} />
        <div className="mt">
          {!tipos.length && <Aviso tipo="alerta">Marque pelo menos um tipo. Para parar de receber pedidos, feche os dias em Horários.</Aviso>}
          {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
          <button type="button" className="btn btn-bloco btn-gigante" disabled={ocupado || !mudou || !tipos.length} onClick={salvar}>
            {ocupado ? 'Salvando…' : mudou ? 'Salvar tipos' : <><Check />Tipos salvos</>}
          </button>
        </div>
      </div>
    </div>
  );
}
