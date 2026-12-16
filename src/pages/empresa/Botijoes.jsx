import { useState } from 'react';
import { Check, Tag } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import TiposBotijao from '../../components/TiposBotijao.jsx';
import { Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useRascunho } from '../../lib/aoVivo.js';
import { TIPOS_BOTIJAO } from '../../lib/botijoes.js';
import { mensagemErro } from '../../lib/erros.js';
import { moeda } from '../../lib/formatar.js';

const paraTexto = (n) => (n == null ? '' : Number(n).toFixed(2).replace('.', ','));
const paraNumero = (s) => { const v = String(s || '').trim(); return v ? Number(v.replace(/\./g, '').replace(',', '.')) : null; };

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
      <h1>Botijões e valores</h1>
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
      <Valores sb={sb} perfil={perfil} recarregarPerfil={recarregarPerfil} tipos={salvos || TIPOS_BOTIJAO.map((t) => t.id)} />
    </div>
  );
}

// Valor que já vem na oferta e o mínimo, por tipo. O atendente baixa o valor só até o mínimo.
function Valores({ sb, perfil, recarregarPerfil, tipos }) {
  const salvo = perfil.revenda.precos || {};
  const inicial = Object.fromEntries(TIPOS_BOTIJAO.map((t) => [t.id, { valor: paraTexto(salvo[t.id]?.valor), minimo: paraTexto(salvo[t.id]?.minimo) }]));
  const [campos, setCampos] = useRascunho(inicial);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const mudou = JSON.stringify(campos) !== JSON.stringify(inicial);
  const mudar = (tipo, k) => (e) => { setMsg(null); const v = e.target.value.replace(/[^\d,.]/g, ''); setCampos((c) => ({ ...c, [tipo]: { ...c[tipo], [k]: v } })); };

  async function salvar(e) {
    e.preventDefault(); setMsg(null);
    const envio = {};
    for (const id of tipos) {
      const valor = paraNumero(campos[id]?.valor); const minimo = paraNumero(campos[id]?.minimo);
      if ((valor != null && !(valor > 0)) || (minimo != null && !(minimo > 0))) { setMsg({ tipo: 'erro', texto: `Confira os valores do ${id}.` }); return; }
      if (valor != null && minimo != null && minimo > valor) { setMsg({ tipo: 'erro', texto: `No ${id}, o mínimo não pode passar do valor.` }); return; }
      if (valor != null || minimo != null) envio[id] = { valor, minimo };
    }
    setOcupado(true);
    try {
      await rpc(sb, 'definir_precos', { p_precos: envio });
      await recarregarPerfil();
      setMsg({ tipo: 'ok', texto: 'Valores salvos. Já valem para as próximas ofertas.' });
    } catch (err) { setMsg({ tipo: 'erro', texto: mensagemErro(err) }); } finally { setOcupado(false); }
  }

  return (
    <form noValidate className="cartao" onSubmit={salvar}>
      <h2 className="ic-texto"><Tag size={20} />Valores das ofertas</h2>
      <p className="suave">O <strong>valor</strong> já vem preenchido em cada oferta, por botijão. Se não estiver pegando pedido, o atendente pode baixar até o <strong>mínimo</strong>. Deixe o mínimo em branco para não limitar.</p>
      <div className="precos-tabela">
        {TIPOS_BOTIJAO.filter((t) => tipos.includes(t.id)).map((t) => (
          <div key={t.id} className="preco-linha">
            <div className="preco-tipo"><strong>{t.id}</strong><small>{t.kg} kg</small></div>
            <label className="campo campo-reais"><span>Valor</span><i>R$</i>
              <input inputMode="decimal" placeholder="0,00" value={campos[t.id]?.valor || ''} onChange={mudar(t.id, 'valor')} aria-label={`Valor do ${t.id}`} />
            </label>
            <label className="campo campo-reais"><span>Mínimo</span><i>R$</i>
              <input inputMode="decimal" placeholder="sem limite" value={campos[t.id]?.minimo || ''} onChange={mudar(t.id, 'minimo')} aria-label={`Mínimo do ${t.id}`} />
            </label>
          </div>
        ))}
      </div>
      {salvo.P13?.valor != null && <p className="suave mt">Exemplo: 2 botijões P13 começam em {moeda(salvo.P13.valor * 2)}{salvo.P13.minimo != null ? ` e podem baixar até ${moeda(salvo.P13.minimo * 2)}` : ''}.</p>}
      <div className="mt">
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        <button className="btn btn-bloco" disabled={ocupado || !mudou}>{ocupado ? 'Salvando…' : mudou ? 'Salvar valores' : <><Check />Valores salvos</>}</button>
      </div>
    </form>
  );
}
