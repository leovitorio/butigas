import { useEffect, useState } from 'react';
import Selecao from '../../components/Selecao.jsx';
import { FlaskConical, KeyRound, Pencil, Plus, Power, PowerOff, Search, Store, Trash2 } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import Modal from '../../components/Modal.jsx';
import { CampoTelefone } from '../../components/Campos.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo, useRascunho } from '../../lib/aoVivo.js';
import { cnpjBonito, moeda, soDigitos, telefoneBonito, telefoneE164 } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';
import { abrirWhatsAppCom, mensagemCodigo, mensagemConvite } from './mensagens.js';
import IconeWhatsApp from '../../components/IconeWhatsApp.jsx';
import NovaRevenda from './NovaRevenda.jsx';
import RevendaTeste, { erroRevenda } from './RevendaTeste.jsx';

const PAPEIS = { dono: 'Dono', atendente: 'Atendente', entregador: 'Entregador' };
const PAGINA = 60; // cards por vez: a lista pode ter centenas de depósitos
const FILTROS = [
  ['todos', 'Todos', () => true],
  ['aguardando', 'Aguardando 1º acesso', (r) => r.aguardando_validacao],
  ['ativos', 'Ativos', (r) => r.ativa && !r.bloqueada_financeiro],
  ['inativos', 'Inativos', (r) => !r.ativa && !r.aguardando_validacao],
  ['bloqueados', 'Bloqueados', (r) => r.bloqueada_financeiro],
];
// Busca sem acento e sem diferença de maiúsculas; telefone pelos números
const simplificar = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export default function Revendas() {
  const { sb } = useOutletContext();
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState(null);
  const [msg, setMsg] = useState(null);
  const [editando, setEditando] = useState(null);
  const [excluindo, setExcluindo] = useState(null);
  const [criando, setCriando] = useState(false);
  const [criandoTeste, setCriandoTeste] = useState(false);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('todos');
  const [qtd, setQtd] = useState(PAGINA);

  async function carregar() {
    try { setLista(await rpc(sb, 'admin_revendas')); setErro(null); } catch (e) { setErro(e); }
  }
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['revendas', 'revenda_membros', 'pedidos', 'faturas', 'lancamentos'], carregar, { minimo: 15000 }); // lista grande: no máximo a cada 15 s

  async function alternarAtiva(r) {
    const { error } = await sb.from('revendas').update({ ativa: !r.ativa }).eq('id', r.id);
    if (error) setMsg({ tipo: 'erro', texto: error.message });
    else { setMsg({ tipo: 'ok', texto: `${r.nome} ${r.ativa ? 'desativado' : 'ativado'}.` }); carregar(); }
  }

  // Código para o dono entrar (o que está valendo; só gera outro se não houver)
  async function enviarCodigo(r) {
    setMsg(null);
    const dono = r.membros.find((m) => m.ativo && m.papel === 'dono') || r.membros.find((m) => m.ativo);
    if (!dono) { setMsg({ tipo: 'erro', texto: `${r.nome} não tem membro ativo. Abra o lápis e adicione ou reative um número.` }); return; }
    try {
      await abrirWhatsAppCom(async () => {
        const c = await rpc(sb, 'admin_codigo_membro', { p_membro_id: dono.id });
        return { telefone: c.telefone, texto: mensagemCodigo(r.nome, c.telefone, c.codigo) };
      });
      setMsg({ tipo: 'ok', texto: `Código de ${r.nome} pronto para ${telefoneBonito(dono.telefone)}. Envie a mensagem no WhatsApp: ele vale até pedirem outro.` });
    } catch (err) { setMsg({ tipo: 'erro', texto: erroRevenda(err) }); }
  }

  // Convite de apresentação para quem ainda não entrou no app (sem código: ele pede o dele pelo link)
  async function enviarConvite(r) {
    setMsg(null);
    const dono = r.membros.find((m) => m.ativo && m.papel === 'dono' && m.telefone);
    if (!dono) { setMsg({ tipo: 'erro', texto: `${r.nome} não tem dono ativo com WhatsApp. Abra o lápis e adicione o número.` }); return; }
    try {
      await abrirWhatsAppCom(async () => ({ telefone: dono.telefone, texto: mensagemConvite(r.nome, dono.telefone) }));
      setMsg({ tipo: 'ok', texto: `Convite de ${r.nome} pronto para ${telefoneBonito(dono.telefone)}. Quando ele pedir o código pelo link, você recebe o aviso.` });
    } catch (err) { setMsg({ tipo: 'erro', texto: erroRevenda(err) }); }
  }

  if (erro && !lista) return <Erro erro={erro} onTentar={carregar} />;
  if (!lista) return <Carregando />;
  const termo = simplificar(busca.trim());
  const nums = busca.replace(/\D/g, '');
  const visiveis = lista.filter(FILTROS.find(([k]) => k === filtro)[2]).filter((r) => !termo
    || simplificar(`${r.nome} ${r.municipio}`).includes(termo)
    || (nums.length >= 4 && r.membros.some((m) => (m.telefone || '').includes(nums))));

  return (
    <div>
      <div className="linha-entre cabecalho-pagina">
        <h1>Depósitos</h1>
        <div className="acoes-linha">
          <button type="button" className="btn btn-peq" onClick={() => { setMsg(null); setCriando(true); }}><Plus size={18} />Novo depósito</button>
          <button type="button" className="btn btn-sec btn-peq" onClick={() => { setMsg(null); setCriandoTeste(true); }}><FlaskConical size={18} /><span className="rotulo-largo">Novo depósito de teste</span><span className="rotulo-curto">Teste</span></button>
        </div>
      </div>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {lista.length === 0 ? (
        <Vazio icone={Store} titulo="Nenhum depósito cadastrado">Clique em “Novo depósito” e informe o nome, o endereço e o WhatsApp dele.</Vazio>
      ) : (
        <>
          <div className="dep-barra">
            <label className="dep-busca"><Search size={18} />
              <input value={busca} onChange={(e) => { setBusca(e.target.value); setQtd(PAGINA); }} placeholder="Buscar por nome, cidade ou telefone" aria-label="Buscar depósito" />
            </label>
            <div className="dep-filtros" role="group" aria-label="Filtrar depósitos">
              {FILTROS.map(([k, rotulo, f]) => (
                <button type="button" key={k} aria-pressed={filtro === k} className={filtro === k ? 'ativo' : ''} onClick={() => { setFiltro(k); setQtd(PAGINA); }}>
                  {rotulo} <small>{lista.filter(f).length}</small>
                </button>
              ))}
            </div>
          </div>
          {visiveis.length === 0 ? <p className="suave">Nenhum depósito encontrado.</p> : (
            <div className="dep-grade">
              {visiveis.slice(0, qtd).map((r) => {
                const dono = r.membros.find((m) => m.papel === 'dono' && m.ativo);
                const outros = r.membros.filter((m) => m.ativo && m !== dono).length;
                return (
                  <div key={r.id} className={`cartao dep-cartao${r.ativa ? '' : ' dep-inativo'}`}>
                    <div className="dep-topo">
                      <div className="dep-nome">
                        <strong>{r.nome}</strong>
                        <small>{r.municipio} · {r.regiao}{dono?.telefone && <> · <span className="sem-quebra">{telefoneBonito(dono.telefone)}</span></>}{outros ? ` · +${outros} ${outros === 1 ? 'membro' : 'membros'}` : ''}</small>
                      </div>
                      <div className="acoes-icones">
                        {!r.teste && (r.aguardando_validacao || r.dono_nunca_entrou) && (
                          <button type="button" className="btn-icone whats" data-dica="Convidar pelo WhatsApp" aria-label={`Enviar convite pelo WhatsApp para ${r.nome}`} onClick={() => enviarConvite(r)}><IconeWhatsApp size={18} /></button>
                        )}
                        <button type="button" className="btn-icone ligar" data-dica="Enviar código de acesso" aria-label={`Enviar código de acesso para ${r.nome}`} onClick={() => enviarCodigo(r)}><KeyRound size={18} /></button>
                        <button type="button" className="btn-icone" data-dica="Editar e membros" aria-label={`Editar ${r.nome}`} onClick={() => setEditando(r)}><Pencil size={18} /></button>
                        <button type="button" className={`btn-icone ${r.ativa ? '' : 'ligar'}`} data-dica={r.ativa ? 'Desativar' : 'Ativar'} aria-label={`${r.ativa ? 'Desativar' : 'Ativar'} ${r.nome}`} onClick={() => alternarAtiva(r)}>{r.ativa ? <PowerOff size={18} /> : <Power size={18} />}</button>
                        <button type="button" className="btn-icone excluir" data-dica="Excluir" aria-label={`Excluir ${r.nome}`} onClick={() => { setMsg(null); setExcluindo(r); }}><Trash2 size={18} /></button>
                      </div>
                    </div>
                    <div className="dep-selos">
                      {r.aguardando_validacao ? <span className="selo selo-alerta">Aguardando 1º acesso</span>
                        : r.ativa ? <span className="selo selo-ok">Ativo</span> : <span className="selo">Inativo</span>}
                      {!r.aguardando_validacao && r.dono_nunca_entrou && !r.teste && <span className="selo selo-alerta">Dono nunca entrou</span>}
                      {r.bloqueada_financeiro && <span className="selo selo-erro">Bloqueado</span>}
                      {r.teste && <span className="selo selo-info">Teste</span>}
                      {r.origem === 'importado' && <span className="selo">Prospecção</span>}
                    </div>
                    <div className="dep-numeros">
                      <span>{Number(r.raio_km)} km</span>
                      <span>{r.total_entregas} {r.total_entregas === 1 ? 'entrega' : 'entregas'}{r.total_entregas >= 10 ? ` · ${r.pontualidade_pct}% no prazo` : ''}</span>
                      <span>{r.pendentes}/5 pendentes</span>
                      {(Number(r.nao_faturado) > 0 || Number(r.em_aberto) > 0) && <span>A receber {moeda(Number(r.nao_faturado) + Number(r.em_aberto))}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {visiveis.length > qtd && (
            <button type="button" className="btn btn-sec btn-bloco mt" onClick={() => setQtd((n) => n + PAGINA)}>Mostrar mais ({visiveis.length - qtd} restantes)</button>
          )}
        </>
      )}
      {editando && <EditarRevenda sb={sb} revenda={lista.find((x) => x.id === editando.id) || editando} onFechar={() => setEditando(null)} onSalvo={() => { carregar(); }} />}
      {criando && (
        <NovaRevenda sb={sb} onFechar={() => setCriando(false)}
                     onCriada={(nome) => { setCriando(false); setMsg({ tipo: 'ok', texto: `${nome} cadastrado e ativo. Clique no ícone da chave para enviar o código de acesso.` }); carregar(); }} />
      )}
      {criandoTeste && (
        <RevendaTeste sb={sb} onFechar={() => setCriandoTeste(false)}
                      onCriada={(nome) => { setCriandoTeste(false); setMsg({ tipo: 'ok', texto: `${nome} criado. Para entrar, clique no ícone da chave e envie o código.` }); carregar(); }} />
      )}
      {excluindo && (
        <ExcluirRevenda sb={sb} revenda={excluindo} onFechar={() => setExcluindo(null)}
                        onExcluida={() => { setMsg({ tipo: 'ok', texto: `${excluindo.nome} foi excluído.` }); setExcluindo(null); carregar(); }} />
      )}
    </div>
  );
}

function ExcluirRevenda({ sb, revenda, onFechar, onExcluida }) {
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function excluir() {
    setOcupado(true); setErro(null);
    try { await rpc(sb, 'admin_excluir_revenda', { p_revenda_id: revenda.id }); onExcluida(); }
    catch (e) { setErro(erroRevenda(e)); setOcupado(false); }
  }

  return (
    <Modal aberto onFechar={ocupado ? undefined : onFechar} titulo="Excluir depósito?">
      <p><strong>{revenda.nome}</strong> será excluído de vez, com os membros dele{revenda.teste ? ', os pedidos, as ofertas e as cobranças do teste' : ''}. Não dá para desfazer.</p>
      {!revenda.teste && <p className="suave">Só é possível excluir quem nunca teve pedido nem cobrança. Se ele já tiver histórico, use “Desativar”.</p>}
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      <div className="linha mt">
        <button type="button" className="btn btn-perigo" disabled={ocupado} onClick={excluir}><Trash2 size={18} />{ocupado ? 'Excluindo…' : 'Excluir'}</button>
        <button type="button" className="btn btn-sec" disabled={ocupado} onClick={onFechar}>Cancelar</button>
      </div>
    </Modal>
  );
}

function EditarRevenda({ sb, revenda, onFechar, onSalvo }) {
  const [r, setR] = useState(revenda);
  const [raio, setRaio] = useRascunho(revenda.raio_km);
  const [limite, setLimite] = useRascunho(revenda.limite_credito);
  const [cnpj, setCnpj] = useRascunho(revenda.cnpj ? cnpjBonito(revenda.cnpj) : '');
  const [anp, setAnp] = useRascunho(revenda.registro_anp || '');
  useEffect(() => { setR(revenda); }, [revenda]); // a lista chegou atualizada
  const [tel, setTel] = useState('');
  const [nome, setNome] = useState('');
  const [papel, setPapel] = useState('atendente');
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function recarregar() {
    const todas = await rpc(sb, 'admin_revendas');
    const nova = todas.find((x) => x.id === revenda.id);
    if (nova) setR(nova);
    onSalvo();
  }

  async function salvarDados(e) {
    e.preventDefault(); setMsg(null);
    const doc = soDigitos(cnpj);
    if (doc && doc.length !== 14) { setMsg({ tipo: 'erro', texto: 'Informe o CNPJ com 14 números ou deixe em branco.' }); return; }
    setOcupado(true);
    const { error } = await sb.from('revendas').update({
      raio_km: Number(raio), limite_credito: Number(limite), cnpj: doc || null, registro_anp: anp.trim() || null,
    }).eq('id', r.id);
    if (error) setMsg({ tipo: 'erro', texto: error.code === '23505' ? mensagemErro(new Error('cnpj_ja_cadastrado')) : error.message });
    else {
      await rpc(sb, 'admin_recalcular_bloqueio', { p_revenda_id: r.id }).catch(() => {});
      setMsg({ tipo: 'ok', texto: 'Dados salvos e bloqueio recalculado.' });
      await recarregar();
    }
    setOcupado(false);
  }

  async function adicionar(e) {
    e.preventDefault(); setMsg(null);
    const e164 = telefoneE164(tel);
    if (!e164) { setMsg({ tipo: 'erro', texto: 'Telefone inválido.' }); return; }
    setOcupado(true);
    try {
      await rpc(sb, 'admin_adicionar_membro', { p_revenda_id: r.id, p_telefone: e164, p_papel: papel, p_nome: nome || null });
      setTel(''); setNome('');
      setMsg({ tipo: 'ok', texto: 'Membro adicionado. Use “Enviar código” para ele entrar no app.' });
      await recarregar();
    } catch (err) { setMsg({ tipo: 'erro', texto: mensagemErro(err) }); } finally { setOcupado(false); }
  }

  async function desativar(m) {
    setOcupado(true); setMsg(null);
    try {
      const { data, error } = await sb.functions.invoke('encerrar-sessoes-membro', { body: { membro_id: m.id } });
      if (error) throw error;
      if (data?.erro) throw new Error(data.erro);
      setMsg({ tipo: 'ok', texto: 'Membro desativado e desconectado dos aparelhos.' });
      await recarregar();
    } catch (err) { setMsg({ tipo: 'erro', texto: mensagemErro(err) }); } finally { setOcupado(false); }
  }

  // Para entrar (ou voltar a entrar) no app sem depender do código automático
  async function enviarCodigo(m) {
    setMsg(null);
    try {
      await abrirWhatsAppCom(async () => {
        const c = await rpc(sb, 'admin_codigo_membro', { p_membro_id: m.id });
        return { telefone: c.telefone, texto: mensagemCodigo(r.nome, c.telefone, c.codigo) };
      });
      setMsg({ tipo: 'ok', texto: 'Código pronto. Envie a mensagem no WhatsApp: ele vale até pedirem outro.' });
    } catch (err) { setMsg({ tipo: 'erro', texto: erroRevenda(err) }); }
  }

  async function reativar(m) {
    setOcupado(true);
    try { await rpc(sb, 'reativar_membro', { p_membro_id: m.id }); await recarregar(); }
    catch (err) { setMsg({ tipo: 'erro', texto: mensagemErro(err) }); } finally { setOcupado(false); }
  }

  return (
    <Modal aberto onFechar={onFechar} titulo={r.nome} largo>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <form noValidate onSubmit={salvarDados} className="cartao">
        <div className="grade-2">
          <label className="campo"><span>Raio de entrega (km)</span>
            <input type="number" min="1" max="100" step="0.5" value={raio} onChange={(e) => setRaio(e.target.value)} />
          </label>
          <label className="campo"><span>Limite de crédito (R$)</span>
            <input type="number" min="0" step="10" value={limite} onChange={(e) => setLimite(e.target.value)} />
          </label>
        </div>
        <div className="grade-2">
          <label className="campo"><span>CNPJ</span>
            <input value={cnpj} inputMode="numeric" placeholder="00.000.000/0000-00" onChange={(e) => setCnpj(cnpjBonito(soDigitos(e.target.value).slice(0, 14)))} />
          </label>
          <label className="campo"><span>Registro ANP</span>
            <input value={anp} placeholder="Nº da autorização" onChange={(e) => setAnp(e.target.value)} />
          </label>
        </div>
        <button className="btn btn-peq" disabled={ocupado}>Salvar</button>
      </form>

      <div className="cartao">
        <h3>Membros</h3>
        <table className="tabela">
          <tbody>
            {r.membros.map((m) => (
              <tr key={m.id} className={m.ativo ? '' : 'velho'}>
                <td>{m.telefone ? telefoneBonito(m.telefone) : 'Acesso por link'}<br /><small>{m.nome}</small></td>
                <td>{PAPEIS[m.papel]}</td>
                <td><div className="botoes-linha">
                  {m.ativo && m.telefone && <button type="button" className="btn btn-sec btn-peq" disabled={ocupado} onClick={() => enviarCodigo(m)}><KeyRound size={17} />Enviar código</button>}
                  {m.ativo
                    ? <button type="button" className="btn btn-perigo btn-peq" disabled={ocupado} onClick={() => desativar(m)}>Desativar</button>
                    : <button type="button" className="btn btn-sec btn-peq" disabled={ocupado} onClick={() => reativar(m)}>Reativar</button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
        <form noValidate onSubmit={adicionar} className="mt">
          <div className="grade-2">
            <CampoTelefone valor={tel} onMudar={setTel} rotulo="WhatsApp do novo membro" />
            <label className="campo"><span>Nome</span><input value={nome} onChange={(e) => setNome(e.target.value)} /></label>
          </div>
          <label className="campo"><span>Papel</span>
            <Selecao value={papel} onChange={(e) => setPapel(e.target.value)}>
              {Object.entries(PAPEIS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Selecao>
          </label>
          <button className="btn btn-peq" disabled={ocupado}>Adicionar membro</button>
        </form>
      </div>
      <button type="button" className="btn btn-sec btn-bloco mt" onClick={onFechar}>Fechar</button>
    </Modal>
  );
}
