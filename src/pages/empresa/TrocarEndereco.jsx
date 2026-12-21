import { useState } from 'react';
import { LocateFixed, MapPinCheck } from 'lucide-react';
import Modal from '../../components/Modal.jsx';
import CamposEndereco from '../../components/CamposEndereco.jsx';
import { Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { mensagemErro } from '../../lib/erros.js';
import { acharNoMapa, minhaLocalizacao, enderecoPelaLocalizacao } from '../../lib/geo.js';
import { mascaraCep } from '../../lib/formatar.js';
import { ENDERECO_VAZIO, acharCidade, lerEndereco, ruaENumero, separarNumero, faltaNumero } from '../../lib/endereco.js';

// O dono muda o endereço da revenda, com busca pelo CEP
export default function TrocarEndereco({ sb, revenda, onFechar, onSalvo }) {
  const [endereco, setEndereco] = useState(() => {
    const lido = revenda.endereco ? lerEndereco(`${revenda.endereco}, ${revenda.municipio}`) : null;
    return { ...ENDERECO_VAZIO, ...separarNumero(lido?.endereco), bairro: lido?.bairro || '', municipio: revenda.municipio || '' };
  });
  const [local, setLocal] = useState(null);
  const [avisoLocal, setAvisoLocal] = useState(null);
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  // Duas etapas: a localização acha o CEP e o endereço vem pelo CEP (como no pedido do cliente).
  // O ponto exato do depósito no mapa é o do aparelho.
  async function usarLocal() {
    setErro(null); setAvisoLocal(null); setOcupado(true);
    try {
      const pos = await minhaLocalizacao();
      setLocal(pos);
      const { endereco: achado, aviso } = await enderecoPelaLocalizacao(pos);
      if (achado) {
        setEndereco((x) => ({
          ...x, cep: mascaraCep(achado.cep), logradouro: achado.logradouro, bairro: achado.bairro, municipio: achado.municipio || x.municipio,
          ...(achado.logradouro.trim().toLowerCase() !== x.logradouro.trim().toLowerCase() && { numero: '' }),
        }));
      }
      setAvisoLocal(aviso);
    } catch (e) { setErro(e.message); } finally { setOcupado(false); }
  }

  async function salvar(e) {
    e.preventDefault(); setErro(null);
    if (!endereco.logradouro.trim()) { setErro('Informe o CEP ou escreva a rua.'); return; }
    if (faltaNumero(endereco)) { setErro(faltaNumero(endereco)); return; }
    if (!endereco.municipio.trim()) { setErro('Informe a cidade.'); return; }
    const cidade = acharCidade(endereco.municipio);
    if (!cidade) { setErro(`Ainda não atendemos ${endereco.municipio.trim()}. Fale com o Butigás.`); return; }
    setOcupado(true);
    try {
      const rua = ruaENumero(endereco); const bairro = endereco.bairro.trim();
      const pos = local || await acharNoMapa({ rua, bairro, municipio: cidade.municipio, cep: endereco.cep });
      if (!pos) { setErro('Não achamos esse endereço no mapa. Se você está no depósito, use a sua localização.'); return; }
      await rpc(sb, 'definir_endereco_revenda', {
        p_endereco: [rua, bairro].filter(Boolean).join(' - '), p_municipio: cidade.municipio, p_regiao: cidade.regiao, p_lat: pos.lat, p_lng: pos.lng,
      });
      await onSalvo();
    } catch (err) { setErro(mensagemErro(err)); } finally { setOcupado(false); }
  }

  return (
    <Modal aberto onFechar={ocupado ? undefined : onFechar} titulo="Endereço do depósito" largo>
      <form noValidate onSubmit={salvar}>
        <p className="suave">O raio de entrega é medido a partir deste endereço.</p>
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <CamposEndereco valor={endereco} onMudar={setEndereco} />
        <button type="button" className="btn btn-sec btn-peq mb" disabled={ocupado} onClick={local ? () => setLocal(null) : usarLocal}>
          {local ? <><MapPinCheck size={18} />Usando a localização do aparelho · desfazer</> : <><LocateFixed size={18} />Estou no depósito: usar minha localização</>}
        </button>
        {avisoLocal && <Aviso tipo="alerta">{avisoLocal}</Aviso>}
        <div className="linha">
          <button className="btn" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar endereço'}</button>
          <button type="button" className="btn btn-sec" onClick={onFechar} disabled={ocupado}>Cancelar</button>
        </div>
      </form>
    </Modal>
  );
}
