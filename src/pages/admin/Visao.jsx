import { useState } from 'react';
import { Flame, OctagonPause, Play } from 'lucide-react';
import { Link, useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import { Confirmacao } from '../../components/Modal.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { useIntervalo, useVisivel } from '../../lib/hooks.js';
import { hora, moeda } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';
import Bloqueados from './Bloqueados.jsx';

const ROTULO = { aguardando_ofertas: 'Aguardando ofertas', oferta_escolhida: 'Oferta escolhida', em_rota: 'Em rota' };
const ACOES = {
  liberar_codigo: { titulo: 'Liberar novas tentativas de código?', texto: 'Zera as tentativas e o entregador poderá digitar o código de novo.' },
  confirmar_entrega: { titulo: 'Confirmar a entrega manualmente?', texto: 'Use só depois de confirmar com o cliente. Gera a comissão normalmente.' },
  cancelar: { titulo: 'Cancelar este pedido?', texto: 'O pedido será cancelado pelo admin e sai das pendências do depósito.' },
};

export default function Visao() {
  const { sb } = useOutletContext();
  const visivel = useVisivel();
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState(null);
  const [acao, setAcao] = useState(null); // { pedido, tipo }
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const [pausado, setPausado] = useState(false);
  const [pausando, setPausando] = useState(null); // true: confirmar pausa

  async function carregar() {
    try {
      setDados(await rpc(sb, 'admin_visao_geral')); setErro(null);
      setPausado(Boolean(await rpc(sb, 'admin_pedidos_pausados').catch(() => false)));
    } catch (e) { setErro(e); }
  }
  useIntervalo(carregar, visivel ? 30000 : null, true);
  useAoVivo(sb, ['pedidos', 'ofertas', 'revendas', 'otp_pendentes', 'config'], carregar, { minimo: 3000 });

  // Botão de emergência: segura todos os pedidos novos (os em andamento seguem)
  async function pausar(p) {
    setPausando(null); setMsg(null);
    try {
      await rpc(sb, 'admin_pausar_pedidos', { p_pausar: p });
      setPausado(p);
      setMsg({ tipo: p ? 'erro' : 'ok', texto: p ? 'Novos pedidos pausados. Os clientes veem um aviso para tentar mais tarde; os pedidos em andamento seguem normalmente.' : 'Pedidos liberados de novo.' });
    } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); }
  }

  async function executar() {
    setOcupado(true);
    try {
      await rpc(sb, 'admin_resolver_pedido', { p_pedido_id: acao.pedido.id, p_acao: acao.tipo, p_motivo: null });
      setMsg({ tipo: 'ok', texto: 'Pedido atualizado.' });
      setAcao(null);
      carregar();
    } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); setAcao(null); } finally { setOcupado(false); }
  }

  if (erro && !dados) return <Erro erro={erro} onTentar={carregar} />;
  if (!dados) return <Carregando />;
  const travados = dados.em_andamento.filter((p) => p.travado);

  return (
    <div>
      <div className="cabecalho-pagina linha-entre"><h1>Visão geral</h1>
        {pausado
          ? <button type="button" className="btn btn-peq" onClick={() => pausar(false)}><Play size={18} />Liberar pedidos</button>
          : <button type="button" className="btn btn-sec btn-peq pausar-pedidos" onClick={() => setPausando(true)}><OctagonPause size={18} />Pausar novos pedidos</button>}
      </div>
      {pausado && <Aviso tipo="erro">Os novos pedidos estão pausados. Ninguém consegue fazer pedido até você liberar.</Aviso>}
      <div className="indicadores">
        <div className="indicador"><div className="n">{dados.hoje.pedidos}</div><div className="r">Pedidos hoje</div></div>
        <div className="indicador"><div className="n">{dados.hoje.entregues}</div><div className="r">Entregues hoje</div></div>
        <div className="indicador"><div className="n">{dados.hoje.expirados + dados.hoje.cancelados}</div><div className="r">Expirados ou cancelados hoje</div></div>
        <div className="indicador"><div className="n">{dados.em_andamento.length}</div><div className="r">Em andamento agora</div></div>
        <div className="indicador"><div className="n">{dados.revendas_ativas}</div><div className="r">Depósitos ativos</div></div>
        <div className="indicador"><div className="n">{dados.revendas_bloqueadas}</div><div className="r"><Link to="/admin/faturas">Bloqueados (financeiro)</Link></div></div>
        <div className="indicador"><div className="n">{dados.otp_pendentes}</div><div className="r"><Link to="/admin/otp">Códigos OTP a enviar</Link></div></div>
      </div>

      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {travados.length > 0 && <Aviso tipo="erro">{travados.length} pedido(s) travado(s) por código errado precisam de você.</Aviso>}

      <h2>Pedidos em andamento</h2>
      {dados.em_andamento.length === 0 ? <Vazio icone={Flame} titulo="Nenhum pedido em andamento" /> : (
        <div className="tabela-rolagem">
          <table className="tabela">
            <thead><tr><th>Criado</th><th>Local</th><th>Qtd</th><th>Status</th><th>Depósito</th><th>Valor</th><th>Prazo</th><th>Ações</th></tr></thead>
            <tbody>
              {dados.em_andamento.map((p) => {
                const prazo = p.aceito_em ? new Date(new Date(p.aceito_em).getTime() + p.tempo_prometido_min * 60000) : null;
                const atrasado = prazo && prazo < new Date();
                return (
                  <tr key={p.id}>
                    <td>{hora(p.criado_em)}</td>
                    <td>{p.bairro}<br /><small className="suave">{p.municipio}</small></td>
                    <td>{p.itens ? p.itens.map((i) => `${i.quantidade} ${i.tipo}`).join(' + ') : p.quantidade}</td>
                    <td>
                      <span className="selo selo-chama">{ROTULO[p.status]}</span>
                      {p.status === 'aguardando_ofertas' && <><br /><small>{p.ofertas} oferta(s)</small></>}
                      {p.travado && <><br /><span className="selo selo-erro">Travado ({p.tentativas_codigo} tentativas)</span></>}
                    </td>
                    <td>{p.revenda_nome || '—'}</td>
                    <td>{moeda(p.valor)}</td>
                    <td>{prazo ? <span className={atrasado ? 'selo selo-erro' : ''}>{hora(prazo.toISOString())}</span> : '—'}</td>
                    <td>
                      <div className="acoes-linha">
                        {p.travado && <button type="button" className="btn" onClick={() => setAcao({ pedido: p, tipo: 'liberar_codigo' })}>Liberar código</button>}
                        {p.status !== 'aguardando_ofertas' && <button type="button" className="btn btn-sec" onClick={() => setAcao({ pedido: p, tipo: 'confirmar_entrega' })}>Confirmar entrega</button>}
                        <button type="button" className="btn btn-perigo" onClick={() => setAcao({ pedido: p, tipo: 'cancelar' })}>Cancelar</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Bloqueados sb={sb} onMsg={setMsg} />

      <Confirmacao aberto={Boolean(acao)} titulo={acao && ACOES[acao.tipo].titulo} perigo={acao?.tipo === 'cancelar'}
        ocupado={ocupado} onSim={executar} onNao={() => setAcao(null)}>
        {acao && ACOES[acao.tipo].texto}
      </Confirmacao>
      <Confirmacao aberto={Boolean(pausando)} titulo="Pausar novos pedidos?" perigo textoSim="Sim, pausar agora" textoNao="Voltar"
        onSim={() => pausar(true)} onNao={() => setPausando(null)}>
        <p>Use em emergência, por exemplo se aparecerem pedidos falsos em massa. Ninguém consegue fazer pedido novo até você liberar. Os pedidos em andamento continuam normalmente.</p>
      </Confirmacao>
    </div>
  );
}
