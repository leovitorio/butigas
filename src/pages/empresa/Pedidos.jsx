import { useCallback, useEffect, useRef, useState } from 'react';
import { Cylinder, Flame, MapPin, Plus } from 'lucide-react';
import { Link, useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { useIntervalo, useVisivel } from '../../lib/hooks.js';
import { mmss, moeda } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';
import { ativarPush, falarOGas, pushPermitido, pushSuportado } from '../../lib/push.js';
import { gravarLocal, lerLocal } from '../../lib/aparelho.js';
import Atendimento from './Atendimento.jsx';

const MOTIVO = {
  bloqueada_financeiro: 'Depósito bloqueado por pendência financeira.',
  papel: 'Entregadores não enviam ofertas.',
  fechada: 'Depósito fechado agora: ajuste os horários para ofertar.',
  janela_encerrada: 'Tempo para ofertar encerrado.',
  limite_pendentes: 'Você tem 5 entregas pendentes. Conclua uma para voltar a ofertar.',
  ofertas_esgotadas: 'Já recebeu 3 ofertas.',
};
// De 5 em 5 minutos: até 1 hora à vista; o + mostra até 2 horas
const TEMPO_MAX = 120;
const temposAte = (max) => Array.from({ length: max / 5 }, (_, i) => (i + 1) * 5);
// O último tempo usado pode ser quebrado (do campo antigo): vai para o múltiplo de 5 acima
const tempoInicial = () => Math.min(TEMPO_MAX, Math.max(5, Math.ceil((Number(lerLocal('butigas-tempo-padrao', 30)) || 30) / 5) * 5));

export default function Pedidos() {
  const { sb, perfil, recarregarPerfil } = useOutletContext();
  const visivel = useVisivel();
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState(null);
  const [pushOk, setPushOk] = useState(pushPermitido());
  const [msgPush, setMsgPush] = useState(null);
  const recebido = useRef(Date.now());
  const conhecidos = useRef(new Set());
  const [, setTique] = useState(0);

  const carregar = useCallback(async () => {
    try {
      const r = await rpc(sb, 'pedidos_disponiveis');
      const novos = r.filter((p) => p.pode_ofertar && !conhecidos.current.has(p.pedido_id));
      if (conhecidos.current.size > 0 && novos.length) falarOGas();
      r.forEach((p) => conhecidos.current.add(p.pedido_id));
      if (conhecidos.current.size === 0) conhecidos.current.add('_');
      recebido.current = Date.now();
      setLista(r); setErro(null);
    } catch (e) { setErro(e); }
  }, [sb]);

  useIntervalo(carregar, visivel ? 10000 : null, true);
  useIntervalo(() => setTique((t) => t + 1), 1000);
  useEffect(() => {
    const canal = sb.channel('feed-pedidos')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'pedidos_feed' }, () => carregar())
      .subscribe();
    return () => { sb.removeChannel(canal); };
  }, [sb, carregar]);

  useAoVivo(sb, ['pedidos', 'ofertas', 'revendas'], carregar); // aceito, cancelado ou com oferta nova

  async function ligarPush() {
    setMsgPush(null);
    try { await ativarPush(sb); setPushOk(true); setMsgPush({ tipo: 'ok', texto: 'Notificações ativadas neste aparelho.' }); }
    catch (e) { setMsgPush({ tipo: 'erro', texto: e.message }); }
  }

  const passou = (Date.now() - recebido.current) / 1000;
  const lotada = perfil.pendentes >= perfil.max_pendentes;

  return (
    <div>
      <div className="linha-entre mb">
        <h1 style={{ margin: 0 }}>Pedidos na sua região</h1>
        <span className="selo selo-chama">{perfil.pendentes}/{perfil.max_pendentes} entregas pendentes</span>
      </div>
      <Atendimento perfil={perfil} />
      <p className="suave ic-texto"><MapPin size={16} />Mostrando pedidos de até {String(Number(perfil.revenda.raio_km)).replace('.', ',')} km.{' '}
        <Link to="/empresa/solicitacoes">{perfil.papel === 'dono' ? 'Mudar o raio' : 'Ver solicitações'}</Link></p>
      {perfil.revenda.tipos_botijao ? (
        <p className="suave ic-texto"><Cylinder size={16} />Só pedidos de {perfil.revenda.tipos_botijao.join(', ')}.{' '}
          {perfil.papel === 'dono' && <Link to="/empresa/botijoes">Mudar os tipos</Link>}</p>
      ) : perfil.papel === 'dono' && (
        <Aviso>Quais botijões você vende? Marque os tipos para receber só pedidos que consegue atender.{' '}
          <Link className="btn btn-peq" to="/empresa/botijoes">Escolher tipos</Link>
        </Aviso>
      )}
      {lotada && <Aviso tipo="alerta">Você tem {perfil.max_pendentes} entregas pendentes. Conclua uma para voltar a ofertar.</Aviso>}
      {!pushOk && pushSuportado() && (
        <Aviso tipo="info">
          Quer ser avisado de pedidos novos mesmo com o app fechado?{' '}
          <button type="button" className="btn btn-peq" onClick={ligarPush}>Ativar notificações</button>
        </Aviso>
      )}
      {msgPush && <Aviso tipo={msgPush.tipo}>{msgPush.texto}</Aviso>}
      {erro && <Erro erro={erro} onTentar={carregar} />}

      {!lista ? <Carregando texto="Buscando pedidos…" /> : lista.length === 0 ? (
        <Vazio icone={Flame} titulo="Nenhum pedido agora">Quando um cliente perto de você pedir gás, ele aparece aqui na hora. A busca começa pelos depósitos abertos a até 5 km e vai se ampliando, até o raio que você configurou.</Vazio>
      ) : (
        <div className="grade-cartoes">
          {lista.map((p) => (
            <CartaoPedido key={p.pedido_id} sb={sb} p={p} restante={p.segundos_restantes - passou}
              onEnviado={() => { carregar(); recarregarPerfil(); }} />
          ))}
        </div>
      )}
    </div>
  );
}

