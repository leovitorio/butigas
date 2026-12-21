import { useState } from 'react';
import { Plus } from 'lucide-react';
import Modal from '../../components/Modal.jsx';
import { Aviso } from '../../components/Estados.jsx';
import { CampoTelefone } from '../../components/Campos.jsx';
import CamposEndereco from '../../components/CamposEndereco.jsx';
import { rpc } from '../../lib/supabase.js';
import { telefoneE164 } from '../../lib/formatar.js';
import { acharNoMapa } from '../../lib/geo.js';
import { ENDERECO_VAZIO, acharCidade, ruaENumero, faltaNumero } from '../../lib/endereco.js';
import { erroRevenda } from './RevendaTeste.jsx';

// Cadastro manual: nome, endereço e WhatsApp. A revenda já nasce ativa.
export default function NovaRevenda({ sb, onFechar, onCriada }) {
  const [nome, setNome] = useState('');
  const [endereco, setEndereco] = useState(ENDERECO_VAZIO);
  const [telefone, setTelefone] = useState('');
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function salvar(e) {
    e.preventDefault(); setErro(null);
    const tel = telefoneE164(telefone);
    if (!nome.trim()) { setErro('Informe o nome do depósito.'); return; }
    if (!endereco.logradouro.trim()) { setErro('Informe o CEP ou escreva a rua.'); return; }
    if (faltaNumero(endereco)) { setErro(faltaNumero(endereco)); return; }
    if (!endereco.municipio.trim()) { setErro('Informe a cidade.'); return; }
    const cidade = acharCidade(endereco.municipio);
    if (!cidade) { setErro(`${endereco.municipio.trim()} não está nas regiões atendidas (BH ou Itabira).`); return; }
    if (!tel) { setErro('Informe o WhatsApp com DDD.'); return; }
    const rua = ruaENumero(endereco); const bairro = endereco.bairro.trim();
    setOcupado(true);
    try {
      const pos = await acharNoMapa({ rua, bairro, municipio: cidade.municipio, cep: endereco.cep });
      if (!pos) { setErro('Não achei esse endereço no mapa. Confira a rua e o bairro: é dele que sai a distância até os pedidos.'); return; }
      await rpc(sb, 'admin_criar_revenda', {
        p_nome: nome.trim(), p_telefone: tel, p_endereco: [rua, bairro].filter(Boolean).join(' - '),
        p_municipio: cidade.municipio, p_regiao: cidade.regiao, p_lat: pos.lat, p_lng: pos.lng,
      });
      onCriada(nome.trim());
    } catch (err) { setErro(erroRevenda(err)); } finally { setOcupado(false); }
  }

  return (
    <Modal aberto onFechar={ocupado ? undefined : onFechar} titulo="Novo depósito" largo>
      <form noValidate onSubmit={salvar}>
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <label className="campo"><span>Nome</span>
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome que o cliente vai ver" autoFocus />
        </label>
        <CamposEndereco valor={endereco} onMudar={setEndereco} colar />
        <CampoTelefone valor={telefone} onMudar={setTelefone} rotulo="Celular" ajuda="É neste número que o depósito recebe o código por SMS e entra no app." />
        <p className="suave">Ele começa ativo, com raio de 20 km. O dono tem 7 dias para informar o CNPJ e, se vender gás, a autorização da ANP; depois disso, sem eles, o depósito para de receber pedidos.</p>
        <div className="linha">
          <button className="btn" disabled={ocupado}><Plus size={18} />{ocupado ? 'Salvando…' : 'Cadastrar depósito'}</button>
          <button type="button" className="btn btn-sec" onClick={onFechar} disabled={ocupado}>Cancelar</button>
        </div>
      </form>
    </Modal>
  );
}
