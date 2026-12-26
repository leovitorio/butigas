import { useState } from 'react';
import { LocateFixed, MapPinCheck } from 'lucide-react';
import Modal from '../../components/Modal.jsx';
import CamposEndereco from '../../components/CamposEndereco.jsx';
import { Aviso } from '../../components/Estados.jsx';
import { CampoTelefone } from '../../components/Campos.jsx';
import { rpc } from '../../lib/supabase.js';
import { mensagemErro } from '../../lib/erros.js';
import { telefoneE164 } from '../../lib/formatar.js';
import { geocodificar, minhaLocalizacao } from '../../lib/geo.js';
import { ENDERECO_VAZIO, acharCidade, ruaENumero } from '../../lib/endereco.js';

// A função ainda não existe no banco: falta rodar o instalar.sql novo
export const erroRevenda = (e) => (e?.extra?.code === 'PGRST202'
  ? 'O banco está desatualizado. Rode o supabase/instalar.sql no SQL Editor do Supabase e tente de novo.'
  : mensagemErro(e));

// Revenda de mentira para experimentar o app. Pode ser excluída depois, com tudo o que gerou.
export default function RevendaTeste({ sb, onFechar, onCriada }) {
  const [nome, setNome] = useState('Depósito Teste');
  const [telefone, setTelefone] = useState('');
  const [endereco, setEndereco] = useState(ENDERECO_VAZIO);
  const [raio, setRaio] = useState(20);
  const [local, setLocal] = useState(null); // posição do aparelho; sem ela, vale o endereço
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function usarMinha() {
    setErro(null); setOcupado(true);
    try {
      const pos = await minhaLocalizacao();
      if (pos.precisao > 300) setErro('A localização deste aparelho veio imprecisa. Escreva o endereço.'); else setLocal(pos);
    } catch (e) { setErro(e.message); } finally { setOcupado(false); }
  }

  async function salvar(e) {
    e.preventDefault(); setErro(null);
    const tel = telefoneE164(telefone);
    if (!nome.trim()) { setErro('Dê um nome para o depósito.'); return; }
    if (!tel) { setErro('Informe um WhatsApp válido, com DDD.'); return; }
    if (!endereco.municipio.trim()) { setErro('Informe o CEP ou escreva a cidade.'); return; }
    const cidade = acharCidade(endereco.municipio);
    if (!cidade) { setErro(`${endereco.municipio.trim()} não está nas regiões atendidas (BH ou Itabira).`); return; }
    const rua = endereco.logradouro.trim() ? ruaENumero(endereco) : null;
    if (!local && !rua) { setErro('Informe o endereço ou use a sua localização.'); return; }
    if (!(Number(raio) > 0 && Number(raio) <= 100)) { setErro('O raio deve ficar entre 1 e 100 km.'); return; }
    setOcupado(true);
    try {
      let pos = local;
      if (!pos) {
        pos = await geocodificar([rua, endereco.bairro.trim(), cidade.municipio, 'MG', 'Brasil'].filter(Boolean).join(', ')).catch(() => null);
        if (!pos) { setErro('Não achei esse endereço no mapa. Confira a rua e o número ou use a sua localização.'); return; }
      }
      await rpc(sb, 'admin_criar_revenda_teste', {
        p_nome: nome.trim(), p_telefone_dono: tel, p_endereco: rua && [rua, endereco.bairro.trim()].filter(Boolean).join(' - '), p_municipio: cidade.municipio,
        p_regiao: cidade.regiao, p_lat: pos.lat, p_lng: pos.lng, p_raio_km: Number(raio),
      });
      onCriada(nome.trim());
    } catch (err) { setErro(erroRevenda(err)); } finally { setOcupado(false); }
  }

  return (
    <Modal aberto onFechar={ocupado ? undefined : onFechar} titulo="Novo depósito de teste" largo>
      <form noValidate onSubmit={salvar}>
        <p className="suave">Não precisa de CNPJ nem de registro ANP. Enquanto estiver ativo, ele recebe pedidos de verdade da região: exclua quando terminar.</p>
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <div className="grade-2">
          <label className="campo"><span>Nome no app</span><input value={nome} onChange={(e) => setNome(e.target.value)} /></label>
          <CampoTelefone valor={telefone} onMudar={setTelefone} rotulo="WhatsApp do dono *" ajuda="Use um número seu: é com ele que você entra como depósito." />
        </div>
        <CamposEndereco valor={endereco} onMudar={setEndereco} colar />
        <label className="campo"><span>Raio de entrega (km)</span>
          <input type="number" min="1" max="100" value={raio} onChange={(e) => setRaio(e.target.value)} />
        </label>
        <div className="linha mb">
          <button type="button" className="btn btn-sec btn-peq" disabled={ocupado} onClick={local ? () => setLocal(null) : usarMinha}>
            {local ? <><MapPinCheck size={18} />Usando a sua localização · trocar pelo endereço</> : <><LocateFixed size={18} />Usar minha localização</>}
          </button>
        </div>
        <div className="linha">
          <button className="btn" disabled={ocupado}>{ocupado ? 'Aguarde…' : 'Criar depósito de teste'}</button>
          <button type="button" className="btn btn-sec" onClick={onFechar} disabled={ocupado}>Cancelar</button>
        </div>
      </form>
    </Modal>
  );
}
