import { useState } from 'react';
import { Check, HeartHandshake } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import TiposBotijao from '../../components/TiposBotijao.jsx';
import { Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useRascunho } from '../../lib/aoVivo.js';
import { TIPOS_BOTIJAO } from '../../lib/botijoes.js';
import { mensagemErro } from '../../lib/erros.js';
import { moeda } from '../../lib/formatar.js';

const TODOS = TIPOS_BOTIJAO.map((t) => t.id);
const paraTexto = (n) => (n == null ? '' : Number(n).toFixed(2).replace('.', ','));
const paraNumero = (s) => { const v = String(s || '').trim(); return v ? Number(v.replace(/\./g, '').replace(',', '.')) : null; };
const iguais = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// /empresa/botijoes — o dono marca os tipos que vende e o valor de cada um.
// O app monta as opções dos clientes com esses valores, só nos pedidos que o depósito atende inteiros.
export default function Botijoes() {
  const { sb, perfil, recarregarPerfil } = useOutletContext();
  const salvos = perfil.revenda.tipos_botijao; // nulo: ainda não escolheu e recebe todos
  const precos = perfil.revenda.precos || {};
  const camposSalvos = Object.fromEntries(TODOS.map((id) => [id, { valor: paraTexto(precos[id]?.valor), minimo: paraTexto(precos[id]?.minimo), desconto: paraTexto(precos[id]?.desconto) }]));
  const [tipos, setTipos] = useRascunho(salvos || TODOS);
  const [campos, setCampos] = useRascunho(camposSalvos);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const mudouTipos = !salvos || salvos.length !== tipos.length || tipos.some((t) => !salvos.includes(t));
  const mudouValores = TODOS.some((id) => tipos.includes(id) && !iguais(campos[id], camposSalvos[id]));
  const mudou = mudouTipos || mudouValores;

  function alternar(id) {
    setMsg(null);
    setTipos((l) => (l.includes(id) ? l.filter((t) => t !== id) : [...l, id]));
  }
  const mudar = (id, k) => (e) => { setMsg(null); const v = e.target.value.replace(/[^\d,.]/g, ''); setCampos((c) => ({ ...c, [id]: { ...c[id], [k]: v } })); };

  async function salvar() {
    setMsg(null);
    const envio = {};
    for (const id of tipos) {
      const valor = paraNumero(campos[id]?.valor); const minimo = paraNumero(campos[id]?.minimo); const desconto = paraNumero(campos[id]?.desconto);
      if ((valor != null && !(valor > 0)) || (minimo != null && !(minimo > 0))) { setMsg({ tipo: 'erro', texto: `Confira os valores do ${id}.` }); return; }
      if (valor != null && minimo != null && minimo > valor) { setMsg({ tipo: 'erro', texto: `No ${id}, o mínimo não pode passar do valor.` }); return; }
      if (desconto != null && !(desconto >= 0)) { setMsg({ tipo: 'erro', texto: `Confira o desconto do ${id}.` }); return; }
      if (desconto > 0 && (valor == null || desconto >= valor)) { setMsg({ tipo: 'erro', texto: `No ${id}, o desconto precisa ser menor que o valor.` }); return; }
      if (valor != null || minimo != null) envio[id] = { valor, minimo, desconto: desconto > 0 ? desconto : null };
    }
    setOcupado(true);
    try {
      if (mudouTipos) await rpc(sb, 'definir_tipos_botijao', { p_tipos: tipos });
      await rpc(sb, 'definir_precos', { p_precos: envio });
      await recarregarPerfil();
      setMsg({ tipo: 'ok', texto: 'Salvo. Já vale para as opções dos próximos pedidos.' });
    } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); } finally { setOcupado(false); }
  }

  const ex = precos.P13?.valor != null && tipos.includes('P13') ? precos.P13 : null;
  return (
    <div>
      <h1>Produtos e valores</h1>
      <div className="cartao">
        {!salvos && <Aviso>Você ainda não escolheu os tipos, por isso recebe pedidos de todos. Desmarque os que não vende e salve.</Aviso>}
        <p className="suave">Marque o que você vende, gás e água, e o <strong>valor</strong> de cada um. O app usa esses valores para colocar o seu depósito nas opções dos clientes, junto com a distância e o tempo médio de entrega. Item sem valor não entra nas opções.</p>
        <TiposBotijao emLinhas marcados={tipos} onAlternar={alternar} rodape={(t) => (
          <>
            <label className="campo campo-reais"><span>Valor</span><i>R$</i>
              <input inputMode="decimal" placeholder="0,00" value={campos[t.id]?.valor || ''} onChange={mudar(t.id, 'valor')} aria-label={`Valor do ${t.id}`} />
            </label>
            <label className="campo campo-reais campo-desconto"><span>Desconto para cliente fiel</span><i>R$</i>
              <input inputMode="decimal" placeholder="0,00" value={campos[t.id]?.desconto || ''} onChange={mudar(t.id, 'desconto')} aria-label={`Desconto de cliente fiel do ${t.id}`} />
            </label>
          </>
        )} />
        <div className="fiel-explica mt"><HeartHandshake size={20} aria-hidden="true" /><p><strong>Desconto para cliente fiel:</strong> quem já recebeu um pedido seu vê a sua opção com esse desconto em cada unidade, com o selo <em>Desconto de cliente fiel</em>. O desconto é seu, e a comissão do Butigás é calculada sobre o valor com desconto. Deixe em branco para não dar desconto.</p></div>
        {ex && <p className="suave mt">Exemplo: num pedido de 2 botijões P13, o cliente vê {moeda(ex.valor * 2)} na sua opção{ex.desconto ? <>, e o cliente fiel vê {moeda((ex.valor - ex.desconto) * 2)}</> : null}.</p>}
        <div className="mt">
          {!tipos.length && <Aviso tipo="alerta">Marque pelo menos um tipo. Para parar de receber pedidos, feche os dias em Horários.</Aviso>}
          {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
          <button type="button" className="btn btn-bloco btn-gigante" disabled={ocupado || !mudou || !tipos.length} onClick={salvar}>
            {ocupado ? 'Salvando…' : mudou ? 'Salvar' : <><Check />Tudo salvo</>}
          </button>
        </div>
      </div>
    </div>
  );
}
