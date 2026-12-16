import { useEffect, useMemo, useState } from 'react';
import { ReceiptText } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import Modal, { Confirmacao } from '../../components/Modal.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { dataCurta, dataHora, moeda } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';
import { contar } from '../../lib/botijoes.js';

const SELO = { aberta: 'selo-alerta', vencida: 'selo-erro', paga: 'selo-ok' };
const ROTULO = { aberta: 'Aguardando pagamento', vencida: 'Vencida', paga: 'Paga' };

export default function Faturas() {
  const { sb } = useOutletContext();
  const [lista, setLista] = useState(null);
  const [construindo, setConstruindo] = useState([]); // semana atual, ainda somando
  const [erroConstr, setErroConstr] = useState(null);
  const [erro, setErro] = useState(null);
  const [status, setStatus] = useState('construcao');
  const [msg, setMsg] = useState(null);
  const [pagando, setPagando] = useState(null);
  const [gateway, setGateway] = useState('');
  const [fechar, setFechar] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  async function carregar() {
    try { setLista(await rpc(sb, 'admin_faturas')); setErro(null); } catch (e) { setErro(e); }
    try { setConstruindo(await rpc(sb, 'admin_faturas_em_construcao')); setErroConstr(null); } catch (e) { setErroConstr(e); }
  }
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['faturas', 'lancamentos', 'revendas'], carregar, { minimo: 10000 });

  const filtradas = useMemo(() => (lista || []).filter((f) =>
    status === 'todas' || (status === 'pendentes' ? f.status !== 'paga' : f.status === status)), [lista, status]);
  const totalAberto = (lista || []).filter((f) => f.status !== 'paga').reduce((s, f) => s + Number(f.valor_total), 0);
  const totalConstr = construindo.reduce((s, f) => s + Number(f.valor_total), 0);
  const totalVencido = (lista || []).filter((f) => f.status === 'vencida').reduce((s, f) => s + Number(f.valor_total), 0);

  async function confirmarPagamento() {
    setOcupado(true);
    try {
      const r = await rpc(sb, 'admin_marcar_fatura_paga', { p_fatura_id: pagando.id, p_gateway_id: gateway.trim() || null });
      setMsg({ tipo: 'ok', texto: r.bloqueada_financeiro ? 'Fatura paga, mas o depósito continua bloqueado (há outra pendência ou o limite está estourado).' : 'Fatura paga. Depósito desbloqueado.' });
      setPagando(null); setGateway(''); carregar();
    } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); } finally { setOcupado(false); }
  }

  async function fecharSemana() {
    setOcupado(true);
    try {
      const r = await rpc(sb, 'admin_fechar_semana');
      setMsg({ tipo: 'ok', texto: `${r.faturas} fatura(s) criada(s) ou atualizada(s). ${r.bloqueadas} depósito(s) bloqueado(s).` });
      setFechar(false); carregar();
    } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); setFechar(false); } finally { setOcupado(false); }
  }

  if (erro && !lista) return <Erro erro={erro} onTentar={carregar} />;
  if (!lista) return <Carregando />;

  return (
    <div>
      <div className="linha-entre cabecalho-pagina">
        <h1>Faturas</h1>
        <button type="button" className="btn btn-sec btn-peq" onClick={() => setFechar(true)}>Fechar semana anterior agora</button>
      </div>
      <div className="indicadores">
        <div className="indicador"><div className="n">{moeda(totalConstr)}</div><div className="r">Em aberto</div></div>
        <div className="indicador"><div className="n">{moeda(totalAberto)}</div><div className="r">A receber</div></div>
        <div className="indicador"><div className="n">{moeda(totalVencido)}</div><div className="r">Vencido</div></div>
        <div className="indicador"><div className="n">{new Set(lista.filter((f) => f.bloqueada_financeiro).map((f) => f.revenda_id)).size}</div><div className="r">Depósitos bloqueados</div></div>
      </div>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <div className="abas">
        {[['construcao', `Em aberto (${construindo.length})`], ['pendentes', 'A receber'], ['vencida', 'Vencidas'], ['paga', 'Pagas'], ['todas', 'Todas']].map(([v, l]) => (
          <button type="button" key={v} className={status === v ? 'ativo' : ''} onClick={() => setStatus(v)}>{l}</button>
        ))}
      </div>
      {status === 'construcao' ? <EmConstrucao lista={construindo} erro={erroConstr} onTentar={carregar} /> : filtradas.length === 0 ? <Vazio icone={ReceiptText} titulo="Nenhuma fatura aqui" /> : (
        <div className="tabela-rolagem">
          <table className="tabela">
            <thead><tr><th>Depósito</th><th>Período</th><th>Valor</th><th>Vencimento</th><th>Status</th><th>Ações</th></tr></thead>
            <tbody>
              {filtradas.map((f) => (
                <tr key={f.id}>
                  <td>{f.revenda_nome}{f.bloqueada_financeiro && <><br /><span className="selo selo-erro">Depósito bloqueado</span></>}</td>
                  <td>{dataCurta(f.periodo_inicio)} a {dataCurta(f.periodo_fim)}</td>
                  <td><strong>{moeda(f.valor_total)}</strong></td>
                  <td>{dataCurta(f.vencimento)}</td>
                  <td><span className={`selo ${SELO[f.status]}`}>{ROTULO[f.status]}</span>
                    {f.paga_em && <><br /><small>{dataHora(f.paga_em)}</small></>}
                    {f.cobranca_gateway_id && <><br /><small>{f.cobranca_gateway_id}</small></>}
                  </td>
                  <td>{f.status !== 'paga' && <button type="button" className="btn btn-ok btn-peq" onClick={() => setPagando(f)}>Marcar como paga</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal aberto={Boolean(pagando)} onFechar={() => setPagando(null)} titulo="Marcar fatura como paga">
        {pagando && <p>{pagando.revenda_nome} · {moeda(pagando.valor_total)} · vence {dataCurta(pagando.vencimento)}</p>}
        <label className="campo"><span>ID da cobrança no gateway (opcional)</span>
          <input value={gateway} onChange={(e) => setGateway(e.target.value)} placeholder="Ex.: id do pagamento no Mercado Pago" />
        </label>
        <div className="pilha">
          <button type="button" className="btn btn-ok btn-bloco" disabled={ocupado} onClick={confirmarPagamento}>{ocupado ? 'Salvando…' : 'Confirmar pagamento'}</button>
          <button type="button" className="btn btn-sec btn-bloco" onClick={() => setPagando(null)}>Voltar</button>
        </div>
      </Modal>
      <Confirmacao aberto={fechar} titulo="Fechar a semana anterior agora?" ocupado={ocupado} onSim={fecharSemana} onNao={() => setFechar(false)}>
        O pg_cron já faz isso toda segunda às 03:00. Use só se precisar adiantar. Também marca vencidas e recalcula bloqueios.
      </Confirmacao>
    </div>
  );
}

// Entregas que ainda não viraram fatura: atualiza sozinha a cada entrega confirmada
function EmConstrucao({ lista, erro, onTentar }) {
  if (erro) return <Erro erro={erro} onTentar={onTentar} />;
  if (!lista.length) return <Vazio icone={ReceiptText} titulo="Nenhuma fatura em aberto">Cada entrega confirmada começa ou aumenta a fatura da semana do depósito.</Vazio>;
  return (
    <div className="tabela-rolagem">
      <table className="tabela">
        <thead><tr><th>Depósito</th><th>Período</th><th>Entregas</th><th>Valor até agora</th><th>Última entrega</th><th>Status</th></tr></thead>
        <tbody>
          {lista.map((f) => (
            <tr key={f.revenda_id + f.fechada}>
              <td>{f.revenda_nome}{f.bloqueada_financeiro && <><br /><span className="selo selo-erro">Depósito bloqueado</span></>}</td>
              <td>{dataCurta(f.periodo_inicio)} a {dataCurta(f.periodo_fim)}</td>
              <td>{f.entregas}<br /><small className="suave">{contar(f.botijoes)}</small></td>
              <td><strong>{moeda(f.valor_total)}</strong></td>
              <td>{dataHora(f.ultima_entrega)}</td>
              <td>{f.fechada
                ? <><span className="selo selo-alerta">Semana encerrada</span><br /><small className="suave">falta fechar a fatura</small></>
                : <><span className="selo selo-info">Em aberto</span><br /><small className="suave">fecha em {dataCurta(f.fecha_em)}</small></>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
