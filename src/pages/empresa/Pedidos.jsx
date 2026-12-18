import { useCallback, useEffect, useRef, useState } from 'react';
import { ehAgua } from '../../lib/botijoes.js';
import { Check, Cylinder, Flame, MapPin, Plus, Send, Timer } from 'lucide-react';
import { Link, useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { useIntervalo, useVisivel } from '../../lib/hooks.js';
import { mmss, moeda } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';
import { aoMudarInstalacao, ehIphone, instalarApp, jaInstalado, podeInstalar } from '../../lib/instalar.js';
import { ativarPush, avisarPedidoNovo, pushPermitido, pushSuportado } from '../../lib/push.js';
import { gravarLocal, lerLocal } from '../../lib/aparelho.js';
import PassosIphone from '../../components/PassosIphone.jsx';

const MOTIVO = {
  bloqueada_financeiro: 'Depósito bloqueado por pendência financeira.',
  papel: 'Entregadores não enviam ofertas.',
  documentos: 'O prazo dos documentos terminou: informe o CNPJ e a autorização da ANP (no topo da tela) para ofertar.',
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
  const [, setInstalacao] = useState(0);
  useEffect(() => aoMudarInstalacao(() => setInstalacao((n) => n + 1)), []);
  const recebido = useRef(Date.now());
  const conhecidos = useRef(new Set());
  const [, setTique] = useState(0);

  const carregar = useCallback(async () => {
    try {
      const r = await rpc(sb, 'pedidos_disponiveis');
      const novos = r.filter((p) => p.pode_ofertar && !conhecidos.current.has(p.pedido_id));
      if (conhecidos.current.size > 0 && novos.length) avisarPedidoNovo();
      r.forEach((p) => conhecidos.current.add(p.pedido_id));
      if (conhecidos.current.size === 0) conhecidos.current.add('_');
      recebido.current = Date.now();
      setLista(r); setErro(null);
    } catch (e) { setErro(e); }
  }, [sb]);

  // Os avisos chegam pelo canal da rede (só pedidos perto deste depósito); a busca periódica é só garantia
  useIntervalo(carregar, visivel ? 30000 : null, true);
  useIntervalo(() => setTique((t) => t + 1), 1000);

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
      <p className="suave ic-texto"><MapPin size={16} />Mostrando pedidos de até {String(Number(perfil.revenda.raio_km)).replace('.', ',')} km.{' '}
        <Link to="/empresa/solicitacoes">{perfil.papel === 'dono' ? 'Mudar o raio' : 'Ver solicitações'}</Link></p>
      {perfil.revenda.tipos_botijao ? (
        <p className="suave ic-texto"><Cylinder size={16} />Só pedidos de {perfil.revenda.tipos_botijao.map((x) => (ehAgua(x) ? 'água' : x)).join(', ')}.{' '}
          {perfil.papel === 'dono' && <Link to="/empresa/botijoes">Mudar os itens</Link>}</p>
      ) : perfil.papel === 'dono' && (
        <Aviso>O que você vende, gás e água? Marque os itens para receber só pedidos que consegue atender.{' '}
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
      {!jaInstalado() && (podeInstalar() || ehIphone()) && (
        <Aviso>
          Instale o Butigás neste aparelho: as notificações chegam com o nome e a logo do Butigás, e o app abre com um toque.{' '}
          {podeInstalar()
            ? <button type="button" className="btn btn-peq" onClick={instalarApp}>Instalar app</button>
            : <PassosIphone comLogin />}
        </Aviso>
      )}
      {erro && <Erro erro={erro} onTentar={carregar} />}

      {!lista ? <Carregando texto="Buscando pedidos…" /> : lista.length === 0 ? (
        <Vazio icone={Flame} titulo="Nenhum pedido agora">Quando um cliente perto de você pedir gás, ele aparece aqui na hora. A busca começa pelos depósitos abertos mais próximos que atendem o pedido inteiro e vai se ampliando de 5 em 5 km, até o raio que você configurou.</Vazio>
      ) : (
        <div className="grade-cartoes">
          {lista.map((p) => (
            <CartaoPedido key={p.pedido_id} sb={sb} p={p} restante={p.segundos_restantes - passou} precos={perfil.revenda.precos} atendente={perfil.papel === 'atendente'}
              onEnviado={() => { carregar(); recarregarPerfil(); }} />
          ))}
        </div>
      )}
    </div>
  );
}

// Soma de um campo (valor ou minimo) dos valores do dono para os botijões do pedido; nulo se faltar algum tipo
const somaDe = (precos, itens, campo) => (itens.every((i) => precos?.[i.tipo]?.[campo] != null)
  ? itens.reduce((s, i) => s + Number(precos[i.tipo][campo]) * i.quantidade, 0) : null);
const emReais = (n) => n.toFixed(2).replace('.', ',');

function CartaoPedido({ sb, p, restante, onEnviado, precos, atendente }) {
  // Valor inicial: o que o dono configurou; sem isso, o último preço ofertado neste aparelho
  const itens = p.itens || [{ tipo: 'P13', quantidade: p.quantidade }];
  const doDono = somaDe(precos, itens, 'valor');
  const minimo = somaDe(precos, itens, 'minimo');
  const locais = itens.map((i) => lerLocal(`butigas-preco-${i.tipo}`, i.tipo === 'P13' ? lerLocal('butigas-preco-unitario', 120) : null));
  const [valor, setValor] = useState(doDono != null ? emReais(doDono)
    : locais.every(Boolean) ? emReais(locais.reduce((soma, preco, n) => soma + preco * itens[n].quantidade, 0)) : '');
  const [tempo, setTempo] = useState(tempoInicial);
  const [maisTempos, setMaisTempos] = useState(tempo > 60);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(null);

  async function enviar(e) {
    e.preventDefault(); setErro(null);
    const v = Number(String(valor).replace(/\./g, '').replace(',', '.'));
    if (!v || v <= 0) { setErro('Informe o valor total.'); return; }
    if (atendente && minimo != null && v < minimo) { setErro(`O valor mínimo que o dono definiu é ${moeda(minimo)}.`); return; }
    setOcupado(true);
    try {
      await rpc(sb, 'enviar_oferta', { p_pedido_id: p.pedido_id, p_valor: v, p_tempo_min: tempo });
      // Com vários tipos, o total não diz o preço de cada um
      if (itens.length === 1) gravarLocal(`butigas-preco-${itens[0].tipo}`, v / itens[0].quantidade);
      gravarLocal('butigas-tempo-padrao', tempo);
      onEnviado();
    } catch (err) { setErro(mensagemErro(err)); } finally { setOcupado(false); }
  }

  const itensTexto = itens.map((i) => `${i.quantidade} × ${ehAgua(i.tipo) ? 'Água 20 L' : i.tipo}`).join(' + ');
  return (
    <div className="cartao pedido-cartao">
      {/* Uma linha: onde, quanto e quanto tempo falta */}
      <div className="pedido-cabeca">
        <div className="pedido-onde">
          <strong>{p.bairro}</strong>
          <small className="suave">{p.municipio} · {String(p.distancia_km).replace('.', ',')} km</small>
        </div>
        <span className="selo selo-chama pedido-itens">{itensTexto}</span>
        {restante > 0
          ? <span className={`tempo-restante ${restante < 45 ? 'acabando' : ''}`} title={`${p.total_ofertas} de 3 ofertas já enviadas`}><Timer size={16} />{mmss(restante)}<small>{p.total_ofertas}/3</small></span>
          : p.minha_oferta_status === 'pendente' && <span className="suave pedido-aguarda">Cliente escolhendo…</span>}
      </div>

      {p.minha_oferta_valor != null ? (
        <div className={`pedido-minha ${p.minha_oferta_status === 'expirada' ? 'expirou' : ''}`}>
          <Check size={16} />Sua oferta: <strong>{moeda(p.minha_oferta_valor)}</strong> em {p.minha_oferta_tempo} min
          {p.minha_oferta_status === 'pendente' ? ' · aguardando o cliente' : p.minha_oferta_status === 'expirada' ? ' · expirou' : ''}
        </div>
      ) : p.pode_ofertar && restante > 0 ? (
        <form noValidate className="oferta-form" onSubmit={enviar}>
          <label className="oferta-valor"><span>R$</span>
            <input inputMode="decimal" aria-label="Valor total da oferta, em reais" placeholder="Valor total" value={valor} onChange={(e) => setValor(e.target.value.replace(/[^\d,.]/g, ''))} />
          </label>
          {minimo != null && <small className="oferta-minimo">{atendente ? 'Você pode baixar até' : 'Seu mínimo:'} <strong>{moeda(minimo)}</strong></small>}
          <div className="tempos" role="group" aria-label="Tempo estimado de entrega, em minutos">
            {temposAte(maisTempos ? TEMPO_MAX : 60).map((t) => (
              <button type="button" key={t} className={tempo === t ? 'ativo' : ''} aria-pressed={tempo === t} aria-label={`${t} minutos`} onClick={() => setTempo(t)}>{t}<small>min</small></button>
            ))}
            {!maisTempos && <button type="button" className="tempos-mais" aria-label="Mais de 60 minutos" onClick={() => setMaisTempos(true)}><Plus size={16} /></button>}
          </div>
          <button className="btn oferta-enviar" disabled={ocupado}><Send size={16} />{ocupado ? 'Enviando…' : 'Ofertar'}</button>
          {erro && <div className="aviso aviso-erro oferta-erro">{erro}</div>}
        </form>
      ) : (
        p.motivo && <small className="suave">{MOTIVO[p.motivo] || ''}</small>
      )}
    </div>
  );
}
