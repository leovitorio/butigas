import { useEffect, useRef, useState } from 'react';
import { CircleCheck, Copy, House, Lock, MessageCircle, Nfc, ScanLine, Smartphone, TriangleAlert } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Aviso } from '../../components/Estados.jsx';
import { SITE_ABERTO } from '../../lib/site.js';
import { LINK_PEDIR_DE_NOVO } from '../../lib/links.js';

// Gravar etiquetas NFC (Web NFC: só o Chrome do Android grava pelo navegador).
// O admin escolhe para onde a etiqueta leva: o site principal ou o Jãozin já no "Pedir de novo"
// (sem pedido anterior no aparelho, o Jãozin começa um pedido novo).
// Travar a etiqueta (somente leitura) está desligado: sem trava, dá para regravar se precisar.
// Para voltar a oferecer a opção na tela, troque para true.
const PERMITIR_TRAVAR = false;
const temNfc = typeof window !== 'undefined' && 'NDEFReader' in window;

const DESTINOS = {
  site: {
    Icone: House, nome: 'Site principal',
    texto: 'Abre a página inicial do Butigás.',
    link: () => `${SITE_ABERTO}/`,
  },
  repetir: {
    Icone: MessageCircle, nome: 'Jãozin: Pedir de novo',
    texto: 'Abre o Jãozin repetindo o último pedido do aparelho. Sem pedido anterior, já começa um pedido novo.',
    link: () => `${SITE_ABERTO}/?jaozin=${LINK_PEDIR_DE_NOVO}`,
  },
};

// Qual destino um link gravado representa (para conferir uma etiqueta)
function destinoDoLink(url) {
  try {
    const u = new URL(url);
    const deste = (u.origin + u.pathname).replace(/\/$/, '') === SITE_ABERTO;
    if (!deste) return { outro: true, deOutroEndereco: u.pathname.replace(/\/$/, '') === new URL(SITE_ABERTO).pathname.replace(/\/$/, '') };
    if (u.searchParams.get('jaozin') === LINK_PEDIR_DE_NOVO) return { chave: 'repetir' };
    return { chave: 'site' };
  } catch { return { outro: true }; }
}

const ERROS_NFC = {
  NotAllowedError: 'Permissão de NFC negada. Toque no cadeado da barra de endereço e libere o NFC para este site.',
  NotSupportedError: 'Este aparelho não tem NFC ou ele está desligado. Ligue o NFC nas configurações do celular.',
  NetworkError: 'A etiqueta saiu de perto antes de terminar. Encoste de novo e segure por 1 segundo.',
  AbortError: 'Gravação cancelada.',
  InvalidStateError: 'Esta etiqueta está travada e não aceita gravação.',
};
const erroNfc = (e) => ERROS_NFC[e?.name] || e?.message || 'Não foi possível usar o NFC.';

