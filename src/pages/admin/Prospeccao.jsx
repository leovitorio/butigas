import { useEffect, useMemo, useRef, useState } from 'react';
import Selecao from '../../components/Selecao.jsx';
import { BadgeCheck, FlaskConical, KeyRound, MapPin, MessageCircle, Phone, Plus, StickyNote, Store, Trash2 } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import Modal, { Confirmacao } from '../../components/Modal.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { baixarCsv, cnpjBonito, dataCurta, soDigitos, telefoneBonito } from '../../lib/formatar.js';
import MapaProspects from './MapaProspects.jsx';
import ConverterProspect from './ConverterProspect.jsx';
import NovaEmpresa from './NovaEmpresa.jsx';
import RevendaTeste, { erroRevenda } from './RevendaTeste.jsx';
import {
  STATUS, corStatus, geocodificarProspect, abrirWhatsAppCom, mensagemCodigo, mensagemConvite, nomeProspect,
  rotuloStatus, telefoneInternacional,
} from './prospects-comum.js';

const FILTROS_INICIAIS = {
  regiao: 'BH', municipio: '', bairro: '', status: '', telefone: '', inativos: false, busca: '',
};
const VISITADOS = ['visitado', 'interessado', 'recusou', 'cadastrado'];
const normal = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export default function Prospeccao() {
  const { sb } = useOutletContext();
  const [lista, setLista] = useState(null);
  const [indicadores, setIndicadores] = useState(null);
  const [erro, setErro] = useState(null);
  const [f, setF] = useState(FILTROS_INICIAIS);
  const [aba, setAba] = useState('tabela');
  const [aberto, setAberto] = useState(null);
  const [convertendo, setConvertendo] = useState(null);
  const [criando, setCriando] = useState(false);
  const [criandoTeste, setCriandoTeste] = useState(false);
  const [excluindo, setExcluindo] = useState(null);
  const [apagando, setApagando] = useState(false);
  const [lote, setLote] = useState(null); // { feitos, total, achados }
  const cancelarLote = useRef(false);
  const [msg, setMsg] = useState(null);

  async function carregar() {
    try {
      const todos = [];
      for (let de = 0; ; de += 1000) {
        const { data, error } = await sb.from('prospects').select('*')
          .order('municipio').order('bairro').range(de, de + 999);
        if (error) throw error;
        todos.push(...data);
        if (data.length < 1000) break;
      }
      setLista((l) => (l && JSON.stringify(l) === JSON.stringify(todos) ? l : todos)); // nada mudou: não redesenha
      setAberto((a) => { const novo = a && todos.find((p) => p.id === a.id); return novo ? { ...novo, _descartar: a._descartar } : a; });
      setErro(null);
      setIndicadores(await rpc(sb, 'indicadores_prospeccao'));
    } catch (e) { setErro(e); }
  }
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Durante a localização em lote a lista já é atualizada linha a linha
  useAoVivo(sb, ['prospects', 'revendas'], carregar, { ativo: !lote, reserva: 60000 });

  const mudar = (campo) => (e) => setF((x) => ({ ...x, [campo]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const daRegiao = useMemo(() => (lista || []).filter((p) => !f.regiao || p.regiao === f.regiao), [lista, f.regiao]);
  const municipios = useMemo(() => [...new Set(daRegiao.map((p) => p.municipio))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [daRegiao]);
  const bairros = useMemo(() => [...new Set(daRegiao.filter((p) => !f.municipio || p.municipio === f.municipio)
    .map((p) => p.bairro).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [daRegiao, f.municipio]);

  const filtrados = useMemo(() => {
    const busca = normal(f.busca);
    const buscaDig = soDigitos(f.busca);
    return daRegiao.filter((p) => {
      if (!f.inativos && !p.ativo_receita) return false;
      if (f.municipio && p.municipio !== f.municipio) return false;
      if (f.bairro && p.bairro !== f.bairro) return false;
      if (f.status && p.status_prospeccao !== f.status) return false;
      const temTel = Boolean(p.telefone1 || p.telefone2);
      if (f.telefone === 'sim' && !temTel) return false;
      if (f.telefone === 'nao' && temTel) return false;
      if (busca) {
        const alvo = normal(`${p.nome_fantasia} ${p.razao_social}`);
        if (!alvo.includes(busca) && !(buscaDig.length >= 4 && `${p.cnpj || ''} ${p.telefone1 || ''} ${p.telefone2 || ''}`.includes(buscaDig))) return false;
      }
      return true;
    });
  }, [daRegiao, f]);

  async function atualizar(p, campos) {
    const { data, error } = await sb.from('prospects').update(campos).eq('id', p.id).select().single();
    if (error) throw error;
    setLista((l) => l.map((x) => (x.id === p.id ? data : x)));
    setAberto((a) => (a && a.id === p.id ? data : a));
    return data;
  }

  async function mudarStatus(p, status, motivo) {
    setMsg(null);
    try {
      const campos = { status_prospeccao: status };
      if (VISITADOS.includes(status) && !p.visitado_em) campos.visitado_em = new Date().toISOString();
      if (status === 'descartado') campos.motivo_descarte = motivo || p.motivo_descarte;
      await atualizar(p, campos);
      setIndicadores(await rpc(sb, 'indicadores_prospeccao'));
    } catch (e) { setMsg({ tipo: 'erro', texto: e.message }); }
  }

  // Convite: libera o número no banco e abre a conversa com a mensagem pronta.
  // Com código: a mensagem já leva o código de validação para a empresa entrar.
  async function convidar(p, comCodigo = false) {
    setMsg(null);
    try {
      await abrirWhatsAppCom(async () => {
        const r = await rpc(sb, comCodigo ? 'admin_codigo_prospect' : 'admin_convidar_prospect', { p_prospect_id: p.id });
        return { telefone: r.telefone, texto: comCodigo ? mensagemCodigo(nomeProspect(p), r.telefone, r.codigo) : mensagemConvite(p) };
      });
      const convidado_em = new Date().toISOString();
      setLista((l) => l.map((x) => (x.id === p.id ? { ...x, convidado_em } : x)));
      setMsg({ tipo: 'ok', texto: comCodigo
        ? `Código da ${nomeProspect(p)} pronto. Envie a mensagem no WhatsApp: ele vale até a empresa pedir outro.`
        : `Convite da ${nomeProspect(p)} pronto. Envie a mensagem no WhatsApp e depois mande o código pelo ícone da chave.` });
    } catch (e) { setMsg({ tipo: 'erro', texto: erroRevenda(e) }); }
  }

  async function excluir() {
    const p = excluindo;
    setApagando(true); setMsg(null);
    try {
      const { data, error } = await sb.from('prospects').delete().eq('id', p.id).select('id');
      if (error) throw error;
      if (!data.length) throw new Error('Não foi possível excluir. Atualize a página e tente de novo.');
      setLista((l) => l.filter((x) => x.id !== p.id));
      setMsg({ tipo: 'ok', texto: `${nomeProspect(p)} foi excluída da lista.` });
      setIndicadores(await rpc(sb, 'indicadores_prospeccao'));
    } catch (e) { setMsg({ tipo: 'erro', texto: e.message }); } finally { setApagando(false); setExcluindo(null); }
  }

  async function localizar(p) {
    setMsg(null);
    try {
      const r = await geocodificarProspect(p);
      if (!r) { setMsg({ tipo: 'alerta', texto: `Não encontrei “${nomeProspect(p)}” no mapa.` }); return; }
      await atualizar(p, { lat: r.lat, lng: r.lng, geocodificado_em: new Date().toISOString() });
      setMsg({ tipo: 'ok', texto: `${nomeProspect(p)} localizado.` });
    } catch (e) { setMsg({ tipo: 'erro', texto: e.message }); }
  }

  async function localizarEmLote() {
    const fila = filtrados.filter((p) => p.lat == null && !p.geocodificado_em);
    if (!fila.length) { setMsg({ tipo: 'info', texto: 'Todos os prospects filtrados já foram localizados (ou tentados).' }); return; }
    cancelarLote.current = false;
    let achados = 0;
    setLote({ feitos: 0, total: fila.length, achados });
    for (let i = 0; i < fila.length && !cancelarLote.current; i++) {
      const p = fila[i];
      try {
        const r = await geocodificarProspect(p);
        // geocodificado_em marca a tentativa, para não repetir quem não foi achado
        await atualizar(p, r ? { lat: r.lat, lng: r.lng, geocodificado_em: new Date().toISOString() }
          : { geocodificado_em: new Date().toISOString() });
        if (r) achados++;
      } catch { /* segue para o próximo */ }
      setLote({ feitos: i + 1, total: fila.length, achados });
    }
    setLote(null);
    setMsg({ tipo: 'ok', texto: `Localização em lote concluída: ${achados} encontrados.` });
  }

  function exportar() {
    const cab = ['CNPJ', 'Razão social', 'Nome fantasia', 'CNAE', 'Região', 'Município', 'Bairro', 'Endereço', 'CEP',
      'Telefone 1', 'Telefone 2', 'E-mail', 'Início atividade', 'Status', 'Observações', 'Registro ANP', 'Latitude', 'Longitude'];
    baixarCsv(`prospects-${f.regiao || 'todas'}-${new Date().toISOString().slice(0, 10)}.csv`, [cab, ...filtrados.map((p) => [
      cnpjBonito(p.cnpj), p.razao_social, p.nome_fantasia, p.cnae_origem, p.regiao, p.municipio, p.bairro, p.endereco, p.cep,
      p.telefone1, p.telefone2, p.email, p.data_inicio_atividade, rotuloStatus(p.status_prospeccao), p.observacoes,
      p.registro_anp, p.lat, p.lng,
    ])]);
  }

  if (erro && !lista) return <Erro erro={erro} onTentar={carregar} />;
  if (!lista) return <Carregando texto="Carregando prospects…" />;

  const reg = indicadores?.por_regiao?.find((r) => r.regiao === f.regiao);
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '—');
  const cobertura = (indicadores?.cobertura_bairros || []).filter((b) => !f.regiao || b.regiao === f.regiao);
  const aptos = cobertura.filter((b) => b.apto_imas).length;

  return (
    <div>
      <div className="linha-entre cabecalho-pagina">
        <h1>Prospecção</h1>
        <div className="linha">
          <button type="button" className="btn btn-peq" onClick={() => { setMsg(null); setCriando(true); }}><Plus size={18} />Nova empresa</button>
          <button type="button" className="btn btn-sec btn-peq" onClick={() => { setMsg(null); setCriandoTeste(true); }}><FlaskConical size={18} />Nova revenda de teste</button>
          <button type="button" className="btn btn-sec btn-peq" onClick={exportar}>Exportar CSV ({filtrados.length})</button>
          {lote
            ? <button type="button" className="btn btn-perigo btn-peq" onClick={() => { cancelarLote.current = true; }}>
                Parar ({lote.feitos}/{lote.total})
              </button>
            : <button type="button" className="btn btn-sec btn-peq" onClick={localizarEmLote}>Localizar filtrados no mapa</button>}
        </div>
      </div>

      <div className="indicadores">
        <div className="indicador"><div className="n">{reg?.total ?? 0}</div><div className="r">Prospects ativos na região</div></div>
        <div className="indicador"><div className="n">{pct(reg?.visitados || 0, reg?.total)}</div><div className="r">Visitados ({reg?.visitados ?? 0})</div></div>
        <div className="indicador"><div className="n">{pct(reg?.cadastrados || 0, reg?.total)}</div><div className="r">Cadastrados ({reg?.cadastrados ?? 0})</div></div>
        <div className="indicador"><div className="n">{aptos}</div><div className="r">Bairros aptos para ímãs (3+ revendas)</div></div>
      </div>

      <div className="filtros">
        <label className="campo"><span>Região</span>
          <Selecao value={f.regiao} onChange={(e) => setF({ ...f, regiao: e.target.value, municipio: '', bairro: '' })}>
            <option value="BH">BH e região</option>
            <option value="Itabira">Itabira e região</option>
            <option value="">Todas</option>
          </Selecao>
        </label>
        <label className="campo"><span>Município</span>
          <Selecao value={f.municipio} onChange={(e) => setF({ ...f, municipio: e.target.value, bairro: '' })}>
            <option value="">Todos</option>
            {municipios.map((m) => <option key={m}>{m}</option>)}
          </Selecao>
        </label>
        <label className="campo"><span>Bairro</span>
          <Selecao value={f.bairro} onChange={mudar('bairro')}>
            <option value="">Todos</option>
            {bairros.map((b) => <option key={b}>{b}</option>)}
          </Selecao>
        </label>
        <label className="campo"><span>Status</span>
          <Selecao value={f.status} onChange={mudar('status')}>
            <option value="">Todos</option>
            {STATUS.map((s) => <option key={s.valor} value={s.valor}>{s.rotulo}</option>)}
          </Selecao>
        </label>
        <label className="campo"><span>Telefone</span>
          <Selecao value={f.telefone} onChange={mudar('telefone')}>
            <option value="">Tanto faz</option>
            <option value="sim">Tem telefone</option>
            <option value="nao">Sem telefone</option>
          </Selecao>
        </label>
        <label className="campo"><span>Busca (nome, telefone ou CNPJ)</span>
          <input value={f.busca} onChange={mudar('busca')} placeholder="Ex.: gás, 12345678" />
        </label>
        <label className="linha" style={{ gap: '0.4rem' }}>
          <input type="checkbox" checked={f.inativos} onChange={mudar('inativos')} /> Incluir inativos na Receita
        </label>
      </div>

      {lote && <Aviso tipo="info">Localizando {lote.feitos} de {lote.total} (1 por segundo, regra do OpenStreetMap)… {lote.achados} encontrados.</Aviso>}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}

      <div className="abas">
        <button type="button" className={aba === 'tabela' ? 'ativo' : ''} onClick={() => setAba('tabela')}>Lista ({filtrados.length})</button>
        <button type="button" className={aba === 'mapa' ? 'ativo' : ''} onClick={() => setAba('mapa')}>Mapa</button>
        <button type="button" className={aba === 'bairros' ? 'ativo' : ''} onClick={() => setAba('bairros')}>Cobertura por bairro</button>
      </div>

      {aba === 'mapa' && <MapaProspects prospects={filtrados} regiao={f.regiao} onAbrir={setAberto} />}

      {aba === 'bairros' && (
        cobertura.length === 0 ? <Vazio titulo="Sem dados de bairros" /> : (
          <div className="tabela-rolagem">
            <table className="tabela">
              <thead><tr><th>Município</th><th>Bairro</th><th>Prospects</th><th>Revendas cadastradas</th><th>Ímãs</th></tr></thead>
              <tbody>
                {cobertura.map((b) => (
                  <tr key={`${b.municipio}-${b.bairro}`}>
                    <td>{b.municipio}</td><td>{b.bairro}</td><td>{b.prospects}</td><td>{b.cadastradas}</td>
                    <td>{b.apto_imas ? <span className="selo selo-ok">Apto</span> : <span className="selo">Faltam {3 - b.cadastradas}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {aba === 'tabela' && (
        filtrados.length === 0 ? (
          <Vazio titulo="Nenhum prospect com esses filtros">
            {lista.length === 0 && (
              <p>Clique em <strong>Nova empresa</strong> e cadastre o nome, o endereço e o telefone que você achou no Google.</p>
            )}
          </Vazio>
        ) : (
          <div className="tabela-rolagem">
            <table className="tabela">
              <thead>
                <tr><th>Empresa</th><th>Local</th><th>Telefone</th><th>Status</th><th>Ações</th></tr>
              </thead>
              <tbody>
                {filtrados.map((p) => (
                  <LinhaProspect key={p.id} p={p} onStatus={mudarStatus} onAbrir={setAberto}
                    onLocalizar={localizar} onConverter={setConvertendo} onExcluir={setExcluindo} onConvidar={convidar} />
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {aberto && (
        <DetalheProspect p={aberto} onFechar={() => setAberto(null)} onSalvar={atualizar}
          onStatus={mudarStatus} onConverter={(p) => { setAberto(null); setConvertendo(p); }} onLocalizar={localizar} onConvidar={convidar} />
      )}
      {criando && (
        <NovaEmpresa sb={sb} onFechar={() => setCriando(false)}
          onSalva={({ nome, regiao }) => {
            setCriando(false); setAba('tabela');
            setF({ ...FILTROS_INICIAIS, regiao }); // garante que ela apareça na lista
            setMsg({ tipo: 'ok', texto: `${nome} salva. Use o ícone do WhatsApp na linha dela para enviar o convite.` });
            carregar();
          }} />
      )}
      {criandoTeste && (
        <RevendaTeste sb={sb} onFechar={() => setCriandoTeste(false)}
          onCriada={(nome) => { setCriandoTeste(false); setMsg({ tipo: 'ok', texto: `${nome} criada. Para entrar como ela: menu Revendas, lápis, “Enviar código”.` }); }} />
      )}
      <Confirmacao aberto={Boolean(excluindo)} titulo="Excluir empresa da lista?" textoSim="Excluir" textoNao="Cancelar" perigo
        ocupado={apagando} onSim={excluir} onNao={() => setExcluindo(null)}>
        <p><strong>{excluindo && nomeProspect(excluindo)}</strong> sai da prospecção, com as observações. Não dá para desfazer.</p>
        <p className="suave">Se ela pediu para não ser contatada, mude o status para “Descartado” em vez de excluir.</p>
      </Confirmacao>
      {convertendo && (
        <ConverterProspect sb={sb} prospect={convertendo} onFechar={() => setConvertendo(null)}
          onConvertido={() => { setConvertendo(null); setMsg({ tipo: 'ok', texto: 'Revenda cadastrada! O dono já pode entrar pelo WhatsApp.' }); carregar(); }} />
      )}
    </div>
  );
}

function AcoesContato({ p, onConvidar }) {
  if (p.status_prospeccao === 'descartado') return <span className="selo">Não contatar</span>;
  const tel = p.telefone1 || p.telefone2;
  if (!tel) return null;
  return (
    <>
      {!p.revenda_id && <button type="button" className="btn btn-ok" onClick={() => onConvidar(p)}>Convidar pelo WhatsApp</button>}
      <button type="button" className="btn btn-ok" onClick={() => onConvidar(p, true)}>Enviar código de acesso</button>
      <a className="btn btn-sec" href={`tel:+${telefoneInternacional(tel)}`}>Ligar</a>
    </>
  );
}

function LinhaProspect({ p, onStatus, onAbrir, onLocalizar, onConverter, onExcluir, onConvidar }) {
  const descartado = p.status_prospeccao === 'descartado';
  const tel = p.telefone1 || p.telefone2;
  const nome = nomeProspect(p);
  const [localizando, setLocalizando] = useState(false);
  return (
    <tr className={p.ativo_receita ? '' : 'velho'}>
      <td>
        <button type="button" className="btn-texto" style={{ padding: 0, minHeight: 0, textAlign: 'left' }} onClick={() => onAbrir(p)}>
          <strong>{nomeProspect(p)}</strong>
        </button>
        <br /><small className="suave">{p.cnpj ? cnpjBonito(p.cnpj) : p.endereco}{!p.ativo_receita && ' · inativo na Receita'}</small>
        {p.observacoes && <><br /><small className="ic-texto"><StickyNote size={13} />{p.observacoes.slice(0, 80)}</small></>}
      </td>
      <td>{p.bairro || '—'}<br /><small className="suave">{p.municipio}</small></td>
      <td>
        {p.telefone1 ? telefoneBonito(p.telefone1) : <span className="suave">—</span>}
        {p.telefone2 && <><br /><small>{telefoneBonito(p.telefone2)}</small></>}
      </td>
      <td>
        <Selecao className="mini" value={p.status_prospeccao} style={{ borderColor: corStatus(p.status_prospeccao) }}
          onChange={(e) => (e.target.value === 'descartado' ? onAbrir({ ...p, _descartar: true }) : onStatus(p, e.target.value))}
          disabled={p.status_prospeccao === 'cadastrado'}>
          {STATUS.map((s) => <option key={s.valor} value={s.valor} disabled={s.valor === 'cadastrado'}>{s.rotulo}</option>)}
        </Selecao>
        {p.convidado_em && !p.revenda_id && <><br /><small className="suave">Convite em {dataCurta(p.convidado_em)}</small></>}
      </td>
      <td>
        <div className="acoes-icones">
          {descartado && <span className="selo">Não contatar</span>}
          {!descartado && tel && (
            <>
              {!p.revenda_id && (
                <button type="button" className="btn-icone ligar" data-dica={p.convidado_em ? 'Convidar de novo' : 'Convidar pelo WhatsApp'} aria-label={`Convidar ${nome} pelo WhatsApp`} onClick={() => onConvidar(p)}><MessageCircle size={18} /></button>
              )}
              <button type="button" className="btn-icone ligar" data-dica="Enviar código de acesso" aria-label={`Enviar código de acesso para ${nome}`} onClick={() => onConvidar(p, true)}><KeyRound size={18} /></button>
              <a className="btn-icone" data-dica="Ligar" aria-label={`Ligar para ${nome}`} href={`tel:+${telefoneInternacional(tel)}`}><Phone size={18} /></a>
            </>
          )}
          {p.lat == null && (
            <button type="button" className={`btn-icone ${localizando ? 'pulsando' : ''}`} data-dica="Localizar no mapa" aria-label={`Localizar ${nome} no mapa`} disabled={localizando}
              onClick={async () => { setLocalizando(true); await onLocalizar(p); setLocalizando(false); }}><MapPin size={18} /></button>
          )}
          {!p.revenda_id && !descartado && (
            <>
              {p.cnpj && <button type="button" className="btn-icone" data-dica="Criar revenda" aria-label={`Criar revenda ${nome}`} onClick={() => onConverter(p)}><Store size={18} /></button>}
              <button type="button" className="btn-icone excluir" data-dica="Excluir" aria-label={`Excluir ${nome}`} onClick={() => onExcluir(p)}><Trash2 size={18} /></button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

function DetalheProspect({ p, onFechar, onSalvar, onStatus, onConverter, onLocalizar, onConvidar }) {
  const [obs, setObs] = useState(p.observacoes || '');
  const [motivo, setMotivo] = useState(p.motivo_descarte || '');
  const [descartar, setDescartar] = useState(Boolean(p._descartar));
  const [erro, setErro] = useState(null);
  const [salvo, setSalvo] = useState(false);

  async function salvarObs() {
    setErro(null); setSalvo(false);
    try { await onSalvar(p, { observacoes: obs.trim() || null }); setSalvo(true); } catch (e) { setErro(e); }
  }
  async function confirmarDescarte() {
    if (!motivo.trim()) { setErro('Informe o motivo do descarte (ex.: pediu para não ser contatada).'); return; }
    await onStatus(p, 'descartado', motivo.trim());
    onFechar();
  }

  return (
    <Modal aberto onFechar={onFechar} titulo={nomeProspect(p)} largo>
      <p className="suave">
        {p.cnpj && <>{p.razao_social} · CNPJ {cnpjBonito(p.cnpj)}<br /></>}
        {[p.endereco, p.bairro, p.municipio, p.cep && `CEP ${p.cep}`].filter(Boolean).join(' · ')}<br />
        {[p.telefone1, p.telefone2].filter(Boolean).map(telefoneBonito).join(' · ') || 'Sem telefone'}{p.email && ` · ${p.email}`}<br />
        {p.data_inicio_atividade && <>Início da atividade: {dataCurta(p.data_inicio_atividade)} · </>}
        {p.convidado_em ? `Convite enviado em ${dataCurta(p.convidado_em)}` : 'Ainda não convidada'}
        {p.registro_anp && <> · ANP {p.registro_anp}{p.anp_verificado && <BadgeCheck size={15} className="ic-ok" aria-label="verificado" />}</>}
        {p.visitado_em && <> · Visitado em {dataCurta(p.visitado_em)}</>}
      </p>
      <p className="linha">Status: <span className="selo" style={{ background: corStatus(p.status_prospeccao), color: '#fff' }}>{rotuloStatus(p.status_prospeccao)}</span></p>
      {p.status_prospeccao === 'descartado' && p.motivo_descarte && <Aviso tipo="alerta">Descartado: {p.motivo_descarte}. Não contatar.</Aviso>}
      <Erro erro={erro} />
      {salvo && <Aviso tipo="ok">Observação salva.</Aviso>}

      {descartar ? (
        <div className="cartao">
          <label className="campo"><span>Motivo do descarte</span>
            <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: pediu para não ser contatada" autoFocus />
            <small className="suave">Pedidos de não contato devem ser respeitados para sempre (LGPD).</small>
          </label>
          <div className="linha">
            <button type="button" className="btn btn-perigo" onClick={confirmarDescarte}>Descartar</button>
            <button type="button" className="btn btn-sec" onClick={() => setDescartar(false)}>Voltar</button>
          </div>
        </div>
      ) : (
        <>
          <label className="campo"><span>Observações</span>
            <textarea value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: falar com o Seu João depois das 14h" />
          </label>
          <div className="acoes-linha mb">
            <button type="button" className="btn" onClick={salvarObs}>Salvar observação</button>
            <AcoesContato p={p} onConvidar={(x, comCodigo) => { onFechar(); onConvidar(x, comCodigo); }} />
            {p.lat == null && <button type="button" className="btn btn-sec" onClick={() => onLocalizar(p)}>Localizar no mapa</button>}
            {!p.revenda_id && p.status_prospeccao !== 'descartado' && (
              <>
                {p.cnpj && <button type="button" className="btn" onClick={() => onConverter(p)}>Criar revenda</button>}
                <button type="button" className="btn btn-sec" onClick={() => setDescartar(true)}>Descartar</button>
              </>
            )}
          </div>
        </>
      )}
      <button type="button" className="btn btn-sec btn-bloco" onClick={onFechar}>Fechar</button>
    </Modal>
  );
}
