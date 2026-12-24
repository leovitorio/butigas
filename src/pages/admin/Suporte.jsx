import { useEffect, useState } from 'react';
import { LifeBuoy, LogIn } from 'lucide-react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import { rpc, CHAVE_SUPORTE } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { useIntervalo } from '../../lib/hooks.js';
import { mensagemErro } from '../../lib/erros.js';

const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

// Depósitos cujo dono liberou o acesso de suporte: o admin entra no painel deles pelo tempo liberado
export default function Suporte() {
  const { sb } = useOutletContext();
  const navegar = useNavigate();
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState(null);
  const [msg, setMsg] = useState(null);
  const [entrando, setEntrando] = useState(null);

  const carregar = () => rpc(sb, 'admin_suporte_liberado').then((r) => { setLista(r || []); setErro(null); }).catch(setErro);
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['revendas', 'revenda_membros', 'notificacoes'], carregar, { rede: false });
  useIntervalo(carregar, 30000);

  async function entrar(x) {
    setEntrando(x.revenda_id); setMsg(null);
    try {
      await rpc(sb, 'admin_entrar_suporte', { p_revenda_id: x.revenda_id });
      sessionStorage.setItem(CHAVE_SUPORTE, '1');
      navegar('/empresa');
    } catch (e) { setMsg(mensagemErro(e)); await carregar(); } finally { setEntrando(null); }
  }

  if (erro && !lista) return <Erro erro={erro} onTentar={carregar} />;
  if (!lista) return <Carregando />;

  return (
    <div className="pilha">
      <h1 className="ic-texto"><LifeBuoy size={26} />Acesso de suporte</h1>
      <p className="suave">
        O dono libera o acesso no menu Suporte do painel dele, por 1, 4 ou 24 horas. Você entra no painel dele como dono, e tudo o que fizer fica
        registrado para ele ver. Use só para ajudar no que ele pediu.
      </p>
      {msg && <Aviso tipo="erro">{msg}</Aviso>}
      {!lista.length ? (
        <Vazio icone={LifeBuoy} titulo="Nenhum depósito liberou o acesso">Quando um dono liberar o suporte, ele aparece aqui e você recebe uma notificação.</Vazio>
      ) : (
        <div className="grade-cartoes">
          {lista.map((x) => (
            <div key={x.revenda_id} className="cartao pilha">
              <div>
                <strong>{x.revenda_nome}</strong>
                <small className="suave" style={{ display: 'block' }}>{x.municipio ? `${x.municipio} · ` : ''}liberado até {hora(x.expira_em)}{x.usada_em ? ` · você entrou às ${hora(x.usada_em)}` : ''}</small>
              </div>
              <button type="button" className="btn btn-bloco" disabled={Boolean(entrando)} onClick={() => entrar(x)}>
                <LogIn size={18} />{x.estou_dentro ? 'Voltar ao painel' : 'Entrar no painel'}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
