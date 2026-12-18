import { useState } from 'react';
import { FileCheck2, ShieldAlert } from 'lucide-react';
import { Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { mensagemErro } from '../../lib/erros.js';
import { cnpjBonito, soDigitos } from '../../lib/formatar.js';

// CNPJ sempre; autorização da ANP só para quem vende gás (só água não precisa). O banco confere.
export function FormDocumentos({ sb, revenda, onSalvo, rotuloBotao = 'Salvar documentos' }) {
  const anpObrigatoria = revenda.anp_obrigatorio !== false;
  const [cnpj, setCnpj] = useState(revenda.cnpj ? cnpjBonito(revenda.cnpj) : '');
  const [anp, setAnp] = useState(revenda.registro_anp || '');
  const [msg, setMsg] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function salvar(e) {
    e.preventDefault(); setMsg(null);
    if (soDigitos(cnpj).length !== 14) { setMsg({ tipo: 'erro', texto: 'Digite os 14 números do CNPJ.' }); return; }
    if ((anpObrigatoria || anp.trim()) && soDigitos(anp).length < 4) { setMsg({ tipo: 'erro', texto: 'Digite o número do registro (autorização) da ANP.' }); return; }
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
      <label className="campo"><span>Registro (autorização) da ANP{!anpObrigatoria && ' (opcional)'}</span>
        <input placeholder="Número da autorização de revenda" maxLength={30} value={anp} onChange={(e) => { setMsg(null); setAnp(e.target.value); }} />
        <small className="suave">{anpObrigatoria ? 'Está no documento de autorização da ANP para revenda de GLP. Obrigatório para quem vende gás.' : 'Seu depósito vende só água: a autorização da ANP não é obrigatória.'}</small>
      </label>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <button className="btn btn-bloco" disabled={ocupado}><FileCheck2 size={18} />{ocupado ? 'Salvando…' : rotuloBotao}</button>
    </form>
  );
}

// Aviso no topo do painel enquanto faltar CNPJ ou ANP
const dataHora = (d) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às');

export default function DocumentosPendentes({ sb, perfil, recarregarPerfil }) {
  const dono = perfil.papel === 'dono';
  const r = perfil.revenda;
  const docs = r.anp_obrigatorio === false ? 'o CNPJ' : 'o CNPJ e a autorização da ANP';
  // Dentro do prazo: recebe pedidos normalmente, com o aviso de até quando
  const noPrazo = r.documentos_ate && new Date(r.documentos_ate) > new Date();
  const dias = noPrazo ? Math.max(1, Math.ceil((new Date(r.documentos_ate) - new Date()) / 86400000)) : 0;
  return (
    <div className="cartao docs-pendentes" role="alert">
      <div className="docs-cabeca">
        <ShieldAlert size={26} className="docs-ic" />
        <div>
          <strong>{noPrazo ? `Falta${dias > 1 ? 'm' : ''} ${dias} dia${dias > 1 ? 's' : ''} para informar os documentos` : 'Seu depósito parou de receber pedidos'}</strong>
          <p className="suave">
            {noPrazo
              ? (dono
                ? `Informe ${docs} até ${dataHora(r.documentos_ate)}. Até lá, os pedidos chegam normalmente; depois, só com os documentos.`
                : `O dono precisa informar ${docs} até ${dataHora(r.documentos_ate)}. Depois disso, os pedidos param de chegar.`)
              : (dono
                ? `O prazo terminou. Informe ${docs} para voltar a receber pedidos na hora.`
                : `O depósito não recebe pedidos até o dono informar ${docs} no painel.`)}
          </p>
        </div>
      </div>
      {dono && <FormDocumentos sb={sb} revenda={perfil.revenda} onSalvo={recarregarPerfil} rotuloBotao={noPrazo ? 'Salvar documentos' : 'Salvar e voltar a receber pedidos'} />}
    </div>
  );
}
