import { useEffect, useState } from 'react';
import { CircleCheck } from 'lucide-react';
import { Link, useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { mensagemCodigo } from './prospects-comum.js';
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

  async function carregar() {
    try {
      const desde = new Date(Date.now() - VALIDADE_EMPRESA_MIN * 60 * 1000).toISOString();
      const { data, error } = await sb.from('otp_pendentes').select('*').gte('criado_em', desde)
        .or('tipo.is.null,tipo.neq.empresa_trocado')
        .order('criado_em', { ascending: false }).limit(100);
      if (error) throw error;
      setLista(data); setErro(null);
    } catch (e) { setErro(e); }
  }

  useEffect(() => {
    carregar();
    const canal = sb.channel('admin-otp')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'otp_pendentes' }, (p) => {
        // Código novo de empresa substitui o anterior do mesmo número
        const trocado = (o) => deEmpresa(p.new) && deEmpresa(o) && o.telefone === p.new.telefone;
        setLista((l) => [p.new, ...(l || []).filter((o) => !trocado(o))]);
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
        Fase 1 (envio manual): cada código aparece aqui na hora. Toque em “Abrir WhatsApp”, envie a mensagem pronta
        e marque como enviado. Os códigos de cliente valem {VALIDADE_MIN} minutos e os de empresa, até a empresa pedir outro.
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
                <Link className="btn" to="/admin/prospeccao">Prospecção</Link>
                <Link className="btn btn-sec" to="/admin/revendas">Revendas</Link>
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
                {haQuanto(o.criado_em, agora)}{o.tipo === 'empresa' ? ' · revenda' : o.tipo ? ` · ${o.tipo}` : ''}
                {vencido && ' · vencido'}{o.enviado_em && ' · enviado'}
              </small>
            </div>
            <div className="linha">
              <a className="btn btn-ok" target="_blank" rel="noreferrer"
                href={urlWhatsApp(o.telefone, o.tipo === 'empresa' ? mensagemCodigo('sua revenda', o.telefone, o.codigo) : mensagem(o.codigo))}>Abrir WhatsApp</a>
              {!o.enviado_em && <button type="button" className="btn btn-sec" onClick={() => marcar(o)}>Marcar enviado</button>}
            </div>
          </div>
        );
      })}</div>}
    </div>
  );
}
