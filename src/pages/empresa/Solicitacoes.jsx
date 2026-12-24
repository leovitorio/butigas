import { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardList, Flame, MapPin, Pencil, Truck } from 'lucide-react';
import { Link, useOutletContext } from 'react-router-dom';
import { Aviso, Carregando, Erro, Vazio } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo, useRascunho } from '../../lib/aoVivo.js';
import { useIntervalo, useVisivel, useRolagemInfinita } from '../../lib/hooks.js';
import FimDaLista from '../../components/FimDaLista.jsx';
import TrocarEndereco from './TrocarEndereco.jsx';
import { botijoes } from '../../lib/botijoes.js';
import { moeda } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';

const SITUACAO = {
  em_busca: ['Cliente escolhendo outras opções', ''],
  nas_opcoes: ['Nas opções do cliente', 'selo-info'],
  para_aceitar: ['Escolheu você · aceite agora', 'selo-chama'],
  em_entrega: ['Sua · em entrega', 'selo-info'],
  entregue: ['Sua · entregue', 'selo-ok'],
  nao_aceita: ['Não aceito a tempo', 'selo-alerta'],
  nao_escolhida: ['Cliente escolheu outro', ''],
  outra: ['Atendido por outro', ''],
  expirada: ['Expirou', ''],
  cancelada: ['Cancelado', 'selo-erro'],
};
const MOTIVO = { tempo_esgotado: 'O minuto para aceitar acabou', recusou: 'Recusado pela equipe', revenda_lotada: 'Entregas pendentes no limite', revenda_indisponivel: 'Depósito indisponível' };
const situacao = (...s) => (x) => s.includes(x.situacao);
// Funil: o app coloca o depósito nas opções → o cliente escolhe → a equipe aceita em 2 minutos → entrega.
const FILTROS = [
  ['todas', 'Todas', null],
  ['opcoes', 'Nas opções', situacao('nas_opcoes')],
  ['aceitar', 'Para aceitar', situacao('para_aceitar')],
  ['andamento', 'Em entrega', situacao('em_entrega')],
  ['minhas', 'Entregues por você', situacao('entregue')],
  ['perdidas', 'Não atendidas por você', situacao('nao_aceita', 'nao_escolhida', 'outra', 'expirada', 'cancelada', 'em_busca')],
];
const PERIODOS = [[1, 'Hoje'], [7, '7 dias'], [30, '30 dias']];
const km = (n) => `${String(Number(n)).replace('.', ',')} km`;
const quando = (d) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

// Pedidos feitos dentro do raio da revenda, do aberto ao entregue, e o ajuste desse raio
const POR_VEZ = 40;

