import { useEffect, useState } from 'react';
import { LifeBuoy, LogIn, Search } from 'lucide-react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import { rpc, CHAVE_SUPORTE } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { useIntervalo } from '../../lib/hooks.js';
import { mensagemErro } from '../../lib/erros.js';
import { simples } from '../../lib/endereco.js';

const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

// O admin entra no painel de qualquer depósito ativo; quem pediu ajuda aparece primeiro
export default function Suporte() {
  const { sb } = useOutletContext();
  const navegar = useNavigate();
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState(null);
  const [msg, setMsg] = useState(null);
  const [entrando, setEntrando] = useState(null);
  const [busca, setBusca] = useState('');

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

  const alvo = simples(busca.trim());
  const vistos = lista.filter((x) => simples(`${x.revenda_nome} ${x.municipio || ''}`).includes(alvo));

  return (
    <div className="pilha">
      <h1 className="ic-texto"><LifeBuoy size={26} />Acesso de suporte</h1>
      <p className="suave">
        Você entra no painel do depósito como dono, por 1 hora de cada vez (até 24 horas, se ele chamou). O dono é avisado quando você entra e vê tudo o que você mudar.
        Use só para dar suporte.
      </p>
      {msg && <Aviso tipo="erro">{msg}</Aviso>}
      {lista.length > 6 && (
        <label className="campo"><span className="ic-texto"><Search size={17} />Procurar depósito</span>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome ou cidade" />
        </label>
      )}
      {!vistos.length ? (
        <Vazio icone={LifeBuoy} titulo={busca ? 'Nenhum depósito encontrado' : 'Nenhum depósito ativo'}>{busca ? 'Confira o nome ou a cidade.' : 'Os depósitos aparecem aqui depois de ativar o cadastro.'}</Vazio>
      ) : (
        <div className="grade-cartoes">
          {vistos.map((x) => (
            <div key={x.revenda_id} className="cartao pilha">
              <div>
                <strong>{x.revenda_nome}</strong>{x.pediu_ajuda && <span className="selo selo-alerta" style={{ marginLeft: '0.4rem' }}>Pediu ajuda</span>}
                <small className="suave" style={{ display: 'block' }}>{[x.municipio, x.pediu_ajuda && `chamou às ${hora(x.criada_em)}`, x.estou_dentro && `seu acesso vai até ${hora(x.expira_em)}`].filter(Boolean).join(' · ')}</small>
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
