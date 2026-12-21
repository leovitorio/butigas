import { useEffect, useRef, useState } from 'react';
import { CircleCheck, Copy, Lock, Nfc, ScanLine, Smartphone, TriangleAlert } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { mensagemErro } from '../../lib/erros.js';
import { SITE_ABERTO } from '../../lib/site.js';

// Gravar etiquetas NFC (Web NFC: só o Chrome do Android grava pelo navegador).
// Cada etiqueta recebe o link do ímã, /t/CÓDIGO: encostar o celular abre o pedido daquele endereço.
// Travar a etiqueta (somente leitura) está desligado: sem trava, dá para regravar se precisar.
// Para voltar a oferecer a opção na tela, troque para true.
const PERMITIR_TRAVAR = false;
const temNfc = typeof window !== 'undefined' && 'NDEFReader' in window;
const linkDo = (codigo) => `${SITE_ABERTO}/t/${codigo}`;
const loteDeHoje = () => `NFC-${new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace(/-/g, '')}`;
const codigoDoLink = (url) => String(url || '').match(/\/t\/([A-Z0-9]{4,})\b/i)?.[1]?.toUpperCase() || null;

const ERROS_NFC = {
  NotAllowedError: 'Permissão de NFC negada. Toque no cadeado da barra de endereço e libere o NFC para este site.',
  NotSupportedError: 'Este aparelho não tem NFC ou ele está desligado. Ligue o NFC nas configurações do celular.',
  NetworkError: 'A etiqueta saiu de perto antes de terminar. Encoste de novo e segure por 1 segundo.',
  AbortError: 'Gravação cancelada.',
  InvalidStateError: 'Esta etiqueta está travada e não aceita gravação.',
};
const erroNfc = (e) => ERROS_NFC[e?.name] || e?.message || 'Não foi possível usar o NFC.';

