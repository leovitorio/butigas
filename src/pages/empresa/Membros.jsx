import { useEffect, useState } from 'react';
import Selecao from '../../components/Selecao.jsx';
import { useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Aviso } from '../../components/Estados.jsx';
import { Confirmacao } from '../../components/Modal.jsx';
import { CampoTelefone } from '../../components/Campos.jsx';
import { rpc, ErroApp } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { dataHora, haQuanto, telefoneBonito, telefoneE164 } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';

const PAPEIS = { dono: 'Dono (tudo)', atendente: 'Atendente (oferta e acompanha)', entregador: 'Entregador (só as entregas dele)' };

export default function Membros() {
  const { sb } = useOutletContext();
  const [lista, setLista] = useState(null);
  const [acessos, setAcessos] = useState([]);
  const [erro, setErro] = useState(null);
  const [msg, setMsg] = useState(null);
  const [tel, setTel] = useState('');
  const [nome, setNome] = useState('');
  const [papel, setPapel] = useState('atendente');
  const [ocupado, setOcupado] = useState(false);
  const [desativando, setDesativando] = useState(null);

  async function carregar() {
    try {
      setLista(await rpc(sb, 'membros_da_revenda'));
      setAcessos(await rpc(sb, 'acessos_da_revenda'));
      setErro(null);
    } catch (e) { setErro(e); }
  }
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['revenda_membros', 'acessos'], carregar);

  async function executar(fn, texto) {
    setMsg(null); setOcupado(true);
    try { await fn(); setMsg({ tipo: 'ok', texto }); await carregar(); }
    catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); } finally { setOcupado(false); }
  }

  function adicionar(e) {
    e.preventDefault();
    const e164 = telefoneE164(tel);
    if (!e164) { setMsg({ tipo: 'erro', texto: 'Informe o WhatsApp com DDD.' }); return; }
    executar(async () => {
      await rpc(sb, 'adicionar_membro', { p_telefone: e164, p_papel: papel, p_nome: nome.trim() || null });
      setTel(''); setNome('');
    }, 'Membro adicionado. Ele já pode entrar com o número de WhatsApp.');
  }

  function desativar() {
    const m = desativando;
    setDesativando(null);
    executar(async () => {
      const { data, error } = await sb.functions.invoke('encerrar-sessoes-membro', { body: { membro_id: m.id } });
      if (error) throw error;
      if (data?.erro) throw new ErroApp(data.erro);
    }, 'Membro desativado e desconectado de todos os aparelhos.');
  }

  if (erro && !lista) return <Erro erro={erro} onTentar={carregar} />;
  if (!lista) return <Carregando />;

  return (
    <div>
      <h1>Membros</h1>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <div className="colunas">
        <div className="grade-cartoes">
          {lista.map((m) => (
            <div key={m.id} className={`cartao ${m.ativo ? '' : 'velho'}`}>
              <div className="linha-entre">
                <div>
                  <strong>{m.nome || telefoneBonito(m.telefone)}</strong>{m.sou_eu && <span className="selo selo-chama" style={{ marginLeft: 6 }}>Você</span>}
                  <br /><small className="suave">{telefoneBonito(m.telefone)} · {m.ultimo_acesso ? `acesso ${haQuanto(m.ultimo_acesso)}` : 'nunca entrou'}</small>
                </div>
                {!m.ativo && <span className="selo">Desativado</span>}
              </div>
              {m.ativo ? (
                <div className="pilha mt">
                  <Selecao value={m.papel} disabled={ocupado || m.sou_eu}
                    onChange={(e) => executar(() => rpc(sb, 'alterar_papel_membro', { p_membro_id: m.id, p_papel: e.target.value }), 'Papel atualizado.')}>
                    {Object.entries(PAPEIS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Selecao>
                  {!m.sou_eu && <button type="button" className="btn btn-perigo btn-bloco btn-peq" disabled={ocupado} onClick={() => setDesativando(m)}>Desativar</button>}
                </div>
              ) : (
                <button type="button" className="btn btn-sec btn-peq mt" disabled={ocupado}
                  onClick={() => executar(() => rpc(sb, 'reativar_membro', { p_membro_id: m.id }), 'Membro reativado.')}>Reativar</button>
              )}
            </div>
          ))}
        </div>
        <div className="pilha">
          <form noValidate className="cartao" onSubmit={adicionar}>
            <h2>Adicionar número</h2>
            <CampoTelefone valor={tel} onMudar={setTel} rotulo="WhatsApp" />
            <label className="campo"><span>Nome</span><input value={nome} onChange={(e) => setNome(e.target.value)} /></label>
            <label className="campo"><span>Papel</span>
              <Selecao value={papel} onChange={(e) => setPapel(e.target.value)}>
                {Object.entries(PAPEIS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Selecao>
            </label>
            <button className="btn btn-bloco" disabled={ocupado}>Adicionar</button>
          </form>
          <div className="cartao">
            <h2>Aparelhos que entraram</h2>
            <p className="suave">Cada aparelho novo usado para entrar aparece aqui. Desconfie de acessos que você não reconhece.</p>
            {acessos.length === 0 ? <p className="suave">Nenhum acesso registrado.</p> : acessos.slice(0, 20).map((a, i) => (
              <div key={i} style={{ borderTop: i ? '1px solid var(--borda)' : 'none', padding: '0.5rem 0' }}>
                <strong>{a.nome || telefoneBonito(a.telefone)}</strong> · primeiro acesso {dataHora(a.primeiro_acesso)}
                <br /><small className="suave">{(a.user_agent || '').slice(0, 90)}</small>
              </div>
            ))}
          </div>
        </div>
      </div>
      <Confirmacao aberto={Boolean(desativando)} titulo="Desativar este número?" textoSim="Desativar" perigo
        onSim={desativar} onNao={() => setDesativando(null)}>
        {desativando && <p>{desativando.nome || telefoneBonito(desativando.telefone)} perde o acesso na hora e é desconectado de todos os aparelhos.</p>}
      </Confirmacao>
    </div>
  );
}
