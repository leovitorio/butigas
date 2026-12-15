import { useState } from 'react';
import { Plus } from 'lucide-react';
import Modal from '../../components/Modal.jsx';
import { Aviso } from '../../components/Estados.jsx';
import { CampoTelefone } from '../../components/Campos.jsx';
import CamposEndereco from '../../components/CamposEndereco.jsx';
import { rpc } from '../../lib/supabase.js';
import { soDigitos, telefoneE164 } from '../../lib/formatar.js';
import { ENDERECO_VAZIO, acharCidade, ruaENumero } from '../../lib/endereco.js';
import { geocodificarProspect } from './prospects-comum.js';
import { erroRevenda } from './RevendaTeste.jsx';

// Cadastro manual: nome, endereço e telefone achados no Google
export default function NovaEmpresa({ sb, onFechar, onSalva }) {
  const [nome, setNome] = useState('');
  const [endereco, setEndereco] = useState(ENDERECO_VAZIO);
  const [telefone, setTelefone] = useState('');
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function salvar(e) {
    e.preventDefault(); setErro(null);
    const tel = telefoneE164(telefone);
    if (!nome.trim()) { setErro('Informe o nome da empresa.'); return; }
    if (!endereco.logradouro.trim()) { setErro('Informe o CEP ou escreva a rua.'); return; }
    if (!endereco.municipio.trim()) { setErro('Informe a cidade.'); return; }
    const cidade = acharCidade(endereco.municipio);
    if (!cidade) { setErro(`${endereco.municipio.trim()} não está nas regiões atendidas (BH ou Itabira).`); return; }
    if (!tel) { setErro('Informe o telefone com DDD.'); return; }
    const lido = {
      ...cidade, endereco: ruaENumero(endereco), bairro: endereco.bairro.trim() || null,
      cep: soDigitos(endereco.cep).length === 8 ? soDigitos(endereco.cep) : null,
    };
    setOcupado(true);
    try {
      const pos = await geocodificarProspect(lido).catch(() => null); // sem posição, salva do mesmo jeito
      await rpc(sb, 'admin_adicionar_prospect', {
        p_nome: nome.trim(), p_endereco: lido.endereco, p_telefone: tel, p_municipio: lido.municipio, p_regiao: lido.regiao,
        p_bairro: lido.bairro, p_cep: lido.cep, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null,
      });
      onSalva({ nome: nome.trim(), regiao: lido.regiao });
    } catch (err) { setErro(erroRevenda(err)); } finally { setOcupado(false); }
  }

  return (
    <Modal aberto onFechar={ocupado ? undefined : onFechar} titulo="Nova empresa" largo>
      <form noValidate onSubmit={salvar}>
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <label className="campo"><span>Nome</span>
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome como está no Google" autoFocus />
        </label>
        <CamposEndereco valor={endereco} onMudar={setEndereco} colar />
        <CampoTelefone valor={telefone} onMudar={setTelefone} rotulo="Telefone (WhatsApp)" ajuda="É neste número que a empresa recebe o convite e o código de acesso." />
        <div className="linha">
          <button className="btn" disabled={ocupado}><Plus size={18} />{ocupado ? 'Salvando…' : 'Salvar empresa'}</button>
          <button type="button" className="btn btn-sec" onClick={onFechar} disabled={ocupado}>Cancelar</button>
        </div>
      </form>
    </Modal>
  );
}
