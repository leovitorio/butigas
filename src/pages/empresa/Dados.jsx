import { useEffect, useState } from 'react';
import { Check, FileCheck2, MapPin, Pencil, ShieldAlert, Trash2 } from 'lucide-react';
import { Link, useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import { Aviso } from '../../components/Estados.jsx';
import { CampoTelefone } from '../../components/Campos.jsx';
import { Confirmacao } from '../../components/Modal.jsx';
import { rpc } from '../../lib/supabase.js';
import { useRascunho } from '../../lib/aoVivo.js';
import { mensagemErro } from '../../lib/erros.js';
import { mascaraTelefone, telefoneE164 } from '../../lib/formatar.js';
import TrocarEndereco from './TrocarEndereco.jsx';
import { FormDocumentos, textoImportancia } from './Documentos.jsx';

const FRASE = 'EXCLUIR MEU DEPOSITO';
// Maiúsculas ou minúsculas, com ou sem acento: o banco confere do mesmo jeito
const fraseOk = (s) => s.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase() === FRASE;
const km = (v) => String(Number(v)).replace('.', ',');

// /empresa/dados — o dono vê e muda os dados do depósito, ou exclui o cadastro
export default function Dados() {
  const { sb, perfil, recarregarPerfil } = useOutletContext();
  const { hash } = useLocation();
  // Vindo do aviso do painel: rola até os documentos
  useEffect(() => { if (hash === '#documentos') document.getElementById('documentos')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [hash]);
  const navegar = useNavigate();
  const r = perfil.revenda;
  const [nome, setNome] = useRascunho(r.nome);
  const [tel, setTel] = useRascunho(mascaraTelefone(String(r.telefone_principal || '').replace(/^55/, '')));
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [trocando, setTrocando] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [erroExcluir, setErroExcluir] = useState(null);
  const [frase, setFrase] = useState('');

  const telSalvo = mascaraTelefone(String(r.telefone_principal || '').replace(/^55/, ''));
  const mudou = nome.trim() !== r.nome || tel !== telSalvo;

  async function salvar(e) {
    e.preventDefault(); setMsg(null);
    if (nome.trim().length < 2) { setMsg({ tipo: 'erro', texto: 'Informe o nome do depósito.' }); return; }
    const e164 = tel.trim() ? telefoneE164(tel) : '';
    if (tel.trim() && !e164) { setMsg({ tipo: 'erro', texto: 'Confira o WhatsApp: use o DDD e o número.' }); return; }
    setOcupado(true);
    try {
      await rpc(sb, 'definir_dados_revenda', { p_nome: nome.trim(), p_telefone: e164 || null });
      await recarregarPerfil();
      setMsg({ tipo: 'ok', texto: 'Dados salvos.' });
    } catch (err) { setMsg({ tipo: 'erro', texto: mensagemErro(err) }); } finally { setOcupado(false); }
  }

  async function excluir() {
    setOcupado(true); setErroExcluir(null);
    try {
      if (!fraseOk(frase)) { setErroExcluir(`Escreva ${FRASE} para confirmar.`); setOcupado(false); return; }
      await rpc(sb, 'excluir_meu_deposito', { p_confirmacao: frase.trim() });
      await sb.auth.signOut();
      navegar('/', { replace: true });
    } catch (err) { setErroExcluir(mensagemErro(err)); setOcupado(false); }
  }

  return (
    <div>
      <h1>Dados do depósito</h1>

      <form noValidate className="cartao" onSubmit={salvar}>
        <label className="campo"><span>Nome do depósito</span>
          <input value={nome} maxLength={120} onChange={(e) => { setMsg(null); setNome(e.target.value); }} />
        </label>
        <CampoTelefone valor={tel} onMudar={(v) => { setMsg(null); setTel(v); }} rotulo="WhatsApp do depósito"
          ajuda="Número de contato do depósito. Para mudar quem entra no painel, use Membros." />
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        <button className="btn btn-bloco" disabled={ocupado || !mudou}>
          {ocupado ? 'Salvando…' : mudou ? 'Salvar dados' : <><Check size={18} />Dados salvos</>}
        </button>
      </form>

      <div id="documentos" className={`cartao${r.documentos_ok ? '' : ' docs-pendentes'}`}>
        <h2 className="ic-texto">{r.documentos_ok ? <FileCheck2 size={20} /> : <ShieldAlert size={20} className="docs-ic" />}Documentos{!r.documentos_ok && ' · falta informar'}</h2>
        <p className="suave">{textoImportancia(r.anp_obrigatorio === false)}</p>
        <FormDocumentos sb={sb} revenda={r} onSalvo={recarregarPerfil} />
      </div>

      <div className="cartao">
        <h2 className="ic-texto"><MapPin size={20} />Endereço</h2>
        <p>{r.endereco || 'Sem endereço'}{r.municipio ? ` · ${r.municipio}` : ''}</p>
        <p className="suave">Os pedidos chegam pela distância a partir daqui, até {km(r.raio_km)} km (ajuste o raio em <Link to="/empresa/solicitacoes">Solicitações</Link>).</p>
        <button type="button" className="btn btn-sec" onClick={() => setTrocando(true)}><Pencil size={18} />Mudar endereço</button>
      </div>

      {!perfil.suporte_ate && <div className="cartao cartao-perigo">
        <h2 className="ic-texto"><Trash2 size={20} />Excluir cadastro</h2>
        <p className="suave">O depósito sai do Butigás e ninguém mais entra no painel. Se já houve pedidos ou faturas, esse histórico fica guardado, como pede a lei, mas o depósito não recebe mais nada.</p>
        <p className="suave">Antes, conclua as entregas em andamento e deixe as faturas em dia (fatura sem valor a pagar não impede).</p>
        <button type="button" className="btn btn-perigo" onClick={() => { setErroExcluir(null); setFrase(''); setExcluindo(true); }}><Trash2 size={18} />Excluir meu depósito</button>
      </div>}

      {trocando && (
        <TrocarEndereco sb={sb} revenda={r} onFechar={() => setTrocando(false)}
          onSalvo={async () => { await recarregarPerfil(); setTrocando(false); setMsg({ tipo: 'ok', texto: 'Endereço salvo.' }); }} />
      )}

      <Confirmacao aberto={excluindo} titulo="Excluir o depósito?" perigo ocupado={ocupado} bloqueado={!fraseOk(frase)}
        textoSim="Sim, excluir o depósito" textoNao="Não, voltar" onSim={excluir} onNao={() => setExcluindo(false)}>
        <p>Tem certeza? <strong>{r.nome}</strong> deixa de receber pedidos e todos os membros perdem o acesso. Não dá para desfazer.</p>
        <label className="campo"><span>Para confirmar, escreva <strong>{FRASE}</strong></span>
          <input value={frase} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder={FRASE}
            onChange={(e) => { setErroExcluir(null); setFrase(e.target.value); }} />
        </label>
        {erroExcluir && <Aviso tipo="erro">{erroExcluir}</Aviso>}
      </Confirmacao>
    </div>
  );
}
