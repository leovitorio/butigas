import { useCallback, useEffect, useState } from 'react';
import { Ban, ChevronLeft, CircleCheck, HeartHandshake, Map, MapPinCheck, Phone, SearchX, Truck } from 'lucide-react';
import { useParams } from 'react-router-dom';
import Marca from '../components/Marca.jsx';
import FormCodigoEntrega from '../components/FormCodigoEntrega.jsx';
import { Aviso, Carregando, Erro, Vazio } from '../components/Estados.jsx';
import { supabase, rpc } from '../lib/supabase.js';
import { minhaLocalizacao } from '../lib/geo.js';
import { useIntervalo, useRelogio, useVisivel } from '../lib/hooks.js';
import { botijoes } from '../lib/botijoes.js';
import { hora, mmss, moeda, telefoneBonito } from '../lib/formatar.js';
import './cliente/cliente.css';

const ABERTA = ['oferta_escolhida', 'em_rota'];

// /e/:token — link que a revenda manda ao entregador. Sem login; não mostra o código do cliente.
export default function Entrega() {
  const { token } = useParams();
  const sb = supabase('publico');
  const visivel = useVisivel();
  const [d, setD] = useState(undefined);
  const [erro, setErro] = useState(null);
  const [erroAcao, setErroAcao] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [gps, setGps] = useState(null);
  const [direto, setDireto] = useState(false); // vai ao código sem marcar as etapas
  const agora = useRelogio(d?.servidor_agora);
  const aberta = ABERTA.includes(d?.status);
  const chegou = Boolean(d?.chegou_em);
  const pedeCodigo = chegou || direto;

  const carregar = useCallback(async () => {
    try { setD(await rpc(sb, 'entrega_por_link', { p_token: token })); setErro(null); } catch (e) { setErro(e); }
  }, [sb, token]);
  useIntervalo(carregar, visivel && (d === undefined || aberta) ? 4000 : null, true);
  // Na porta do cliente, já busca a localização que acompanha a confirmação
  useEffect(() => {
    if (aberta && pedeCodigo) minhaLocalizacao({ timeout: 15000 }).then(setGps).catch(() => setGps(false));
  }, [aberta, pedeCodigo]);

  async function avancar(etapa) {
    setOcupado(true); setErroAcao(null);
    try { setD(await rpc(sb, 'avancar_entrega_link', { p_token: token, p_etapa: etapa })); }
    catch (e) { setErroAcao(e); carregar(); } finally { setOcupado(false); }
  }
  const confirmar = (codigo, local) => rpc(sb, 'confirmar_entrega_link', {
    p_token: token, p_codigo: codigo, p_lat: local?.lat ?? null, p_lng: local?.lng ?? null,
  });

  let conteudo;
  if (erro && d === undefined) conteudo = <Erro erro={erro} onTentar={carregar} />;
  else if (d === undefined) conteudo = <Carregando />;
  else if (d === null) conteudo = <Vazio icone={SearchX} titulo="Este link não vale mais">Peça um novo link ao depósito.</Vazio>;
  else if (d.status === 'entregue') conteudo = <div className="cartao"><Vazio icone={CircleCheck} titulo="Entrega confirmada">Obrigado! Pode fechar esta página.</Vazio></div>;
  else if (!aberta) conteudo = <div className="cartao"><Vazio icone={Ban} titulo="Entrega cancelada">Não precisa mais entregar. Na dúvida, fale com o depósito.</Vazio></div>;
  else {
    const faltam = (new Date(d.prazo_em).getTime() - agora) / 1000;
    const etapa = d.status === 'oferta_escolhida' ? 1 : chegou ? 3 : 2;
    conteudo = (
      <div className="colunas">
        <div className="cartao">
          <div className="linha-entre mb">
            <div><small className="suave">Entrega · {d.revenda_nome}</small><h1 style={{ margin: 0 }}>{botijoes(d)} · {moeda(d.valor)}</h1>{d.desconto_volta > 0 && <small className="pedido-fiel"><HeartHandshake size={14} />Desconto fidelidade: cobre {moeda(d.valor)} (desconto de {moeda(d.desconto_volta)} já aplicado)</small>}</div>
            <span className={`selo ${faltam > 0 ? 'selo-info' : 'selo-erro'}`}>{faltam > 0 ? `Faltam ${mmss(faltam)}` : `Atrasado · prazo ${hora(d.prazo_em)}`}</span>
          </div>
          <div className="endereco-caixa mb">{d.nome_cliente && <><strong>{d.nome_cliente}</strong><br /></>}{d.endereco}</div>
          <a className="btn btn-sec btn-bloco" href={`https://www.google.com/maps/dir/?api=1&destination=${d.lat},${d.lng}`} target="_blank" rel="noreferrer"><Map />Abrir rota no mapa</a>
          {d.telefone_cliente && <a className="btn btn-sec btn-bloco mt" href={`tel:+${d.telefone_cliente}`}><Phone />{telefoneBonito(d.telefone_cliente)}</a>}
        </div>
        <div className="cartao cartao-destaque">
          <ol className="linha-tempo">
            {['Saiu para entrega', 'Chegou no local', 'Entrega confirmada'].map((t, i) => {
              const quando = [d.saiu_em, d.chegou_em][i];
              return <li key={t} className={i + 1 < etapa ? 'feito' : i + 1 === etapa ? 'atual' : ''}>{t}{quando && <small className="suave"> · {hora(quando)}</small>}</li>;
            })}
          </ol>
          {erroAcao && <Erro erro={erroAcao} />}
          {!pedeCodigo && etapa === 1 && <button type="button" className="btn btn-bloco btn-gigante" disabled={ocupado} onClick={() => avancar('saiu')}><Truck />{ocupado ? 'Salvando…' : 'Saiu para entrega'}</button>}
          {!pedeCodigo && etapa === 2 && <button type="button" className="btn btn-bloco btn-gigante" disabled={ocupado} onClick={() => avancar('chegou')}><MapPinCheck />{ocupado ? 'Salvando…' : 'Chegou no local'}</button>}
          {!pedeCodigo && (
            <>
              <button type="button" className="btn btn-ok btn-bloco btn-gigante mt" disabled={ocupado} onClick={() => { setErroAcao(null); setDireto(true); }}><CircleCheck />Confirmar entrega</button>
              <small className="suave centro mt" style={{ display: 'block' }}>Já está com o cliente? Confirme direto com o código. Ele não recebe os avisos das etapas que você pular.</small>
            </>
          )}
          {pedeCodigo && <FormCodigoEntrega travado={d.travado} gps={gps} confirmar={confirmar} onEntregue={carregar} />}
          {direto && !chegou && <button type="button" className="btn btn-texto btn-bloco mt" onClick={() => setDireto(false)}><ChevronLeft size={18} />Voltar às etapas</button>}
        </div>
        {erro && <Aviso tipo="alerta">Sem conexão. Tentando de novo…</Aviso>}
      </div>
    );
  }

  return (
    <div className="pagina">
      <header className="cabecalho"><Marca /></header>
      {conteudo}
    </div>
  );
}