export default function Solicitacoes() {
  const { sb, perfil, recarregarPerfil } = useOutletContext();
  const dono = perfil.papel === 'dono';
  const visivel = useVisivel();
  const salvo = Number(perfil.revenda.raio_km);
  const [dias, setDias] = useState(7);
  const [filtro, setFiltro] = useState('todas');
  const [qtd, setQtd] = useState(POR_VEZ);
  const [raio, setRaio] = useRascunho(salvo);
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState(null);
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [trocando, setTrocando] = useState(false);
  const vez = useRef(0);

  const carregar = useCallback(async () => {
    const n = ++vez.current;
    try {
      const d = await rpc(sb, 'solicitacoes_revenda', { p_dias: dias });
      if (n === vez.current) { setDados(d); setErro(null); }
    } catch (e) { if (n === vez.current) setErro(e); }
  }, [sb, dias]);

  useEffect(() => { carregar(); }, [carregar]);
  useIntervalo(carregar, visivel ? 60000 : null); // garantia: os avisos chegam pelo canal da rede

  useAoVivo(sb, ['pedidos', 'ofertas', 'revendas'], carregar);

  async function salvarRaio() {
    setOcupado(true); setMsg(null);
    try {
      await rpc(sb, 'definir_raio', { p_raio_km: raio });
      await recarregarPerfil();
      setMsg({ tipo: 'ok', texto: `Raio salvo: você entra nas opções de pedidos até ${km(raio)}.` });
    } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); } finally { setOcupado(false); }
  }

  // Rolagem infinita: as solicitações aparecem de 40 em 40 conforme a pessoa desce
  const fimDaLista = useRolagemInfinita(() => setQtd((n) => n + POR_VEZ), Boolean(dados), [qtd, filtro, dias, raio, dados?.itens.length].join('|'));
  useEffect(() => { setQtd(POR_VEZ); }, [filtro, dias]);

  if (erro && !dados) return <Erro erro={erro} onTentar={carregar} />;
  if (!dados) return <Carregando texto="Buscando solicitações…" />;

  const maximo = Number(dados.raio_maximo);
  const noRaio = dados.itens.filter((s) => s.participei || Number(s.distancia_km) <= raio);
  const grupo = (g) => (g ? noRaio.filter(g) : noRaio);
  const lista = grupo(FILTROS.find(([k]) => k === filtro)[2]);
  const mudou = raio !== salvo;

  return (
    <div>
      <div className="linha-entre mb">
        <h1 style={{ margin: 0 }}>Solicitações</h1>
        <div className="chips" style={{ margin: 0 }}>
          {PERIODOS.map(([d, rotulo]) => <button type="button" key={d} aria-pressed={dias === d} className={dias === d ? 'ativo' : ''} onClick={() => setDias(d)}>{rotulo}</button>)}
        </div>
      </div>

      <section className="cartao raio-cartao mb" aria-label="Raio de entrega">
        <div className="linha-entre">
          <div className="linha raio-titulo"><span className="atendimento-ic"><MapPin size={22} /></span>
            <div><strong>Raio de entrega</strong><br /><span className="suave">Você entra nas opções dos pedidos feitos até esta distância do depósito.</span></div>
          </div>
          <span className="raio-valor">{km(raio)}</span>
        </div>
        {dono ? (
          <>
            <input type="range" className="raio-barra" aria-label="Raio de entrega em km" min="1" max={Math.max(maximo, salvo)} step="1" value={raio}
                   style={{ '--cheio': `${((raio - 1) / (Math.max(maximo, salvo) - 1)) * 100}%` }}
                   onChange={(e) => { setRaio(Number(e.target.value)); setMsg(null); }} />
            <div className="linha-entre"><small className="suave">1 km</small><small className="suave">{km(Math.max(maximo, salvo))}</small></div>
            {mudou && (
              <div className="linha">
                <button type="button" className="btn btn-peq" disabled={ocupado} onClick={salvarRaio}>{ocupado ? 'Salvando…' : 'Salvar raio'}</button>
                <button type="button" className="btn btn-sec btn-peq" disabled={ocupado} onClick={() => setRaio(salvo)}>Desfazer</button>
                <span className="suave">A lista abaixo já mostra como fica com {km(raio)}.</span>
              </div>
            )}
          </>
        ) : <small className="suave">Só o dono do depósito pode mudar o raio.</small>}
        <div className="raio-endereco">
          <span><strong>Endereço do depósito:</strong> {[perfil.revenda.endereco, perfil.revenda.municipio].filter(Boolean).join(', ') || 'não informado'}</span>
          {dono && <button type="button" className="btn btn-sec btn-peq" onClick={() => { setMsg(null); setTrocando(true); }}><Pencil size={16} />Trocar endereço</button>}
        </div>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      </section>

      {trocando && (
        <TrocarEndereco sb={sb} revenda={perfil.revenda} onFechar={() => setTrocando(false)}
                        onSalvo={async () => { await Promise.all([recarregarPerfil(), carregar()]); setTrocando(false); setMsg({ tipo: 'ok', texto: 'Endereço salvo. As distâncias já contam a partir dele.' }); }} />
      )}

      {erro && <Erro erro={erro} onTentar={carregar} />}
      <div className="chips mb">
        {FILTROS.map(([k, rotulo, g]) => (
          <button type="button" key={k} aria-pressed={filtro === k} className={filtro === k ? 'ativo' : ''} onClick={() => setFiltro(k)}>{rotulo} ({grupo(g).length})</button>
        ))}
      </div>

      {lista.length === 0 ? (
        <Vazio icone={ClipboardList} titulo="Nenhuma solicitação aqui">Os pedidos feitos a até {km(raio)} do depósito aparecem nesta lista, com a situação de cada um.</Vazio>
      ) : (
        <ul className="solicitacoes">
          {lista.slice(0, qtd).map((s) => {
            const [rotulo, cor] = SITUACAO[s.situacao] || [s.situacao, ''];
            return (
              <li key={s.pedido_id} className="cartao solicitacao">
                <div className="solicitacao-local"><strong>{s.bairro || 'Bairro não informado'}</strong><span className="suave">{s.municipio} · {km(s.distancia_km)}</span></div>
                <span>{botijoes(s)}<br /><small className="suave">{quando(s.criado_em)}</small></span>
                <span className="suave">{s.minha_oferta_valor != null
                  ? <>Sua opção: {moeda(s.minha_oferta_valor)} · {s.minha_oferta_tempo_de ? `${s.minha_oferta_tempo_de}–` : ''}{s.minha_oferta_tempo} min{s.motivo && MOTIVO[s.motivo] ? <><br /><small>{MOTIVO[s.motivo]}</small></> : null}</>
                  : 'Você não entrou nas opções'}</span>
                <span className={`selo ${cor}`}>{rotulo}</span>
                <span className="solicitacao-acao">
                  {s.situacao === 'para_aceitar' && <Link to="/empresa" className="btn btn-peq"><Flame size={17} />Aceitar</Link>}
                  {s.situacao === 'em_entrega' && <Link to="/empresa/entregas" className="btn btn-sec btn-peq"><Truck size={17} />Ver entrega</Link>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {lista.length > qtd && <FimDaLista marca={fimDaLista} />}
      {dados.itens.length >= 500 && <p className="suave">Mostrando as 500 solicitações mais recentes do período.</p>}
    </div>
  );
}
