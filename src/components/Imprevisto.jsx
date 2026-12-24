import { useEffect, useRef, useState } from 'react';
import { Car, Clock, TrafficCone, TriangleAlert, UserRound, UserRoundCheck } from 'lucide-react';
import Modal from './Modal.jsx';
import { mensagemErro } from '../lib/erros.js';
import './imprevisto.css';

export const MOTIVOS = [
  ['veiculo', 'Moto ou carro com problema', Car],
  ['transito', 'Trânsito ou acidente na via', TrafficCone],
  ['outro', 'Outro imprevisto', TriangleAlert],
];
export const textoMotivo = (m) => (MOTIVOS.find(([k]) => k === m) || MOTIVOS[2])[1];
const TEMPOS = [10, 15, 20, 30, 45, 60];

// "Tive um imprevisto": motivo, tempo a mais e, se quiser, passar a entrega a um colega com vaga.
// carregarColegas() devolve [{ id, nome, entregas }]; enviar({ motivo, min, para }) informa.
export default function Imprevisto({ aberto, onFechar, carregarColegas, enviar }) {
  const [motivo, setMotivo] = useState(null);
  const [min, setMin] = useState(null);
  const [para, setPara] = useState('');
  const [colegas, setColegas] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(null);
  const busca = useRef(carregarColegas);
  busca.current = carregarColegas;

  // Começa do zero a cada vez que abre (a tela por trás pode atualizar sem apagar as escolhas)
  useEffect(() => {
    if (!aberto) return;
    setMotivo(null); setMin(null); setPara(''); setErro(null); setColegas(null);
    Promise.resolve(busca.current?.()).then((c) => setColegas(c || [])).catch(() => setColegas([]));
  }, [aberto]);

  async function confirmar() {
    if (!motivo) return setErro('Escolha o motivo do imprevisto.');
    if (!min) return setErro('Escolha quanto tempo a mais vai levar.');
    setOcupado(true); setErro(null);
    try { await enviar({ motivo, min, para: para || null }); onFechar(); }
    catch (e) { setErro(mensagemErro(e)); } finally { setOcupado(false); }
  }

  return (
    <Modal aberto={aberto} onFechar={ocupado ? undefined : onFechar} titulo="Tive um imprevisto">
      <p className="suave imprev-intro">O cliente é avisado na hora e escolhe se vai aguardar, cancelar ou fazer um novo pedido. Dá para informar uma vez por entrega.</p>

      <h3 className="imprev-titulo">O que aconteceu?</h3>
      <div className="imprev-opcoes">
        {MOTIVOS.map(([k, t, Ic]) => (
          <button type="button" key={k} className={motivo === k ? 'ativo' : ''} aria-pressed={motivo === k} onClick={() => setMotivo(k)}><Ic size={18} />{t}</button>
        ))}
      </div>

      <h3 className="imprev-titulo"><Clock size={16} />Quanto tempo a mais?</h3>
      <div className="imprev-chips">
        {TEMPOS.map((m) => (
          <button type="button" key={m} className={min === m ? 'ativo' : ''} aria-pressed={min === m} onClick={() => setMin(m)}>+{m} min</button>
        ))}
      </div>

      <h3 className="imprev-titulo">Quem leva a entrega?</h3>
      <div className="imprev-opcoes">
        <button type="button" className={para === '' ? 'ativo' : ''} aria-pressed={para === ''} onClick={() => setPara('')}><UserRoundCheck size={18} />Continuo com a entrega</button>
        {colegas === null && <p className="suave">Buscando colegas com vaga…</p>}
        {colegas?.map((c) => (
          <button type="button" key={c.id} className={para === c.id ? 'ativo' : ''} aria-pressed={para === c.id} onClick={() => setPara(c.id)}>
            <UserRound size={18} /><span>Passar para {c.nome}<small>{c.entregas === 0 ? 'livre agora' : `com ${c.entregas} entrega${c.entregas > 1 ? 's' : ''}`}</small></span>
          </button>
        ))}
        {colegas?.length === 0 && <p className="suave">Nenhum colega com vaga agora.</p>}
      </div>
      {para && <p className="suave imprev-nota">O colega recebe o aviso e precisa aceitar a entrega. Combine com ele onde pegar o gás.</p>}

      {erro && <p className="aviso-campo">{erro}</p>}
      <div className="pilha mt">
        <button type="button" className="btn btn-bloco" onClick={confirmar} disabled={ocupado}>{ocupado ? <><span className="girando-mini" />Avisando…</> : 'Avisar o cliente'}</button>
        <button type="button" className="btn btn-sec btn-bloco" onClick={onFechar} disabled={ocupado}>Voltar</button>
      </div>
    </Modal>
  );
}
