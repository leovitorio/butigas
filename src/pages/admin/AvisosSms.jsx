import { useEffect, useState } from 'react';
import { MessageSquareText } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio } from '../../components/Estados.jsx';
import { Confirmacao } from '../../components/Modal.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { dataHora, telefoneBonito } from '../../lib/formatar.js';

const SITUACAO = {
  fila: ['selo-info', 'Na fila'],
  enviando: ['selo-info', 'Enviando'],
  enviado: ['selo-ok', 'Enviado'],
  erro: ['selo-erro', 'Não saiu'],
  cancelado: ['selo-alerta', 'Cancelado'],
};

// SMS automáticos a depósitos que ainda não ativaram o cadastro, quando há pedido perto deles
export default function AvisosSms() {
  const { sb } = useOutletContext();
  const [d, setD] = useState(null);
  const [erro, setErro] = useState(null);
  const [mexendo, setMexendo] = useState(null);
  const [perguntar, setPerguntar] = useState(null);
  const carregar = () => rpc(sb, 'admin_avisos_sms').then((r) => { setD(r); setErro(null); }).catch(setErro);
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['avisos_sms', 'revendas'], carregar, { rede: false });

  async function parar(x, p) {
    setMexendo(x.revenda_id);
    try { await rpc(sb, 'admin_parar_avisos_sms', { p_revenda_id: x.revenda_id, p_parar: p }); await carregar(); }
    catch (e) { setErro(e); }
    finally { setMexendo(null); setPerguntar(null); }
  }

  if (erro && !d) return <Erro erro={erro} onTentar={carregar} />;
  if (!d) return <Carregando />;

  return (
    <div className="pilha">
      <h1 className="ic-texto"><MessageSquareText size={26} />Avisos por SMS</h1>
      <p className="suave">
        A cada pedido, os {d.por_pedido} depósitos mais perto que ainda não ativaram o cadastro recebem um SMS dizendo que há
        pedidos na região. No máximo {d.max_dia} por dia, 1 por depósito a cada {d.intervalo_dias} dias, das {d.hora_inicio}h
        às {d.hora_fim}h (fora disso fica na fila). Se um depósito responder SAIR, toque em <strong>Não enviar mais</strong>.
      </p>
      <div className="comparacao">
        <div className="metrica"><div className="n">{d.hoje}/{d.max_dia}</div><div className="r">Usados hoje</div></div>
        <div className="metrica"><div className="n">{d.enviados}</div><div className="r">SMS enviados</div></div>
        <div className="metrica"><div className="n">{d.na_fila}</div><div className="r">Na fila</div></div>
        <div className="metrica"><div className="n">{d.ativaram}/{d.depositos_avisados}</div><div className="r">Avisados que ativaram</div></div>
      </div>
      {!d.itens.length ? (
        <Vazio icone={MessageSquareText} titulo="Nenhum SMS enviado ainda">Quando um cliente pedir perto de um depósito que não ativou o cadastro, o aviso aparece aqui.</Vazio>
      ) : (
        <div className="cartao">
          <div className="tabela-rolagem">
            <table className="tabela">
              <thead><tr><th>Depósito</th><th>Celular</th><th>Situação</th><th>Quando</th><th>Cadastro</th><th></th></tr></thead>
              <tbody>
                {d.itens.map((x) => {
                  const [cls, txt] = SITUACAO[x.status] || ['selo-info', x.status];
                  return (
                    <tr key={x.id}>
                      <td>{x.deposito}<br /><small className="suave">{[x.municipio, x.distancia_km != null && `${String(x.distancia_km).replace('.', ',')} km do pedido`].filter(Boolean).join(' · ')}</small></td>
                      <td>{telefoneBonito(x.telefone)}</td>
                      <td><span className={`selo ${cls}`}>{txt}</span></td>
                      <td>{dataHora(x.enviado_em || x.agendado_para)}</td>
                      <td>{x.ativou ? <span className="selo selo-ok">Ativou</span> : <small className="suave">Não ativado</small>}</td>
                      <td>
                        {x.parado
                          ? <button type="button" className="btn btn-sec" disabled={mexendo === x.revenda_id} onClick={() => parar(x, false)}>Voltar a enviar</button>
                          : !x.ativou && <button type="button" className="btn btn-sec" disabled={mexendo === x.revenda_id} onClick={() => setPerguntar(x)}>Não enviar mais</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <Confirmacao aberto={!!perguntar} titulo="Não enviar mais SMS?" textoSim="Não enviar mais" perigo
        ocupado={!!mexendo} onSim={() => parar(perguntar, true)} onNao={() => setPerguntar(null)}>
        {perguntar?.deposito} não vai receber mais esses avisos. Dá para voltar atrás depois.
      </Confirmacao>
    </div>
  );
}
