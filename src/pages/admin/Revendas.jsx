import { useEffect, useState } from 'react';
import { FlaskConical, KeyRound, Plus, Power, PowerOff, Search, Store, Trash2 } from 'lucide-react';
import { useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import Modal from '../../components/Modal.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { moeda, telefoneBonito } from '../../lib/formatar.js';
import { abrirWhatsAppCom, mensagemCodigo, mensagemConvite } from './mensagens.js';
import IconeWhatsApp from '../../components/IconeWhatsApp.jsx';
import NovaRevenda from './NovaRevenda.jsx';
import RevendaTeste, { erroRevenda } from './RevendaTeste.jsx';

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
    else { setMsg({ tipo: 'ok', texto: `${r.nome} ${r.ativa ? 'desativado' : 'reativado'}.` }); carregar(); }
  }

  // Código para o dono entrar (o que está valendo; só gera outro se não houver)
  async function enviarCodigo(r) {
    setMsg(null);
    const dono = r.membros.find((m) => m.ativo && m.papel === 'dono') || r.membros.find((m) => m.ativo);
    if (!dono) { setMsg({ tipo: 'erro', texto: `${r.nome} não tem dono ativo com WhatsApp. Peça para o dono se cadastrar de novo em Cadastrar meu depósito.` }); return; }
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
    if (!dono) { setMsg({ tipo: 'erro', texto: `${r.nome} não tem dono ativo com WhatsApp. Peça para o dono se cadastrar de novo em Cadastrar meu depósito.` }); return; }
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
                        {/* Quem aguarda o 1º acesso é ativado pelo dono, com o código; aqui só suspender e reativar */}
                        {!r.aguardando_validacao && (
                          <button type="button" className={`btn-icone ${r.ativa ? '' : 'ligar'}`} data-dica={r.ativa ? 'Desativar' : 'Reativar'} aria-label={`${r.ativa ? 'Desativar' : 'Reativar'} ${r.nome}`} onClick={() => alternarAtiva(r)}>{r.ativa ? <PowerOff size={18} /> : <Power size={18} />}</button>
                        )}
                        <button type="button" className="btn-icone excluir" data-dica="Excluir" aria-label={`Excluir ${r.nome}`} onClick={() => { setMsg(null); setExcluindo(r); }}><Trash2 size={18} /></button>
                      </div>
                    </div>
                    <div className="dep-selos">
                      {r.aguardando_validacao ? <span className="selo selo-alerta">Aguardando 1º acesso</span>
                        : r.ativa ? <span className="selo selo-ok">Ativo</span> : <span className="selo">Inativo</span>}
                      {!r.aguardando_validacao && r.dono_nunca_entrou && !r.teste && <span className="selo selo-alerta">Dono nunca entrou</span>}
                      {!r.aguardando_validacao && r.ativa && (!r.cnpj || !r.registro_anp) && <span className="selo selo-alerta">Sem CNPJ/ANP: não recebe pedidos</span>}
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

