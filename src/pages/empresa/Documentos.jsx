import { useState } from 'react';
import { FileCheck2, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { mensagemErro } from '../../lib/erros.js';
import { cnpjBonito, soDigitos } from '../../lib/formatar.js';

// Por que os documentos importam (não são obrigatórios para receber pedidos)
export function textoImportancia(soAgua) {
  return soAgua
    ? 'Não é obrigatório para receber pedidos, mas é muito importante: o CNPJ dá segurança aos clientes e protege o seu depósito.'
    : 'Não é obrigatório para receber pedidos, mas é muito importante: a venda de gás exige a autorização da ANP, e os dados dão segurança aos clientes e protegem o seu depósito numa fiscalização.';
}

// CNPJ e autorização da ANP: os dois são opcionais; o que for preenchido o banco confere.
export function FormDocumentos({ sb, revenda, onSalvo, rotuloBotao = 'Salvar documentos' }) {
  const soAgua = revenda.anp_obrigatorio === false;
  const [cnpj, setCnpj] = useState(revenda.cnpj ? cnpjBonito(revenda.cnpj) : '');
  const [anp, setAnp] = useState(revenda.registro_anp || '');
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function salvar(e) {
    e.preventDefault(); setMsg(null);
    const d = soDigitos(cnpj);
    if (d && d.length !== 14) { setMsg({ tipo: 'erro', texto: 'Digite os 14 números do CNPJ ou deixe em branco.' }); return; }
    if (anp.trim() && soDigitos(anp).length < 4) { setMsg({ tipo: 'erro', texto: 'Confira o número do registro (autorização) da ANP ou deixe em branco.' }); return; }
    setOcupado(true);
    try {
      await rpc(sb, 'definir_documentos_revenda', { p_cnpj: d, p_registro_anp: anp.trim() });
      await onSalvo?.();
      setMsg({ tipo: 'ok', texto: 'Documentos salvos.' });
    } catch (err) { setMsg({ tipo: 'erro', texto: mensagemErro(err) }); } finally { setOcupado(false); }
  }

  return (
    <form noValidate onSubmit={salvar} className="docs-form">
      <label className="campo"><span>CNPJ do depósito</span>
        <input inputMode="numeric" placeholder="00.000.000/0000-00" value={cnpj} onChange={(e) => { setMsg(null); setCnpj(cnpjBonito(soDigitos(e.target.value).slice(0, 14))); }} />
      </label>
      <label className="campo"><span>Registro (autorização) da ANP</span>
        <input placeholder="Número da autorização de revenda" maxLength={30} value={anp} onChange={(e) => { setMsg(null); setAnp(e.target.value); }} />
        <small className="suave">{soAgua ? 'Seu depósito vende só água: a autorização da ANP não se aplica.' : 'Está no documento de autorização da ANP para revenda de GLP.'}</small>
      </label>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <button className="btn btn-bloco" disabled={ocupado}><FileCheck2 size={18} />{ocupado ? 'Salvando…' : rotuloBotao}</button>
    </form>
  );
}

// Aviso no topo do painel enquanto faltar CNPJ ou ANP: só lembra; o formulário fica em Dados do depósito
export default function DocumentosPendentes({ perfil }) {
  const dono = perfil.papel === 'dono';
  const soAgua = perfil.revenda.anp_obrigatorio === false;
  const docs = soAgua ? 'o CNPJ' : 'o CNPJ e a autorização da ANP';
  return (
    <div className="cartao docs-pendentes" role="status">
      <div className="docs-cabeca">
        <ShieldAlert size={26} className="docs-ic" />
        <div>
          <strong>Informe {docs} do depósito</strong>
          <p className="suave">{textoImportancia(soAgua)}{!dono && ' Peça ao dono para informar no painel.'}</p>
          {dono && <Link to="/empresa/dados#documentos" className="btn btn-sec btn-peq docs-ir"><FileCheck2 size={16} />Informar em Dados do depósito</Link>}
        </div>
      </div>
    </div>
  );
}
