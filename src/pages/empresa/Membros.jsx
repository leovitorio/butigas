import { useEffect, useState } from 'react';
import { Copy, Link2, LogIn, MessageCircle, Pencil, RefreshCw, Trash2, Truck, Headset } from 'lucide-react';
import Selecao from '../../components/Selecao.jsx';
import { Link, useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Aviso } from '../../components/Estados.jsx';
import Modal, { Confirmacao } from '../../components/Modal.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { dataHora, haQuanto, telefoneBonito, urlWhatsApp } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';
import { SITE_ABERTO } from '../../lib/site.js';
import AcessoSuporte from './AcessoSuporte.jsx';

const PAPEIS = { dono: 'Dono (tudo)', atendente: 'Atendente (aceita e acompanha)', entregador: 'Entregador (faz as entregas)' };
// 'dono' só aparece no ambiente de teste, onde os depósitos fictícios entram por link
const PAPEIS_LINK = { dono: 'Dono', atendente: 'Atendente', entregador: 'Entregador' };
const urlLink = (token) => `${SITE_ABERTO}/empresa/acesso/${token}`;
const mensagemLink = (m, deposito) => `Olá, ${m.nome}! Este é o seu acesso ao ${deposito} no Butigás, como ${PAPEIS_LINK[m.papel].toLowerCase()}.\n\n`
  + `Abra o link para entrar direto, sem senha (não repasse para ninguém):\n${urlLink(m.link_token)}`;

