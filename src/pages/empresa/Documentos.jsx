import { useState } from 'react';
import { FileCheck2, ShieldAlert } from 'lucide-react';
import { Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { mensagemErro } from '../../lib/erros.js';
import { cnpjBonito, soDigitos } from '../../lib/formatar.js';

// CNPJ e registro da ANP: sem eles o depósito não recebe pedidos (o banco confere)
export function FormDocumentos({ sb, revenda, onSalvo, rotuloBotao = 'Salvar documentos' }) {
  const [cnpj, setCnpj] = useState(revenda.cnpj ? cnpjBonito(revenda.cnpj) : '');
  const [anp, setAnp] = useState(revenda.registro_anp || '');
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function salvar(e) {
    e.preventDefault(); setMsg(null);
    if (soDigitos(cnpj).length !== 14) { setMsg({ tipo: 'erro', texto: 'Digite os 14 números do CNPJ.' }); return; }
    if (soDigitos(anp).length < 4) { setMsg({ tipo: 'erro', texto: 'Digite o número do registro (autorização) da ANP.' }); return; }
    setOcupado(true);
    try {
      await rpc(sb, 'definir_documentos_revenda', { p_cnpj: soDigitos(cnpj), p_registro_anp: anp.trim() });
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
        <small className="suave">Está no documento de autorização da ANP para revenda de GLP.</small>
      </label>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <button className="btn btn-bloco" disabled={ocupado}><FileCheck2 size={18} />{ocupado ? 'Salvando…' : rotuloBotao}</button>
    </form>
  );
}

// Aviso no topo do painel enquanto faltar CNPJ ou ANP
export default function DocumentosPendentes({ sb, perfil, recarregarPerfil }) {
  const dono = perfil.papel === 'dono';
  return (
    <div className="cartao docs-pendentes" role="alert">
      <div className="docs-cabeca">
        <ShieldAlert size={26} className="docs-ic" />
        <div>
          <strong>Complete o cadastro para receber pedidos</strong>
          <p className="suave">
            {dono
              ? 'Para receber pedidos pelo Butigás, informe o CNPJ e o registro da ANP do depósito. É uma exigência para a revenda de gás. Enquanto isso, o painel funciona, mas os pedidos não chegam.'
              : 'O depósito ainda não recebe pedidos: o dono precisa informar o CNPJ e o registro da ANP no painel.'}
          </p>
        </div>
      </div>
      {dono && <FormDocumentos sb={sb} revenda={perfil.revenda} onSalvo={recarregarPerfil} rotuloBotao="Salvar e começar a receber pedidos" />}
    </div>
  );
}
