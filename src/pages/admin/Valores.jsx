import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import Botijao from '../../components/Botijao.jsx';
import { Aviso, Carregando, Erro } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo, useRascunho } from '../../lib/aoVivo.js';
import { TIPOS_BOTIJAO } from '../../lib/botijoes.js';
import { mensagemErro } from '../../lib/erros.js';

const emTexto = (valores) => Object.fromEntries(TIPOS_BOTIJAO.map((t) => [t.id, Number(valores?.[t.id] ?? 0).toFixed(2).replace('.', ',')]));
const emNumero = (texto) => (/^\d{1,3}(,\d{1,2})?$/.test(texto) ? Number(texto.replace(',', '.')) : null);

// /admin/valores — quanto o Butigás cobra da revenda por botijão entregue, em cada tipo
export default function Valores() {
  const { sb } = useOutletContext();
  const [salvos, setSalvos] = useState(null);
  const [erro, setErro] = useState(null);
  async function carregar() {
    try { setSalvos(await rpc(sb, 'admin_valores_entrega')); setErro(null); } catch (e) { setErro(e); }
  }
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['config'], carregar);

  return (
    <div>
      <div className="cabecalho-pagina"><h1>Valores por entrega</h1></div>
      {salvos ? <Formulario sb={sb} salvos={salvos} onSalvo={setSalvos} /> : erro ? <Erro erro={erro} onTentar={carregar} /> : <Carregando />}
    </div>
  );
}

function Formulario({ sb, salvos, onSalvo }) {
  const [valores, setValores] = useRascunho(emTexto(salvos));
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const numeros = Object.fromEntries(TIPOS_BOTIJAO.map((t) => [t.id, emNumero(valores[t.id])]));
  const valido = Object.values(numeros).every((n) => n !== null);
  const mudou = TIPOS_BOTIJAO.some((t) => numeros[t.id] !== Number(salvos[t.id]));

  async function salvar(e) {
    e.preventDefault(); setOcupado(true); setMsg(null);
    try {
      const r = await rpc(sb, 'admin_definir_valores_entrega', { p_valores: numeros });
      onSalvo(r); setValores(emTexto(r));
      setMsg({ tipo: 'ok', texto: 'Valores salvos. Já valem para as próximas entregas confirmadas.' });
    } catch (err) { setMsg({ tipo: 'erro', texto: mensagemErro(err) }); } finally { setOcupado(false); }
  }

  return (
    <form noValidate className="cartao" onSubmit={salvar}>
      <p className="suave">Quanto o Butigás cobra da revenda por botijão entregue. A cobrança entra na fatura da semana quando a entrega é confirmada; o que já foi entregue não muda.</p>
      <div className="valores">
        {TIPOS_BOTIJAO.map((t) => (
          <label key={t.id} className="valor-tipo">
            <Botijao tipo={t.id} altura={64} />
            <span className="valor-nome"><strong>{t.id} · {t.kg} kg</strong><small className="suave">{t.uso}</small></span>
            <span className="valor-campo"><span aria-hidden="true">R$</span>
              <input inputMode="decimal" autoComplete="off" aria-label={`Valor por ${t.id} entregue, em reais`} aria-invalid={numeros[t.id] === null}
                value={valores[t.id]} onFocus={(e) => e.target.select()}
                onChange={(e) => { setMsg(null); setValores((v) => ({ ...v, [t.id]: e.target.value.replace('.', ',').replace(/[^\d,]/g, '') })); }} />
            </span>
          </label>
        ))}
      </div>
      {!valido && <Aviso tipo="alerta">Use valores de 0 a 999,99. Exemplo: 2,50.</Aviso>}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <button className="btn btn-bloco btn-gigante" disabled={ocupado || !valido || !mudou}>
        {ocupado ? 'Salvando…' : mudou ? 'Salvar valores' : <><Check />Valores salvos</>}
      </button>
    </form>
  );
}
