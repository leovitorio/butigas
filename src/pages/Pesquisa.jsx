import { useEffect, useState } from 'react';
import { CalendarDays, CalendarRange, CircleCheck, Handshake, SearchX, Send, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useParams } from 'react-router-dom';
import Marca from '../components/Marca.jsx';
import { Carregando, Erro, Vazio, Aviso } from '../components/Estados.jsx';
import { supabase, rpc } from '../lib/supabase.js';
import { mensagemErro } from '../lib/erros.js';
import './pesquisa.css';

const SUGESTOES = [1, 2, 3, 5];
const paraNumero = (t) => { const n = Number(String(t).replace(',', '.')); return t === '' || Number.isNaN(n) ? null : n; };

// /pesquisa/:token — pesquisa de parceria enviada no convite. Cada depósito tem o seu link, que aceita uma resposta só.
export default function Pesquisa() {
  const { token } = useParams();
  const sb = supabase('publico');
  const [dados, setDados] = useState(undefined);
  const [erro, setErro] = useState(null);
  const [parceiro, setParceiro] = useState(null);
  const [comissao, setComissao] = useState('');
  const [fatura, setFatura] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const [enviada, setEnviada] = useState(false);

  async function carregar() {
    try { setDados(await rpc(sb, 'pesquisa_parceria', { p_token: token })); setErro(null); } catch (e) { setErro(e); }
  }
  useEffect(() => { carregar(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  async function enviar(e) {
    e.preventDefault(); setMsg(null);
    const pct = paraNumero(comissao);
    if (parceiro === null) { setMsg('Responda se gostaria de ser parceiro.'); return; }
    if (parceiro && (pct === null || pct < 0 || pct > 30)) { setMsg('Informe a comissão que considera justa, de 0 a 30%.'); return; }
    if (parceiro && !fatura) { setMsg('Escolha se prefere a fatura semanal ou mensal.'); return; }
    setOcupado(true);
    try {
      await rpc(sb, 'responder_pesquisa', { p_token: token, p_quer_parceria: parceiro, p_comissao_pct: pct, p_fatura: fatura });
      setEnviada(true);
    } catch (err) {
      if (/pesquisa_respondida/.test(String(err?.message))) setDados((d) => ({ ...d, respondida: true }));
      else setMsg(mensagemErro(err));
    } finally { setOcupado(false); }
  }

  let conteudo;
  if (erro && dados === undefined) conteudo = <Erro erro={erro} onTentar={carregar} />;
  else if (dados === undefined) conteudo = <Carregando />;
  else if (dados === null) conteudo = <Vazio icone={SearchX} titulo="Pesquisa não encontrada">Confira se o link está completo.</Vazio>;
  else if (enviada || dados.respondida) {
    conteudo = (
      <div className="cartao pesquisa-fim">
        <Vazio icone={CircleCheck} titulo={enviada ? 'Obrigado pela resposta!' : 'Esta pesquisa já foi respondida'}>
          {enviada
            ? (parceiro ? 'Vamos levar a sua opinião em conta. Em breve falamos com você sobre a parceria.' : 'Obrigado pelo seu tempo. Se mudar de ideia, é só responder a nossa mensagem.')
            : 'Recebemos a resposta do seu depósito. Obrigado!'}
        </Vazio>
      </div>
    );
  } else {
    conteudo = (
      <form noValidate className="cartao pilha pesquisa" onSubmit={enviar}>
        <div>
          <span className="pesquisa-icone" aria-hidden="true"><Handshake size={28} /></span>
          <h1>Olá, {dados.deposito}!</h1>
          <p className="suave">São só 3 perguntas, menos de 1 minuto. A sua opinião ajuda a montar a parceria com o Butigás.</p>
        </div>

        <fieldset className="pesquisa-pergunta">
          <legend><b>1.</b> Gostaria de se tornar um parceiro do Butigás?</legend>
          <div className="pesquisa-opcoes">
            <button type="button" aria-pressed={parceiro === true} className={parceiro === true ? 'ativo' : ''} onClick={() => setParceiro(true)}><ThumbsUp size={20} />Sim</button>
            <button type="button" aria-pressed={parceiro === false} className={parceiro === false ? 'ativo' : ''} onClick={() => setParceiro(false)}><ThumbsDown size={20} />Não</button>
          </div>
        </fieldset>

        {parceiro !== false && (
          <>
            <fieldset className="pesquisa-pergunta">
              <legend><b>2.</b> Qual percentual de comissão considera justo ao receber um pedido e efetuar a venda pelo app?</legend>
              <label className="pesquisa-pct">
                <input inputMode="decimal" aria-label="Comissão em porcentagem" placeholder="0" value={comissao}
                  onChange={(e) => setComissao(e.target.value.replace(/[^\d,.]/g, '').slice(0, 4))} />
                <span>%</span>
              </label>
              <div className="pesquisa-sugestoes">
                {SUGESTOES.map((n) => (
                  <button type="button" key={n} aria-pressed={paraNumero(comissao) === n} className={paraNumero(comissao) === n ? 'ativo' : ''} onClick={() => setComissao(String(n))}>{n}%</button>
                ))}
              </div>
              <small className="suave">A comissão é cobrada só sobre as vendas feitas pelo app. Sem mensalidade.</small>
            </fieldset>

            <fieldset className="pesquisa-pergunta">
              <legend><b>3.</b> Prefere que a fatura de comissão seja consolidada semanalmente ou mensalmente?</legend>
              <div className="pesquisa-opcoes">
                <button type="button" aria-pressed={fatura === 'semanal'} className={fatura === 'semanal' ? 'ativo' : ''} onClick={() => setFatura('semanal')}><CalendarDays size={20} />Semanal</button>
                <button type="button" aria-pressed={fatura === 'mensal'} className={fatura === 'mensal' ? 'ativo' : ''} onClick={() => setFatura('mensal')}><CalendarRange size={20} />Mensal</button>
              </div>
            </fieldset>
          </>
        )}

        {msg && <Aviso tipo="erro">{msg}</Aviso>}
        <button className="btn btn-bloco btn-gigante" disabled={ocupado}><Send size={18} />{ocupado ? 'Enviando…' : 'Enviar resposta'}</button>
        <small className="suave centro">Este link é do seu depósito e aceita uma resposta só.</small>
      </form>
    );
  }

  return (
    <div className="pagina">
      <header className="cabecalho"><Marca /></header>
      {conteudo}
    </div>
  );
}
