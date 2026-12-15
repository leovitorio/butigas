import { useEffect, useState } from 'react';
import { Confirmacao } from '../../components/Modal.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { mensagemErro } from '../../lib/erros.js';

// Clientes bloqueados depois de 3 trotes. Só aparece na visão geral quando há algum.
export default function Bloqueados({ sb, onMsg }) {
  const [lista, setLista] = useState([]);
  const [alvo, setAlvo] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  async function carregar() {
    const { data, error } = await sb.from('tags').select('id, nome_cliente, bairro, municipio, trotes').eq('status', 'bloqueada').limit(200);
    if (!error) setLista(data);
  }
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['tags'], carregar);

  async function desbloquear() {
    setOcupado(true);
    try {
      await rpc(sb, 'admin_tag_acao', { p_tag_id: alvo.id, p_acao: 'desbloquear' });
      onMsg({ tipo: 'ok', texto: 'Cliente desbloqueado.' }); carregar();
    } catch (e) { onMsg({ tipo: 'erro', texto: mensagemErro(e) }); } finally { setOcupado(false); setAlvo(null); }
  }
  if (!lista.length) return null;
  return (
    <>
      <h2 className="mt">Clientes bloqueados por trote</h2>
      <div className="tabela-rolagem">
        <table className="tabela">
          <thead><tr><th>Cliente</th><th>Local</th><th>Trotes</th><th>Ações</th></tr></thead>
          <tbody>
            {lista.map((c) => (
              <tr key={c.id}>
                <td>{c.nome_cliente || 'Sem nome'}</td>
                <td>{c.bairro ? `${c.bairro} · ${c.municipio}` : '—'}</td>
                <td>{c.trotes}</td>
                <td><button type="button" className="btn btn-sec btn-peq" onClick={() => setAlvo(c)}>Desbloquear</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Confirmacao aberto={Boolean(alvo)} titulo="Desbloquear este cliente?" ocupado={ocupado} onSim={desbloquear} onNao={() => setAlvo(null)}>
        Ele volta a fazer pedidos e os trotes são zerados.
      </Confirmacao>
    </>
  );
}
