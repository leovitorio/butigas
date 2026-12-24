import { useEffect, useState } from 'react';
import { LifeBuoy, ShieldCheck } from 'lucide-react';
import { Confirmacao } from '../../components/Modal.jsx';
import { Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { useIntervalo } from '../../lib/hooks.js';
import { dataHora } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';

const HORAS = [[1, '1 hora'], [4, '4 horas'], [24, '24 horas']];
const TABELA = { revendas: 'Dados, valores ou horários', revenda_membros: 'Membros', pedidos: 'Pedido', ofertas: 'Opção de pedido' };
const ACAO = { entrou: 'Entrou no painel', saiu: 'Saiu do painel', insert: 'Criou', update: 'Alterou', delete: 'Removeu' };
const CAMPO = { precos: 'valores', precos_minimos: 'valores mínimos', horarios: 'horários', raio_km: 'raio', atendendo: 'atendimento', tipos_botijao: 'produtos', telefone_principal: 'telefone', endereco: 'endereço', ativo: 'ativo', papel: 'perfil', nome: 'nome', status: 'situação' };
const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

// O que mudou, em poucas palavras: os nomes dos campos alterados
function resumo(r) {
  const campos = r.mudancas && typeof r.mudancas === 'object' ? Object.keys(r.mudancas) : [];
  const onde = TABELA[r.tabela];
  if (!onde) return ACAO[r.acao] || r.acao;
  return `${ACAO[r.acao] || r.acao}: ${onde}${campos.length ? ` (${campos.slice(0, 4).map((c) => CAMPO[c] || c.replace(/_/g, ' ')).join(', ')}${campos.length > 4 ? '…' : ''})` : ''}`;
}

/** Cartão do dono em Membros: libera o suporte do Butigás por um tempo e mostra tudo o que foi feito. */
export default function AcessoSuporte({ sb }) {
  const [d, setD] = useState(null);
  const [horas, setHoras] = useState(1);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const [encerrar, setEncerrar] = useState(false);

  const carregar = () => rpc(sb, 'suporte_do_deposito').then(setD).catch(() => {});
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['revenda_membros', 'revendas'], carregar, { rede: false });
  // O prazo acaba sozinho: confere de tempos em tempos
  useIntervalo(carregar, d?.ativo ? 30000 : null);

  async function executar(fn, texto) {
    setOcupado(true); setMsg(null);
    try { await fn(); setMsg({ tipo: 'ok', texto }); await carregar(); }
    catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); }
    finally { setOcupado(false); }
  }

  if (!d || d.eu_sou_suporte) return null;
  const ativo = d.ativo;

  return (
    <div className="cartao suporte-cartao">
      <h2 className="ic-texto"><LifeBuoy size={20} />Acesso de suporte</h2>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {ativo ? (
        <div className="pilha">
          <div className="suporte-ativo">
            <ShieldCheck size={22} />
            <div>
              <strong>Liberado até {hora(ativo.expira_em)}</strong>
              <small className="suave">{ativo.usada_em ? `O suporte do Butigás entrou às ${hora(ativo.usada_em)}.` : 'O suporte do Butigás ainda não entrou.'}</small>
            </div>
          </div>
          <button type="button" className="btn btn-sec btn-bloco" disabled={ocupado} onClick={() => setEncerrar(true)}>Encerrar acesso agora</button>
        </div>
      ) : (
        <div className="pilha">
          <p className="suave">Com dificuldade em alguma tela? Libere o suporte do Butigás para entrar no seu painel e ajudar. Ninguém pede sua senha, o acesso termina sozinho no prazo escolhido e tudo o que for feito aparece aqui.</p>
          <div className="perfil-opcoes" role="radiogroup" aria-label="Por quanto tempo">
            {HORAS.map(([v, t]) => (
              <button key={v} type="button" role="radio" aria-checked={horas === v} className={`perfil-opcao${horas === v ? ' marcada' : ''}`} onClick={() => setHoras(v)}>
                <strong>{t}</strong>
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-bloco" disabled={ocupado}
            onClick={() => executar(() => rpc(sb, 'permitir_suporte', { p_horas: horas }), 'Acesso liberado. Avisamos o suporte do Butigás.')}>
            <LifeBuoy size={18} />Liberar o suporte
          </button>
        </div>
      )}
      {d.registros?.length > 0 && (
        <div className="suporte-registros">
          <strong>O que o suporte fez (últimos 30 dias)</strong>
          {d.registros.map((r, i) => (
            <div key={i} className="suporte-registro">
              <span>{resumo(r)}</span>
              <small className="suave">{dataHora(r.em)}</small>
            </div>
          ))}
        </div>
      )}
      <Confirmacao aberto={encerrar} titulo="Encerrar o acesso de suporte?" textoSim="Encerrar"
        onSim={() => { setEncerrar(false); executar(() => rpc(sb, 'encerrar_suporte'), 'Acesso encerrado. O suporte saiu do seu painel.'); }}
        onNao={() => setEncerrar(false)}>
        <p>O suporte do Butigás sai do seu painel na hora. Você pode liberar de novo quando precisar.</p>
      </Confirmacao>
    </div>
  );
}
