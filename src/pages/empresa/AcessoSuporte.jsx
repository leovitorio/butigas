import { useEffect, useState } from 'react';
import { LifeBuoy, ShieldCheck } from 'lucide-react';
import { Confirmacao } from '../../components/Modal.jsx';
import { useOutletContext } from 'react-router-dom';
import { Aviso, Carregando } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { useIntervalo } from '../../lib/hooks.js';
import { dataHora } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';

const TABELA = { revendas: 'Dados, valores ou horários', revenda_membros: 'Membros', pedidos: 'Pedido', ofertas: 'Opção de pedido' };
const ACAO = { entrou: 'Entrou no painel', saiu: 'Saiu do painel', encerrado_pelo_dono: 'Você encerrou o acesso', insert: 'Criou', update: 'Alterou', delete: 'Removeu' };
const CAMPO = { precos: 'valores', precos_minimos: 'valores mínimos', horarios: 'horários', raio_km: 'raio', atendendo: 'atendimento', tipos_botijao: 'produtos', telefone_principal: 'telefone', endereco: 'endereço', ativo: 'ativo', papel: 'perfil', nome: 'nome', status: 'situação' };
const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

// O que mudou, em poucas palavras: os nomes dos campos alterados
function resumo(r) {
  const campos = r.mudancas && typeof r.mudancas === 'object' ? Object.keys(r.mudancas) : [];
  const onde = TABELA[r.tabela];
  if (!onde) return ACAO[r.acao] || r.acao;
  return `${ACAO[r.acao] || r.acao}: ${onde}${campos.length ? ` (${campos.slice(0, 4).map((c) => CAMPO[c] || c.replace(/_/g, ' ')).join(', ')}${campos.length > 4 ? '…' : ''})` : ''}`;
}

/** Tela Suporte do dono: chama o suporte do Butigás e mostra tudo o que foi feito. */
export default function AcessoSuporte() {
  const { sb } = useOutletContext();
  const [d, setD] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const [encerrar, setEncerrar] = useState(false);

  const carregar = () => rpc(sb, 'suporte_do_deposito').then(setD).catch(() => {});
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['revenda_membros', 'revendas'], carregar, { rede: false });
  // O prazo acaba sozinho e o suporte pode entrar a qualquer hora: confere de tempos em tempos
  useIntervalo(carregar, 30000);

  async function executar(fn, texto) {
    setOcupado(true); setMsg(null);
    try { await fn(); setMsg({ tipo: 'ok', texto }); await carregar(); }
    catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); }
    finally { setOcupado(false); }
  }

  if (!d) return <Carregando />;
  const ativo = d.ativo;

  return (
    <div>
      <h1 className="ic-texto"><LifeBuoy size={26} />Suporte</h1>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <div className="colunas">
        <div className="cartao suporte-cartao">
          <h2>Acesso de suporte</h2>
          {d.eu_sou_suporte ? (
            <p className="suave">Você está no painel como suporte do Butigás. O dono foi avisado, vê tudo o que você mudar e pode encerrar este acesso.</p>
          ) : ativo ? (
            <div className="pilha">
              <div className="suporte-ativo">
                <ShieldCheck size={22} />
                <div>
                  <strong>{ativo.usada_em ? `Suporte com acesso até ${dataHora(ativo.expira_em)}` : 'Você chamou o suporte'}</strong>
                  <small className="suave">{ativo.usada_em ? `Entrou às ${hora(ativo.usada_em)}.` : 'O suporte do Butigás ainda não entrou.'}</small>
                </div>
              </div>
              <button type="button" className="btn btn-sec btn-bloco" disabled={ocupado} onClick={() => setEncerrar(true)}>{ativo.usada_em ? 'Encerrar acesso agora' : 'Cancelar o pedido'}</button>
            </div>
          ) : (
            <div className="pilha">
              <p className="suave">Com dificuldade em alguma tela? Chame o suporte do Butigás para entrar no seu painel e ajudar.</p>
              <ul className="suporte-garantias">
                <li>Ninguém pede a sua senha nem o seu código.</li>
                <li>O suporte também pode entrar sem você chamar. Você é avisado sempre que ele entra.</li>
                <li>O acesso termina sozinho, e você pode encerrar antes.</li>
                <li>Tudo o que o suporte mudar aparece nesta tela.</li>
              </ul>
              <button type="button" className="btn btn-bloco" disabled={ocupado}
                onClick={() => executar(() => rpc(sb, 'permitir_suporte', { p_horas: 24 }), 'Pedido enviado. O suporte do Butigás foi avisado.')}>
                <LifeBuoy size={18} />Chamar o suporte
              </button>
            </div>
          )}
        </div>
        <div className="cartao">
          <h2>O que o suporte fez</h2>
          <p className="suave">Entradas, saídas e cada alteração dos últimos 30 dias.</p>
          {!d.registros?.length ? <p className="suave">Nada registrado.</p> : (
            <div className="suporte-registros">
              {d.registros.map((r, i) => (
                <div key={i} className="suporte-registro">
                  <span>{resumo(r)}</span>
                  <small className="suave">{dataHora(r.em)}</small>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <Confirmacao aberto={encerrar} titulo="Encerrar o acesso de suporte?" textoSim="Encerrar"
        onSim={() => { setEncerrar(false); executar(() => rpc(sb, 'encerrar_suporte'), 'Acesso encerrado. O suporte saiu do seu painel.'); }}
        onNao={() => setEncerrar(false)}>
        <p>O suporte do Butigás sai do seu painel na hora. Se ele entrar de novo, você é avisado.</p>
      </Confirmacao>
    </div>
  );
}
