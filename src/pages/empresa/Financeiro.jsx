import { useEffect, useState } from 'react';
import { Check, Copy, ReceiptText } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { dataCurta, moeda } from '../../lib/formatar.js';
import { contar } from '../../lib/botijoes.js';

const SELO = { aberta: ['A pagar', 'selo-alerta'], vencida: ['Vencida', 'selo-erro'], paga: ['Paga', 'selo-ok'] };

export default function Financeiro() {
  const { sb } = useOutletContext();
  const [d, setD] = useState(null);
  const [erro, setErro] = useState(null);
  const [copiado, setCopiado] = useState(false);
  const carregar = () => rpc(sb, 'financeiro_revenda').then((r) => { setD(r); setErro(null); }).catch(setErro);
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['faturas', 'lancamentos', 'revendas', 'config'], carregar);

  if (erro && !d) return <Erro erro={erro} onTentar={carregar} />;
  if (!d) return <Carregando />;
  const devedor = Number(d.nao_faturado) + Number(d.em_aberto);
  const uso = Math.min(100, (100 * devedor) / Math.max(1, Number(d.limite_credito)));

  async function copiarPix() {
    try { await navigator.clipboard.writeText(d.chave_pix); setCopiado(true); setTimeout(() => setCopiado(false), 2500); } catch { /* */ }
  }

  return (
    <div className="pilha">
      <h1>Financeiro</h1>
      {d.bloqueada_financeiro && <Aviso tipo="erro">Sua revenda está bloqueada: não recebe pedidos novos até o pagamento ser confirmado.</Aviso>}
      <div className="comparacao">
        <div className="metrica"><div className="n">{moeda(d.semana_valor)}</div><div className="r">Esta semana · {contar(d.semana_botijoes)}</div></div>
        <div className="metrica"><div className="n">{moeda(d.nao_faturado)}</div><div className="r">Fatura em aberto</div></div>
        <div className="metrica"><div className="n">{moeda(d.em_aberto)}</div><div className="r">Faturas a pagar</div></div>
        <div className="metrica">
          <div className="n">{moeda(d.limite_credito)}</div><div className="r">Limite de crédito · usado {moeda(devedor)}</div>
          <div className={`barra mt ${uso >= 90 ? 'barra-alerta' : ''}`}><div style={{ width: `${uso}%` }} /></div>
        </div>
      </div>
      <div className="colunas">
        <div className="cartao">
          <h2>Como pagar</h2>
          {d.comissao_percentual != null && (
            <p>Comissão do Butigás: <strong>{String(Number(d.comissao_percentual)).replace('.', ',')}%</strong> do valor de cada entrega.</p>
          )}
          <p>A fatura fecha toda segunda-feira e vence em 3 dias. Depois de {d.carencia_dias} dias de atraso, os pedidos novos são pausados.</p>
          {d.chave_pix ? (
            <>
              <p className="suave">Chave Pix ({d.nome_recebedor_pix}):</p>
              <div className="pix">{d.chave_pix}</div>
              <button type="button" className="btn btn-sec btn-bloco mt" onClick={copiarPix}>{copiado ? <><Check />Copiado</> : <><Copy />Copiar chave Pix</>}</button>
            </>
          ) : <p className="suave">A chave Pix será informada pelo Butigás.</p>}
          <p className="suave mt">O pagamento é pelo Mercado Pago e a confirmação é na hora: não precisa enviar comprovante.</p>
        </div>
        <div className="cartao">
          <h2>Faturas</h2>
          {d.faturas.length === 0 ? <Vazio icone={ReceiptText} titulo="Nenhuma fatura ainda" /> : (
            <div className="tabela-rolagem">
              <table className="tabela">
                <thead><tr><th>Semana</th><th>Valor</th><th>Vence</th><th>Status</th></tr></thead>
                <tbody>
                  {d.faturas.map((f) => (
                    <tr key={f.id}>
                      <td>{dataCurta(f.periodo_inicio)} a {dataCurta(f.periodo_fim)}</td>
                      <td><strong>{moeda(f.valor_total)}</strong></td>
                      <td>{dataCurta(f.vencimento)}</td>
                      <td><span className={`selo ${SELO[f.status][1]}`}>{SELO[f.status][0]}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