export default function Etiquetas() {
  useOutletContext();
  const [destino, setDestino] = useState('repetir');
  const [travar, setTravar] = useState(false);
  const [estado, setEstado] = useState('parado'); // parado | gravando | lendo
  const [msg, setMsg] = useState(null);
  const [gravadas, setGravadas] = useState([]);
  const [lida, setLida] = useState(null);
  const cancelar = useRef(null);

  useEffect(() => () => cancelar.current?.abort(), []);
  const link = DESTINOS[destino].link();

  async function gravar() {
    setMsg(null); setLida(null);
    const ctrl = new AbortController(); cancelar.current = ctrl;
    setEstado('gravando');
    try {
      const ndef = new window.NDEFReader();
      await ndef.write({ records: [{ recordType: 'url', data: link }] }, { signal: ctrl.signal, overwrite: true });
      let travou = false;
      if (PERMITIR_TRAVAR && travar && typeof ndef.makeReadOnly === 'function') {
        try { await ndef.makeReadOnly({ signal: ctrl.signal }); travou = true; } catch { /* gravou, mas não travou */ }
      }
      setGravadas((g) => [{ id: Date.now(), destino, travou, em: new Date() }, ...g]);
      setMsg({ tipo: 'ok', texto: `Etiqueta gravada: ${DESTINOS[destino].nome}${PERMITIR_TRAVAR && travar ? (travou ? ', travada' : ', mas não foi possível travar') : ''}. Encoste a próxima.` });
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
      ndef.onreading = (ev) => {
        ctrl.abort(); setEstado('parado'); cancelar.current = null;
        const dec = new TextDecoder();
        const url = ev.message.records.filter((r) => r.recordType === 'url' || r.recordType === 'absolute-url').map((r) => dec.decode(r.data))[0] || null;
        setLida({ url, ...(url ? destinoDoLink(url) : {}) });
      };
    } catch (e) {
      setEstado('parado'); cancelar.current = null;
      if (e?.name !== 'AbortError') setMsg({ tipo: 'erro', texto: erroNfc(e) });
    }
  }

  function parar() { cancelar.current?.abort(); setEstado('parado'); }
  const copiar = () => navigator.clipboard?.writeText(link).then(() => setMsg({ tipo: 'ok', texto: 'Link copiado.' }));

  return (
    <div className="pilha">
      <h1 className="ic-texto"><Nfc size={26} />Etiquetas NFC</h1>
      <p className="suave">Escolha para onde a etiqueta leva e grave. Quem encostar o celular nela abre o Butigás direto nesse lugar.</p>

      {!temNfc && (
        <Aviso tipo="alerta">
          <strong>Este navegador não grava NFC.</strong> Abra esta tela no <strong>Chrome do Android</strong>, com o NFC ligado.
          No iPhone, copie o link abaixo e grave pelo app NFC Tools (Escrever → URL).
        </Aviso>
      )}

      <div className="colunas">
        <div className="cartao pilha">
          <h2 className="ic-texto"><Smartphone size={20} />Gravar etiqueta</h2>
          <div className="etiqueta-destinos" role="radiogroup" aria-label="Para onde a etiqueta leva">
            {Object.entries(DESTINOS).map(([k, d]) => (
              <button type="button" key={k} role="radio" aria-checked={destino === k} disabled={estado !== 'parado'}
                className={`etiqueta-destino ${destino === k ? 'ativo' : ''}`} onClick={() => { setDestino(k); setMsg(null); }}>
                <d.Icone size={22} aria-hidden="true" />
                <span><strong>{d.nome}</strong><small>{d.texto}</small></span>
              </button>
            ))}
          </div>
          <small className="suave quebra">Link gravado: {link}</small>

          {PERMITIR_TRAVAR && (
            <label className="linha" style={{ gap: '0.5rem', alignItems: 'flex-start' }}>
              <input type="checkbox" checked={travar} onChange={(e) => setTravar(e.target.checked)} disabled={estado !== 'parado'} style={{ marginTop: '0.25rem' }} />
              <span><Lock size={15} /> Travar a etiqueta depois de gravar<br />
                <small className="suave">Ninguém consegue regravar com outro link. Não tem como desfazer.</small></span>
            </label>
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
              <button type="button" className="btn btn-sec" disabled={estado !== 'parado'} onClick={copiar}><Copy size={17} />Copiar link</button>
            </div>
          )}
          {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        </div>

        <div className="cartao pilha">
          <h2 className="ic-texto"><ScanLine size={20} />Conferir etiqueta</h2>
          <p className="suave">Encoste uma etiqueta para ver para onde ela leva.</p>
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
            !lida.url ? <Aviso tipo="alerta">Etiqueta vazia ou sem link.</Aviso>
              : lida.chave ? <Aviso tipo="ok"><CircleCheck size={16} /> Leva para <strong>{DESTINOS[lida.chave].nome}</strong>.</Aviso>
                : (
                  <Aviso tipo="alerta"><TriangleAlert size={16} /> {lida.deOutroEndereco
                    ? 'É um link do Butigás, mas de outro endereço do site (por exemplo, um teste).'
                    : 'Esta etiqueta leva para outro link.'} <span className="quebra">{lida.url}</span></Aviso>
                )
          )}
        </div>
      </div>

      {gravadas.length > 0 && (
        <div className="cartao">
          <h2>Gravadas agora ({gravadas.length})</h2>
          <div className="tabela-rolagem">
            <table className="tabela">
              <thead><tr><th>Destino</th>{PERMITIR_TRAVAR && <th>Travada</th>}<th>Hora</th></tr></thead>
              <tbody>
                {gravadas.map((g) => (
                  <tr key={g.id}><td>{DESTINOS[g.destino].nome}</td>{PERMITIR_TRAVAR && <td>{g.travou ? 'Sim' : 'Não'}</td>}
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