function CartaoPedido({ sb, p, restante, onEnviado }) {
  // Último preço de cada tipo. Com um tipo que a revenda nunca ofertou, o valor começa em branco
  const itens = p.itens || [{ tipo: 'P13', quantidade: p.quantidade }];
  const precos = itens.map((i) => lerLocal(`butigas-preco-${i.tipo}`, i.tipo === 'P13' ? lerLocal('butigas-preco-unitario', 120) : null));
  const [valor, setValor] = useState(precos.every(Boolean)
    ? precos.reduce((soma, preco, n) => soma + preco * itens[n].quantidade, 0).toFixed(2).replace('.', ',') : '');
  const [tempo, setTempo] = useState(tempoInicial);
  const [maisTempos, setMaisTempos] = useState(tempo > 60);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(null);

  async function enviar(e) {
    e.preventDefault(); setErro(null);
    const v = Number(String(valor).replace(/\./g, '').replace(',', '.'));
    if (!v || v <= 0) { setErro('Informe o valor total.'); return; }
    setOcupado(true);
    try {
      await rpc(sb, 'enviar_oferta', { p_pedido_id: p.pedido_id, p_valor: v, p_tempo_min: tempo });
      // Com vários tipos, o total não diz o preço de cada um
      if (itens.length === 1) gravarLocal(`butigas-preco-${itens[0].tipo}`, v / itens[0].quantidade);
      gravarLocal('butigas-tempo-padrao', tempo);
      onEnviado();
    } catch (err) { setErro(mensagemErro(err)); } finally { setOcupado(false); }
  }

  return (
    <div className="cartao pedido-cartao">
      <div className="pedido-cabeca">
        <div>
          <h3 style={{ margin: 0 }}>{p.bairro}</h3>
          <small className="suave">{p.municipio} · {String(p.distancia_km).replace('.', ',')} km</small>
        </div>
        <div className="pedido-qtd centro">{p.quantidade}<small>{p.quantidade === 1 ? 'botijão' : 'botijões'}</small></div>
      </div>
      {p.itens && <div className="linha">{p.itens.map((i) => <span key={i.tipo} className="selo selo-chama">{i.quantidade} × {i.tipo}</span>)}</div>}
      {restante > 0
        ? <div className={`tempo-restante ${restante < 45 ? 'acabando' : ''}`}>⏱ {mmss(restante)} <small className="suave">para ofertar · {p.total_ofertas}/3 ofertas</small></div>
        : p.minha_oferta_status === 'pendente' && <div className="suave">Aguardando o cliente escolher…</div>}

      {p.minha_oferta_valor != null ? (
        <Aviso tipo={p.minha_oferta_status === 'expirada' ? 'alerta' : 'ok'}>
          Sua oferta: {moeda(p.minha_oferta_valor)} em {p.minha_oferta_tempo} min
          {p.minha_oferta_status === 'pendente' ? ' · aguardando o cliente' : p.minha_oferta_status === 'expirada' ? ' · expirou' : ''}
        </Aviso>
      ) : p.pode_ofertar && restante > 0 ? (
        <form noValidate className="oferta-form" onSubmit={enviar}>
          <label className="campo"><span>Valor total (R$)</span>
            <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value.replace(/[^\d,.]/g, ''))} />
          </label>
          <div className="campo tempo-entrega" role="group" aria-label="Tempo estimado de entrega">
            <span>Tempo estimado de entrega</span>
            <div className="tempos">
              {temposAte(maisTempos ? TEMPO_MAX : 60).map((t) => (
                <button type="button" key={t} className={tempo === t ? 'ativo' : ''} aria-pressed={tempo === t} onClick={() => setTempo(t)}>{t}<small>min</small></button>
              ))}
              {!maisTempos && <button type="button" className="tempos-mais" aria-label="Mais de 60 minutos" onClick={() => setMaisTempos(true)}><Plus size={18} /></button>}
            </div>
          </div>
          {erro && <div className="aviso aviso-erro" style={{ gridColumn: '1 / -1', margin: 0 }}>{erro}</div>}
          <button className="btn" disabled={ocupado}>{ocupado ? 'Enviando…' : 'Enviar oferta'}</button>
        </form>
      ) : (
        <>
          <button type="button" className="btn btn-bloco" disabled>Enviar oferta</button>
          {p.motivo && <small className="suave">{MOTIVO[p.motivo] || ''}</small>}
        </>
      )}
    </div>
  );
}
