import { useRef, useState } from 'react';
import { Check, Infinity as SemFim, CalendarDays } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import Selecao from '../../components/Selecao.jsx';
import { Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useRascunho } from '../../lib/aoVivo.js';
import { mensagemErro } from '../../lib/erros.js';
import Atendimento, { DIAS, SEMANA } from './Atendimento.jsx';

const HORAS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const PADRAO = DIAS.map((_, i) => ({ aberto: i !== 0, inicio: '08:00', fim: i === 6 ? '14:00' : '19:00' }));
// Dia de hoje em Brasília (0 = domingo), o mesmo fuso usado no banco
const diaDeHoje = () => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  .indexOf(new Date().toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/Sao_Paulo' }));

const dia24h = (d) => d.inicio === d.fim; // no banco, 24 horas é o mesmo horário nos dois campos

// /empresa/horarios — o dono define o horário de cada dia da semana
export default function Horarios() {
  const { sb, perfil, recarregarPerfil } = useOutletContext();
  const salvo = perfil.revenda.horarios;
  const [porDia, setPorDia] = useState(true);
  const [dias, setDias] = useRascunho(salvo || PADRAO);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const antes = useRef({}); // horário de cada dia antes de ligar o 24h, para voltar ao desligar
  const hoje = diaDeHoje();

  const mudou = porDia ? !salvo || dias.some((d, i) => ['aberto', 'inicio', 'fim'].some((k) => d[k] !== salvo[i][k])) : Boolean(salvo);
  const mudar = (i, campos) => { setMsg(null); setDias((l) => l.map((d, j) => (j === i ? { ...d, ...campos } : d))); };
  const alternar24h = (i) => {
    const { inicio, fim } = dias[i];
    if (dia24h(dias[i])) { mudar(i, antes.current[i] || { inicio: PADRAO[i].inicio, fim: PADRAO[i].fim }); return; }
    antes.current[i] = { inicio, fim };
    mudar(i, { inicio: '00:00', fim: '00:00' });
  };

  async function salvar() {
    setOcupado(true); setMsg(null);
    try {
      await rpc(sb, 'definir_horarios', { p_horarios: porDia ? dias : null });
      await recarregarPerfil();
      setMsg({ tipo: 'ok', texto: porDia ? 'Horários salvos. Já estão valendo.' : 'Salvo. O depósito atende a qualquer hora, todos os dias.' });
    } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); } finally { setOcupado(false); }
  }

  return (
    <div>
      <h1>Horários de atendimento</h1>
      <Atendimento perfil={perfil} />
      <div className="cartao">
        <div className="modo-horario mb" role="radiogroup" aria-label="Como o depósito atende">
          {[[true, CalendarDays, 'Por dia da semana'], [false, SemFim, 'Sempre aberto']].map(([valor, Icone, nome]) => (
            <button key={nome} type="button" role="radio" aria-checked={porDia === valor} className={porDia === valor ? 'ativo' : ''}
              onClick={() => { setPorDia(valor); setMsg(null); }}><Icone size={20} />{nome}</button>
          ))}
        </div>
        {porDia ? (
          <>
            {!salvo && <Aviso>Você ainda não salvou horários: por enquanto o depósito atende a qualquer hora. Ajuste os dias abaixo e salve.</Aviso>}
            <p className="suave">Fora destes horários o depósito não recebe pedidos novos. Horário de Brasília.</p>
            <div className="horarios">
              {SEMANA.map((i) => {
                const d = dias[i];
                return (
                  <div key={i} className={`horario-dia${d.aberto ? '' : ' fechado'}${i === hoje ? ' hoje' : ''}`}>
                    <div className="horario-nome">
                      <button type="button" role="switch" aria-checked={d.aberto} aria-label={`Atender ${DIAS[i].toLowerCase()}`}
                        className={`interruptor${d.aberto ? ' ligado' : ''}`} onClick={() => mudar(i, { aberto: !d.aberto })}>
                        <span className="interruptor-bola">{d.aberto && <Check size={14} strokeWidth={3} />}</span>
                      </button>
                      <strong>{DIAS[i]}{i === hoje && <small>Hoje</small>}</strong>
                    </div>
                    {d.aberto && (
                      <label className="horario-24h"><span>24h</span>
                        <button type="button" role="switch" aria-checked={dia24h(d)} aria-label={`${DIAS[i]}: atender 24 horas`}
                          className={`interruptor${dia24h(d) ? ' ligado' : ''}`} onClick={() => alternar24h(i)}>
                          <span className="interruptor-bola">{dia24h(d) && <Check size={14} strokeWidth={3} />}</span>
                        </button>
                      </label>
                    )}
                    {!d.aberto ? <span className="suave">Fechado</span> : dia24h(d) ? <span className="horario-faixa suave">Aberto o dia todo</span> : (
                      <div className="horario-faixa">
                        <Selecao value={d.inicio} onChange={(e) => mudar(i, { inicio: e.target.value })} aria-label={`${DIAS[i]}: abre às`}>
                          {HORAS.filter((h) => h !== d.fim).map((h) => <option key={h} value={h}>{h}</option>)}
                        </Selecao>
                        <span className="suave">às</span>
                        <Selecao value={d.fim} onChange={(e) => mudar(i, { fim: e.target.value })} aria-label={`${DIAS[i]}: fecha às`}>
                          {HORAS.filter((h) => h !== d.inicio).map((h) => <option key={h} value={h}>{h}</option>)}
                        </Selecao>
                      </div>
                    )}
                    {d.aberto && d.fim < d.inicio && <small className="suave horario-nota">até o dia seguinte</small>}
                  </div>
                );
              })}
            </div>
            <p className="suave mt" style={{ fontSize: '0.88rem' }}>Fecha depois da meia-noite? 18:00 às 02:00 vale até as 2h do dia seguinte. Atende o dia todo? Ligue o 24h daquele dia.</p>
            {dias.every((d) => !d.aberto) && <Aviso tipo="alerta">Com todos os dias fechados, o depósito não recebe nenhum pedido.</Aviso>}
          </>
        ) : (
          <p className="suave">O depósito recebe pedidos a qualquer hora, todos os dias. Para fechar em algum dia ou horário, use “Por dia da semana”.</p>
        )}
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        <button type="button" className="btn btn-bloco btn-gigante" disabled={ocupado || !mudou} onClick={salvar}>
          {ocupado ? 'Salvando…' : mudou ? 'Salvar horários' : <><Check />Horários salvos</>}
        </button>
      </div>
    </div>
  );
}
