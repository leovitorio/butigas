import { useEffect, useState } from 'react';
import { Check, Percent } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Aviso, Carregando, Erro } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo, useRascunho } from '../../lib/aoVivo.js';
import { moeda } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';

const emTexto = (n) => String(Number(n ?? 0)).replace('.', ',');
const emNumero = (texto) => {
  if (!/^\d{1,2}(,\d{1,2})?$/.test(texto)) return null;
  const n = Number(texto.replace(',', '.'));
  return n <= 30 ? n : null;
};

// /admin/valores — a comissão do Butigás: uma porcentagem do valor de cada entrega
export default function Valores() {
  const { sb } = useOutletContext();
  const [salvo, setSalvo] = useState(null);
  const [erro, setErro] = useState(null);
  async function carregar() {
    try { setSalvo((await rpc(sb, 'admin_comissao')).percentual); setErro(null); } catch (e) { setErro(e); }
  }
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['config'], carregar);

  return (
    <div>
      <div className="cabecalho-pagina"><h1>Comissão</h1></div>
      {salvo != null ? <Formulario sb={sb} salvo={Number(salvo)} onSalvo={setSalvo} /> : erro ? <Erro erro={erro} onTentar={carregar} /> : <Carregando />}
    </div>
  );
}

function Formulario({ sb, salvo, onSalvo }) {
  const [texto, setTexto] = useRascunho(emTexto(salvo));
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const pct = emNumero(texto);
  const mudou = pct !== null && pct !== salvo;

  async function salvar(e) {
    e.preventDefault(); setOcupado(true); setMsg(null);
    try {
      const r = await rpc(sb, 'admin_definir_comissao', { p_percentual: pct });
      onSalvo(Number(r.percentual)); setTexto(emTexto(r.percentual));
      setMsg({ tipo: 'ok', texto: 'Comissão salva. Já vale para as próximas entregas confirmadas.' });
    } catch (err) { setMsg({ tipo: 'erro', texto: mensagemErro(err) }); } finally { setOcupado(false); }
  }

  return (
    <form noValidate className="cartao" onSubmit={salvar}>
      <p className="suave">Quanto o Butigás cobra do depósito sobre o valor de cada entrega, para todos os itens (gás e água). A cobrança entra na fatura da semana quando a entrega é confirmada; o que já foi entregue não muda.</p>
      <label className="comissao-campo">
        <span className="comissao-icone" aria-hidden="true"><Percent size={26} /></span>
        <span className="valor-nome"><strong>Comissão por entrega</strong><small className="suave">De 0 a 30%</small></span>
        <span className="valor-campo">
          <input inputMode="decimal" autoComplete="off" aria-label="Comissão, em porcentagem" aria-invalid={pct === null}
            value={texto} onFocus={(e) => e.target.select()}
            onChange={(e) => { setMsg(null); setTexto(e.target.value.replace('.', ',').replace(/[^\d,]/g, '')); }} />
          <span aria-hidden="true">%</span>
        </span>
      </label>
      {pct !== null && (
        <p className="comissao-exemplo">Exemplo: num pedido de {moeda(120)}, o depósito paga <strong>{moeda(Math.round(120 * pct) / 100)}</strong>.</p>
      )}
      {pct === null && <Aviso tipo="alerta">Use um valor de 0 a 30, com até 2 casas. Exemplo: 1 ou 2,5.</Aviso>}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <button className="btn btn-bloco btn-gigante" disabled={ocupado || !mudou}>
        {ocupado ? 'Salvando…' : mudou ? 'Salvar comissão' : <><Check />Comissão salva</>}
      </button>
    </form>
  );
}