export default function Etiquetas() {
  const { sb } = useOutletContext();
  const [lote, setLote] = useState(loteDeHoje);
  const [codigo, setCodigo] = useState(null);   // código da próxima etiqueta (gerado uma vez, reaproveitado até gravar)
  const [travar, setTravar] = useState(false);
  const [estado, setEstado] = useState('parado'); // parado | gravando | lendo
  const [msg, setMsg] = useState(null);
  const [gravadas, setGravadas] = useState([]);
  const [lida, setLida] = useState(null);
  const cancelar = useRef(null);

  useEffect(() => () => cancelar.current?.abort(), []);

  async function proximoCodigo() {
    if (codigo) return codigo;
    const r = await rpc(sb, 'gerar_tags', { p_quantidade: 1, p_lote: lote.trim() || null });
    const novo = (Array.isArray(r) ? r[0]?.codigo : r?.codigo) || null;
    if (!novo) throw new Error('Não foi possível gerar o código.');
    setCodigo(novo);
    return novo;
  }

  async function gravar() {
    setMsg(null); setLida(null);
    let cod;
    try { cod = await proximoCodigo(); } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); return; }
    const ctrl = new AbortController(); cancelar.current = ctrl;
    setEstado('gravando');
    try {
      const ndef = new window.NDEFReader();
      await ndef.write({ records: [{ recordType: 'url', data: linkDo(cod) }] }, { signal: ctrl.signal, overwrite: true });
      let travou = false;
      if (PERMITIR_TRAVAR && travar && typeof ndef.makeReadOnly === 'function') {
        try { await ndef.makeReadOnly({ signal: ctrl.signal }); travou = true; } catch { /* gravou, mas não travou */ }
      }
      setGravadas((g) => [{ codigo: cod, travou, em: new Date() }, ...g]);
      setCodigo(null); // a próxima etiqueta recebe um código novo
      setMsg({ tipo: 'ok', texto: `Etiqueta gravada com o código ${cod}${PERMITIR_TRAVAR && travar ? (travou ? ' e travada' : ', mas não foi possível travar') : ''}. Encoste a próxima.` });
    } catch (e) {
      if (e?.name !== 'AbortError') setMsg({ tipo: 'erro', texto: erroNfc(e) });
    } finally { setEstado('parado'); cancelar.current = null; }
  }

  async function ler() {
    setMsg(null); setLida(null);
    const ctrl = new AbortController(); cancelar.current = ctrl;
    setEstado('lendo');
    try {
      const ndef = new window.NDEFReader();
      await ndef.scan({ signal: ctrl.signal });
      ndef.onreadingerror = () => setMsg({ tipo: 'erro', texto: 'Não deu para ler. Encoste de novo.' });
      ndef.onreading = async (ev) => {
        ctrl.abort(); setEstado('parado'); cancelar.current = null;
        const dec = new TextDecoder();
        const urls = ev.message.records.filter((r) => r.recordType === 'url' || r.recordType === 'absolute-url').map((r) => dec.decode(r.data));
        const cod = codigoDoLink(urls[0]);
        let tag = null;
        if (cod) {
          const { data } = await sb.from('tags').select('*').eq('codigo', cod).maybeSingle();
          tag = data;
        }
        setLida({ url: urls[0] || null, codigo: cod, tag, serie: ev.serialNumber });
      };
    } catch (e) {
      setEstado('parado'); cancelar.current = null;
      if (e?.name !== 'AbortError') setMsg({ tipo: 'erro', texto: erroNfc(e) });
    }
  }

  function parar() { cancelar.current?.abort(); setEstado('parado'); }
  const copiar = (t) => navigator.clipboard?.writeText(t).then(() => setMsg({ tipo: 'ok', texto: 'Link copiado.' }));

  return (
    <div className="pilha">
      <h1 className="ic-texto"><Nfc size={26} />Etiquetas NFC</h1>
      <p className="suave">Cada etiqueta recebe o link de um ímã novo. Quem encostar o celular nela abre o pedido daquele endereço, como no QR code.</p>

      {!temNfc && (
        <Aviso tipo="alerta">
          <strong>Este navegador não grava NFC.</strong> Abra esta tela no <strong>Chrome do Android</strong>, com o NFC ligado.
          No iPhone, gere o link abaixo e grave pelo app NFC Tools (Escrever → URL).
        </Aviso>
      )}

      <div className="colunas">
        <div className="cartao pilha">
          <h2 className="ic-texto"><Smartphone size={20} />Gravar etiqueta</h2>
          <label className="campo"><span>Lote</span>
            <input value={lote} maxLength={40} onChange={(e) => setLote(e.target.value)} disabled={estado !== 'parado'} />
          </label>
          {PERMITIR_TRAVAR && (
          <label className="linha" style={{ gap: '0.5rem', alignItems: 'flex-start' }}>
            <input type="checkbox" checked={travar} onChange={(e) => setTravar(e.target.checked)} disabled={estado !== 'parado'} style={{ marginTop: '0.25rem' }} />
            <span><Lock size={15} /> Travar a etiqueta depois de gravar<br />
              <small className="suave">Ninguém consegue regravar com outro link. Não tem como desfazer.</small></span>
          </label>
          )}

          {codigo && (
            <div className="etiqueta-codigo">
              <small className="suave">Próxima etiqueta</small>
              <strong>{codigo}</strong>
              <small className="suave quebra">{linkDo(codigo)}</small>
            </div>
          )}

          {estado === 'gravando' ? (
            <div className="etiqueta-espera" aria-live="polite">
              <span className="etiqueta-pulso" aria-hidden="true"><Nfc size={34} /></span>
              <strong>Encoste a etiqueta na parte de trás do celular</strong>
              <button type="button" className="btn btn-sec btn-peq" onClick={parar}>Cancelar</button>
            </div>
          ) : (
            <div className="linha" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <button type="button" className="btn" disabled={!temNfc || estado !== 'parado'} onClick={gravar}><Nfc size={18} />Gravar etiqueta</button>
              <button type="button" className="btn btn-sec" disabled={estado !== 'parado'}
                onClick={async () => { try { const c = await proximoCodigo(); copiar(linkDo(c)); } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); } }}>
                <Copy size={17} />{codigo ? 'Copiar link' : 'Gerar e copiar link'}
              </button>
            </div>
          )}
          {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        </div>

        <div className="cartao pilha">
          <h2 className="ic-texto"><ScanLine size={20} />Conferir etiqueta</h2>
          <p className="suave">Encoste uma etiqueta para ver qual código está gravado nela.</p>
          {estado === 'lendo' ? (
            <div className="etiqueta-espera" aria-live="polite">
              <span className="etiqueta-pulso" aria-hidden="true"><ScanLine size={34} /></span>
              <strong>Encoste a etiqueta</strong>
              <button type="button" className="btn btn-sec btn-peq" onClick={parar}>Cancelar</button>
            </div>
          ) : (
            <button type="button" className="btn btn-sec" disabled={!temNfc || estado !== 'parado'} onClick={ler}><ScanLine size={18} />Ler etiqueta</button>
          )}
          {lida && (
            lida.codigo ? (
              <Aviso tipo={lida.tag ? 'ok' : 'alerta'}>
                {lida.tag ? <CircleCheck size={16} /> : <TriangleAlert size={16} />} Código <strong>{lida.codigo}</strong>
                {lida.tag
                  ? <> · lote {lida.tag.lote || '—'} · {lida.tag.user_id ? 'endereço já cadastrado' : 'ainda sem cadastro'}</>
                  : ' · este código não existe no Butigás'}
              </Aviso>
            ) : <Aviso tipo="alerta">{lida.url ? `Esta etiqueta tem outro link: ${lida.url}` : 'Etiqueta vazia ou sem link.'}</Aviso>
          )}
        </div>
      </div>

      {gravadas.length > 0 && (
        <div className="cartao">
          <h2>Gravadas agora ({gravadas.length})</h2>
          <div className="tabela-rolagem">
            <table className="tabela">
              <thead><tr><th>Código</th>{PERMITIR_TRAVAR && <th>Travada</th>}<th>Hora</th></tr></thead>
              <tbody>
                {gravadas.map((g) => (
                  <tr key={g.codigo}><td><strong>{g.codigo}</strong></td>{PERMITIR_TRAVAR && <td>{g.travou ? 'Sim' : 'Não'}</td>}
                    <td>{g.em.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
