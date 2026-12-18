import { useEffect, useState } from 'react';
import { CircleCheck } from 'lucide-react';
import { Link, useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { mensagemCodigo } from './mensagens.js';
import { useRelogio } from '../../lib/hooks.js';
import { haQuanto, telefoneBonito, urlWhatsApp } from '../../lib/formatar.js';

const VALIDADE_MIN = 10;
const VALIDADE_EMPRESA_MIN = 2 * 24 * 60; // o código da revenda vale até pedirem outro; o pedido fica 2 dias na lista
const deEmpresa = (o) => o.tipo === 'empresa' || o.tipo === 'empresa_negado';
const validade = (o) => (deEmpresa(o) ? VALIDADE_EMPRESA_MIN : VALIDADE_MIN);
const mensagem = (codigo) => `Seu código Butigás é ${codigo}. Nunca compartilhe este código.`;

export default function Otp() {
  const { sb } = useOutletContext();
  const agora = useRelogio();
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState(null);
  const [verEnviados, setVerEnviados] = useState(false);
  const [nomes, setNomes] = useState({}); // telefone -> nome do depósito, para a mensagem

  async function carregar() {
    try {
      const desde = new Date(Date.now() - VALIDADE_EMPRESA_MIN * 60 * 1000).toISOString();
      const { data, error } = await sb.from('otp_pendentes').select('*').gte('criado_em', desde)
        .or('tipo.is.null,tipo.neq.empresa_trocado')
        .order('criado_em', { ascending: false }).limit(100);
      if (error) throw error;
      setLista(data); setErro(null);
      buscarNomes(data);
    } catch (e) { setErro(e); }
  }

  async function buscarNomes(itens) {
    const tels = [...new Set((itens || []).filter(deEmpresa).map((o) => o.telefone))];
    if (!tels.length) return;
    const { data } = await sb.from('revenda_membros').select('telefone, revendas(nome)').in('telefone', tels);
    if (data) setNomes((n) => ({ ...n, ...Object.fromEntries(data.map((m) => [m.telefone, m.revendas?.nome])) }));
  }

  useEffect(() => {
    carregar();
    const canal = sb.channel('admin-otp')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'otp_pendentes' }, (p) => {
        // Código novo de empresa substitui o anterior do mesmo número
        const trocado = (o) => deEmpresa(p.new) && deEmpresa(o) && o.telefone === p.new.telefone;
        setLista((l) => [p.new, ...(l || []).filter((o) => !trocado(o))]);
        buscarNomes([p.new]);
        try { navigator.vibrate?.(200); } catch { /* */ }
      })
      .subscribe();
    return () => { sb.removeChannel(canal); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useAoVivo(sb, ['otp_pendentes'], carregar); // marcado como enviado em outro aparelho também some daqui

  async function marcar(o) {
    await rpc(sb, 'marcar_otp_enviado', { p_id: o.id });
    setLista((l) => l.map((x) => (x.id === o.id ? { ...x, enviado_em: new Date().toISOString() } : x)));
  }

  if (erro && !lista) return <Erro erro={erro} onTentar={carregar} />;
  if (!lista) return <Carregando />;
  // Códigos de cliente somem depois de 1 hora; os de empresa valem o dia todo
  const visiveis = lista.filter((o) => (verEnviados || !o.enviado_em)
    && (agora - new Date(o.criado_em).getTime()) / 60000 < Math.max(60, validade(o)));

  return (
    <div>
      <div className="cabecalho-pagina"><h1>Códigos OTP para enviar</h1></div>
      <p className="suave">
        Os códigos vão sozinhos por SMS e aparecem aqui como “enviado por SMS”. Se o SMS falhar, o código fica pendente:
        toque em “Enviar no WhatsApp” e a mensagem já vai pronta. Os códigos de cliente valem {VALIDADE_MIN} minutos e os de empresa, até a empresa pedir outro.
        Quando um número não pode receber código, o motivo aparece aqui.
      </p>
      <label className="linha mb" style={{ gap: '0.4rem' }}>
        <input type="checkbox" checked={verEnviados} onChange={(e) => setVerEnviados(e.target.checked)} /> Mostrar já enviados
      </label>
      {visiveis.length === 0 ? <Vazio icone={CircleCheck} titulo="Nenhum código aguardando envio" /> : <div className="grade-cartoes">{visiveis.map((o) => {
        const vencido = agora - new Date(o.criado_em).getTime() > validade(o) * 60000 && !deEmpresa(o);
        if (o.tipo === 'empresa_negado') {
          return (
            <div key={o.id} className={`cartao otp-cartao ${o.enviado_em ? 'velho' : ''}`}>
              <div>
                <span className="selo selo-erro">Código não gerado</span>
                <h2 className="mt">{telefoneBonito(o.telefone)}</h2>
                <p>Este número {o.motivo}</p>
                <small className="suave">Pediu {haQuanto(o.criado_em, agora)}</small>
              </div>
              <div className="linha">
                <Link className="btn" to="/admin/revendas">Depósitos</Link>
                {!o.enviado_em && <button type="button" className="btn btn-sec" onClick={() => marcar(o)}>Dispensar</button>}
              </div>
            </div>
          );
        }
        return (
          <div key={o.id} className={`cartao otp-cartao ${vencido || o.enviado_em ? 'velho' : ''}`}>
            <div>
              <div className="otp-codigo">{o.codigo}</div>
              <div>{telefoneBonito(o.telefone)}</div>
              <small className="suave">
                {haQuanto(o.criado_em, agora)}{o.tipo === 'empresa' ? ' · depósito' : o.tipo ? ` · ${o.tipo}` : ''}
                {vencido && ' · vencido'}{o.enviado_em && (o.enviado_via === 'sms' ? ' · enviado por SMS' : ' · enviado')}
              </small>
            </div>
            <div className="linha">
              {/* Abrir o WhatsApp com a mensagem pronta já conta como enviado */}
              <a className="btn btn-ok" target="_blank" rel="noreferrer" onClick={() => { if (!o.enviado_em) marcar(o).catch(() => {}); }}
                href={urlWhatsApp(o.telefone, o.tipo === 'empresa' ? mensagemCodigo(nomes[o.telefone] || null, o.telefone, o.codigo) : mensagem(o.codigo))}>{o.enviado_em ? 'Enviar de novo' : 'Enviar no WhatsApp'}</a>
            </div>
          </div>
        );
      })}</div>}
    </div>
  );
}
