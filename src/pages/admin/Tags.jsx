import { useEffect, useRef, useState } from 'react';
import Selecao from '../../components/Selecao.jsx';
import { QrCode } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import { Confirmacao } from '../../components/Modal.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { baixarCsv, dataHora, telefoneBonito } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';

const SITE = (import.meta.env.VITE_SITE_URL || 'https://butigas.com.br').replace(/\/$/, '');
const urlTag = (codigo) => `${SITE}/t/${codigo}`;
const ROTULO = { livre: 'Livre', ativa: 'Ativa', bloqueada: 'Bloqueada' };
const SELO = { livre: '', ativa: 'selo-ok', bloqueada: 'selo-erro' };

export default function Tags() {
  const { sb } = useOutletContext();
  const [qtd, setQtd] = useState(100);
  const [nomeLote, setNomeLote] = useState('');
  const [gerados, setGerados] = useState(null);
  const [lista, setLista] = useState(null);
  const [filtro, setFiltro] = useState({ status: '', lote: '', busca: '' });
  const [lotes, setLotes] = useState([]);
  const [erro, setErro] = useState(null);
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [acao, setAcao] = useState(null);

  const vez = useRef(0); // ignora a resposta de um filtro antigo
  async function carregar() {
    const n = ++vez.current;
    try {
      let q = sb.from('tags').select('id, codigo, status, lote, bairro, municipio, nome_cliente, telefone_cliente, ativada_em, trotes, criado_em')
        .order('criado_em', { ascending: false }).limit(500);
      if (filtro.status) q = q.eq('status', filtro.status);
      if (filtro.lote) q = q.eq('lote', filtro.lote);
      if (filtro.busca) q = q.ilike('codigo', `%${filtro.busca.trim().toUpperCase()}%`);
      const { data, error } = await q;
      if (error) throw error;
      if (n !== vez.current) return;
      setLista(data);
      const { data: ls } = await sb.from('tags').select('lote').not('lote', 'is', null).order('criado_em', { ascending: false }).limit(2000);
      setLotes([...new Set((ls || []).map((l) => l.lote))]);
      setErro(null);
    } catch (e) { if (n === vez.current) setErro(e); }
  }
  useEffect(() => { carregar(); }, [filtro]); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['tags'], carregar);

  async function gerar(e) {
    e.preventDefault(); setMsg(null); setOcupado(true);
    try {
      const r = await rpc(sb, 'gerar_tags', { p_quantidade: Number(qtd), p_lote: nomeLote.trim() || null });
      setGerados(r.map((x) => x.codigo));
      setMsg({ tipo: 'ok', texto: `${r.length} códigos gerados. Baixe o CSV para a gráfica.` });
      carregar();
    } catch (err) { setMsg({ tipo: 'erro', texto: mensagemErro(err) }); } finally { setOcupado(false); }
  }

  const csvCodigos = (codigos, nome) => baixarCsv(nome, [['codigo', 'url'], ...codigos.map((c) => [c, urlTag(c)])]);

  async function exportarLote() {
    const { data, error } = await sb.from('tags').select('codigo').eq('lote', filtro.lote).order('codigo').limit(10000);
    if (error) { setMsg({ tipo: 'erro', texto: error.message }); return; }
    csvCodigos(data.map((t) => t.codigo), `tags-${filtro.lote}.csv`);
  }

  async function executar() {
    setOcupado(true);
    try {
      await rpc(sb, 'admin_tag_acao', { p_tag_id: acao.tag.id, p_acao: acao.tipo });
      setMsg({ tipo: 'ok', texto: `Tag ${acao.tag.codigo} atualizada.` });
      setAcao(null); carregar();
    } catch (err) { setMsg({ tipo: 'erro', texto: mensagemErro(err) }); setAcao(null); } finally { setOcupado(false); }
  }

  return (
    <div>
      <div className="cabecalho-pagina"><h1>Tags (ímãs)</h1></div>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <form noValidate className="cartao" onSubmit={gerar}>
        <h2>Gerar lote para a gráfica</h2>
        <div className="filtros">
          <label className="campo"><span>Quantidade</span>
            <input type="number" min="1" max="5000" value={qtd} onChange={(e) => setQtd(e.target.value)} />
          </label>
          <label className="campo"><span>Nome do lote (opcional)</span>
            <input value={nomeLote} onChange={(e) => setNomeLote(e.target.value)} placeholder="Ex.: BH-Savassi-01" />
          </label>
          <button className="btn" disabled={ocupado}>{ocupado ? 'Gerando…' : 'Gerar códigos'}</button>
        </div>
        <p className="suave">Cada código vira a URL {urlTag('CODIGO')}, que a gráfica transforma em QR code.</p>
        {gerados && (
          <button type="button" className="btn btn-ok" onClick={() => csvCodigos(gerados, `tags-${nomeLote || 'novo-lote'}.csv`)}>
            Baixar CSV com {gerados.length} URLs
          </button>
        )}
      </form>

      <h2 className="mt">Tags cadastradas</h2>
      <div className="filtros">
        <label className="campo"><span>Status</span>
          <Selecao value={filtro.status} onChange={(e) => setFiltro({ ...filtro, status: e.target.value })}>
            <option value="">Todos</option>
            {Object.entries(ROTULO).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Selecao>
        </label>
        <label className="campo"><span>Lote</span>
          <Selecao value={filtro.lote} onChange={(e) => setFiltro({ ...filtro, lote: e.target.value })}>
            <option value="">Todos</option>
            {lotes.map((l) => <option key={l}>{l}</option>)}
          </Selecao>
        </label>
        <label className="campo"><span>Código</span>
          <input value={filtro.busca} onChange={(e) => setFiltro({ ...filtro, busca: e.target.value })} />
        </label>
        {filtro.lote && <button type="button" className="btn btn-sec btn-peq" onClick={exportarLote}>Exportar lote em CSV</button>}
      </div>

      {erro && !lista ? <Erro erro={erro} onTentar={carregar} /> : !lista ? <Carregando /> : lista.length === 0 ? (
        <Vazio icone={QrCode} titulo="Nenhuma tag encontrada" />
      ) : (
        <div className="tabela-rolagem">
          <table className="tabela">
            <thead><tr><th>Código</th><th>Status</th><th>Lote</th><th>Local</th><th>Cliente</th><th>Trotes</th><th>Ações</th></tr></thead>
            <tbody>
              {lista.map((t) => (
                <tr key={t.id}>
                  <td><a href={urlTag(t.codigo)} target="_blank" rel="noreferrer"><strong>{t.codigo}</strong></a></td>
                  <td><span className={`selo ${SELO[t.status]}`}>{ROTULO[t.status]}</span></td>
                  <td><small>{t.lote}</small></td>
                  <td>{t.bairro ? `${t.bairro} · ${t.municipio}` : '—'}</td>
                  <td>{t.nome_cliente || (t.telefone_cliente ? telefoneBonito(t.telefone_cliente) : '—')}<br /><small className="suave">{t.ativada_em && `ativada ${dataHora(t.ativada_em)}`}</small></td>
                  <td>{t.trotes}</td>
                  <td>
                    <div className="acoes-linha">
                      {t.status !== 'bloqueada'
                        ? <button type="button" className="btn btn-perigo" onClick={() => setAcao({ tag: t, tipo: 'bloquear' })}>Bloquear</button>
                        : <button type="button" className="btn btn-sec" onClick={() => setAcao({ tag: t, tipo: 'desbloquear' })}>Desbloquear</button>}
                      {t.status !== 'livre' && <button type="button" className="btn btn-sec" onClick={() => setAcao({ tag: t, tipo: 'resetar' })}>Liberar para reuso</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Confirmacao aberto={Boolean(acao)} titulo={acao && `${{ bloquear: 'Bloquear', desbloquear: 'Desbloquear', resetar: 'Liberar' }[acao.tipo]} a tag ${acao.tag.codigo}?`}
        perigo={acao?.tipo !== 'desbloquear'} ocupado={ocupado} onSim={executar} onNao={() => setAcao(null)}>
        {acao?.tipo === 'resetar' && 'Apaga o endereço e o vínculo com o cliente. O ímã poderá ser ativado de novo.'}
        {acao?.tipo === 'bloquear' && 'O ímã não poderá mais fazer pedidos.'}
        {acao?.tipo === 'desbloquear' && 'Os trotes serão zerados.'}
      </Confirmacao>
    </div>
  );
}