export default function Membros() {
  const { sb, perfil } = useOutletContext();
  const [lista, setLista] = useState(null);
  const [acessos, setAcessos] = useState([]);
  const [erro, setErro] = useState(null);
  const [msg, setMsg] = useState(null);
  const [nome, setNome] = useState('');
  const [papel, setPapel] = useState('entregador');
  const [ocupado, setOcupado] = useState(false);
  const [desativando, setDesativando] = useState(null);
  const [excluindo, setExcluindo] = useState(null);
  const [trocando, setTrocando] = useState(null);
  const [renomeando, setRenomeando] = useState(null);
  const [novoNome, setNovoNome] = useState('');
  const [criado, setCriado] = useState(null);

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
    try { const r = await fn(); if (texto) setMsg({ tipo: 'ok', texto }); await carregar(); return r; }
    catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); return null; } finally { setOcupado(false); }
  }

  async function criar(e) {
    e.preventDefault();
    if (nome.trim().length < 2) { setMsg({ tipo: 'erro', texto: 'Dê um nome ao link, por exemplo "Moto do João" ou "Balcão".' }); return; }
    const r = await executar(() => rpc(sb, 'criar_link_membro', { p_nome: nome.trim(), p_papel: papel }));
    if (r) { setCriado({ nome: nome.trim(), papel, link_token: r.token }); setNome(''); }
  }

  async function copiar(m) {
    try { await navigator.clipboard.writeText(urlLink(m.link_token)); setMsg({ tipo: 'ok', texto: `Link de ${m.nome} copiado.` }); }
    catch { setMsg({ tipo: 'erro', texto: 'Não deu para copiar. Use o botão do WhatsApp.' }); }
  }

  async function trocarLink() {
    const m = trocando; setTrocando(null);
    const r = await executar(() => rpc(sb, 'novo_link_membro', { p_membro_id: m.id }), 'Link novo criado. O anterior não abre mais. Envie o novo.');
    if (r) setCriado({ ...m, link_token: r.token });
  }

  async function renomear(e) {
    e.preventDefault();
    const m = renomeando; setRenomeando(null);
    await executar(() => rpc(sb, 'renomear_membro', { p_membro_id: m.id, p_nome: novoNome.trim() }), 'Nome atualizado.');
  }

  function desativar() {
    const m = desativando;
    setDesativando(null);
    executar(() => rpc(sb, 'desativar_membro_e_sair', { p_membro_id: m.id }), `${m.nome || 'Membro'} desativado e desconectado de todos os aparelhos.`);
  }

  if (erro && !lista) return <Erro erro={erro} onTentar={carregar} />;
  if (!lista) return <Carregando />;
  const deposito = perfil.revenda.nome;
  const nomeDe = (m) => m.nome || telefoneBonito(m.telefone);

  return (
    <div>
      <h1>Membros</h1>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <div className="colunas">
        <div className="grade-cartoes">
          {lista.map((m) => (
            <div key={m.id} className={`cartao membro ${m.ativo ? '' : 'velho'}`}>
              <div className="linha-entre">
                <div className="membro-nome">
                  <strong>{m.papel === 'entregador' ? <Truck size={17} /> : m.por_link ? <Headset size={17} /> : null}{nomeDe(m)}</strong>
                  {m.sou_eu && <span className="selo selo-chama">Você</span>}
                  <small className="suave">{m.por_link ? 'Acesso por link' : telefoneBonito(m.telefone)} · {m.ultimo_acesso ? `entrou ${haQuanto(m.ultimo_acesso)}` : 'ainda não entrou'}</small>
                </div>
                {!m.ativo && <span className="selo">Desativado</span>}
              </div>
              {m.ativo ? (
                <div className="pilha mt">
                  {m.por_link ? (
                    <span className="selo selo-info membro-perfil">{PAPEIS_LINK[m.papel] || m.papel}</span>
                  ) : (
                    <Selecao value={m.papel} disabled={ocupado || m.sou_eu}
                      onChange={(e) => executar(() => rpc(sb, 'alterar_papel_membro', { p_membro_id: m.id, p_papel: e.target.value }), 'Perfil atualizado.')}>
                      {Object.entries(PAPEIS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </Selecao>
                  )}
                  {m.por_link && m.link_token && (
                    <div className="membro-acoes">
                      <a className="btn btn-sec btn-peq" target="_blank" rel="noreferrer" href={urlWhatsApp('', mensagemLink(m, deposito))}><MessageCircle size={17} />Enviar</a>
                      <button type="button" className="btn btn-sec btn-peq" onClick={() => copiar(m)}><Copy size={17} />Copiar</button>
                      {/* Abre o painel como esse membro neste celular; a conta atual fica no menu de contas da página inicial */}
                      {!m.sou_eu && <Link className="btn btn-sec btn-peq" to={`/empresa/acesso/${m.link_token}`} title="Abrir o painel com este link neste celular"><LogIn size={17} />Acessar</Link>}
                      <button type="button" className="btn btn-sec btn-peq" disabled={ocupado} onClick={() => { setNovoNome(m.nome || ''); setRenomeando(m); }}><Pencil size={17} />Nome</button>
                      <button type="button" className="btn btn-sec btn-peq" disabled={ocupado} onClick={() => setTrocando(m)}><RefreshCw size={17} />Novo link</button>
                    </div>
                  )}
                  {!m.sou_eu && (
                    <div className="membro-acoes">
                      <button type="button" className="btn btn-sec btn-peq" disabled={ocupado} onClick={() => setDesativando(m)}>Desativar</button>
                      {perfil.papel === 'dono' && <button type="button" className="btn btn-perigo btn-peq" disabled={ocupado} onClick={() => setExcluindo(m)}><Trash2 size={17} />Excluir</button>}
                    </div>
                  )}
                </div>
              ) : (
                <div className="membro-acoes mt">
                  <button type="button" className="btn btn-sec btn-peq" disabled={ocupado}
                    onClick={() => executar(() => rpc(sb, 'reativar_membro', { p_membro_id: m.id }), 'Membro reativado.')}>Reativar</button>
                  {perfil.papel === 'dono' && (
                    <button type="button" className="btn btn-perigo btn-peq" disabled={ocupado} onClick={() => setExcluindo(m)}><Trash2 size={17} />Excluir</button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="pilha">
          <form noValidate className="cartao" onSubmit={criar}>
            <h2 className="ic-texto"><Link2 size={20} />Criar link de acesso</h2>
            <p className="suave">Quem abrir o link entra direto no painel do depósito, sem número nem código. Crie um para cada pessoa.</p>
            <label className="campo"><span>Nome do link</span>
              <input value={nome} maxLength={60} placeholder="Ex.: Moto do João, Balcão" onChange={(e) => setNome(e.target.value)} />
            </label>
            <div className="campo"><span>Perfil</span>
              <div className="perfil-opcoes" role="radiogroup" aria-label="Perfil">
                {[['entregador', Truck, 'Entregador', 'Recebe e faz as entregas'], ['atendente', Headset, 'Atendente', 'Oferta, acompanha e passa as entregas']].map(([v, Ic, t, d]) => (
                  <button key={v} type="button" role="radio" aria-checked={papel === v} className={`perfil-opcao${papel === v ? ' marcada' : ''}`} onClick={() => setPapel(v)}>
                    <Ic size={22} /><strong>{t}</strong><small>{d}</small>
                  </button>
                ))}
              </div>
            </div>
            <button className="btn btn-bloco" disabled={ocupado}><Link2 size={18} />Criar link</button>
          </form>
          {perfil.papel === 'dono' && <AcessoSuporte sb={sb} />}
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

      <Modal aberto={Boolean(criado)} onFechar={() => setCriado(null)} titulo="Link pronto">
        {criado && (
          <div className="pilha">
            <p>Envie para <strong>{criado.nome}</strong> ({PAPEIS_LINK[criado.papel].toLowerCase()}). Quem tiver este link entra no painel, então mande só para essa pessoa.</p>
            <code className="link-acesso">{urlLink(criado.link_token)}</code>
            <a className="btn btn-bloco" target="_blank" rel="noreferrer" href={urlWhatsApp('', mensagemLink(criado, deposito))}><MessageCircle size={18} />Enviar pelo WhatsApp</a>
            <button type="button" className="btn btn-sec btn-bloco" onClick={() => copiar(criado)}><Copy size={18} />Copiar link</button>
            <Link className="btn btn-sec btn-bloco" to={`/empresa/acesso/${criado.link_token}`}><LogIn size={18} />Acessar com este link</Link>
            <small className="suave">Acessar abre o painel como {criado.nome} neste celular. Para voltar à sua conta, use o menu ☰ da página inicial.</small>
          </div>
        )}
      </Modal>

      <Modal aberto={Boolean(renomeando)} onFechar={() => setRenomeando(null)} titulo="Nome do link">
        <form noValidate onSubmit={renomear} className="pilha">
          <label className="campo"><span>Nome</span><input value={novoNome} maxLength={60} autoFocus onChange={(e) => setNovoNome(e.target.value)} /></label>
          <button className="btn btn-bloco" disabled={novoNome.trim().length < 2}>Salvar</button>
        </form>
      </Modal>

      <Confirmacao aberto={Boolean(trocando)} titulo="Criar um link novo?" textoSim="Criar link novo"
        onSim={trocarLink} onNao={() => setTrocando(null)}>
        {trocando && <p>O link atual de {trocando.nome} para de abrir. Use quando o link foi parar com outra pessoa. Para tirar o acesso de quem já está dentro, desative o membro.</p>}
      </Confirmacao>

      <Confirmacao aberto={Boolean(desativando)} titulo="Desativar este membro?" textoSim="Desativar" perigo
        onSim={desativar} onNao={() => setDesativando(null)}>
        {desativando && <p>{nomeDe(desativando)} perde o acesso na hora e é desconectado de todos os aparelhos.</p>}
      </Confirmacao>
      <Confirmacao aberto={Boolean(excluindo)} titulo="Excluir este membro?" textoSim="Excluir" perigo
        onSim={() => {
          const m = excluindo; setExcluindo(null);
          executar(() => rpc(sb, 'excluir_membro', { p_membro_id: m.id }), `${nomeDe(m)} excluído.`);
        }}
        onNao={() => setExcluindo(null)}>
        {excluindo && <p>{nomeDe(excluindo)} perde o acesso na hora, sai da lista e não pode mais ser reativado{excluindo.por_link ? ': o link deixa de funcionar para sempre' : ''}. As entregas que fez continuam no histórico com o nome que tinha na hora da entrega.</p>}
      </Confirmacao>
    </div>
  );
}
