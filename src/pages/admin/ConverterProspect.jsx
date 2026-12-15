import { useState } from 'react';
import Modal from '../../components/Modal.jsx';
import { Erro } from '../../components/Estados.jsx';
import { CampoTelefone } from '../../components/Campos.jsx';
import CamposEndereco from '../../components/CamposEndereco.jsx';
import { rpc } from '../../lib/supabase.js';
import { cnpjBonito, mascaraCep, mascaraTelefone, telefoneE164 } from '../../lib/formatar.js';
import { eCelular, geocodificarProspect, nomeProspect } from './prospects-comum.js';
import { ENDERECO_VAZIO, ruaENumero, separarNumero } from '../../lib/endereco.js';

// Cadastro de revenda já preenchido a partir do prospect.
// Exige registro ANP, WhatsApp do dono e a localização (para o raio de atendimento).
export default function ConverterProspect({ sb, prospect, onFechar, onConvertido }) {
  const p = prospect;
  const [nome, setNome] = useState(nomeProspect(p));
  const [endereco, setEndereco] = useState({ ...ENDERECO_VAZIO, ...separarNumero(p.endereco), cep: mascaraCep(p.cep || ''), bairro: p.bairro || '', municipio: p.municipio });
  const [registro, setRegistro] = useState(p.registro_anp || '');
  const [telefone, setTelefone] = useState(eCelular(p.telefone1) ? mascaraTelefone(p.telefone1) : eCelular(p.telefone2) ? mascaraTelefone(p.telefone2) : '');
  const [nomeDono, setNomeDono] = useState('');
  const [raio, setRaio] = useState(20);
  const [lat, setLat] = useState(p.lat ?? '');
  const [lng, setLng] = useState(p.lng ?? '');
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [localizando, setLocalizando] = useState(false);

  const rua = endereco.logradouro.trim() ? ruaENumero(endereco) : null;

  async function localizar() {
    setLocalizando(true); setErro(null);
    try {
      const r = await geocodificarProspect({ ...p, endereco: rua, bairro: endereco.bairro.trim(), cep: endereco.cep });
      if (!r) throw new Error('Endereço não encontrado no mapa. Informe latitude e longitude manualmente.');
      setLat(r.lat.toFixed(6)); setLng(r.lng.toFixed(6));
    } catch (e) { setErro(e.message); } finally { setLocalizando(false); }
  }

  async function salvar(e) {
    e.preventDefault();
    setErro(null);
    const tel = telefoneE164(telefone);
    if (!registro.trim()) { setErro('Informe o registro da ANP.'); return; }
    if (!tel) { setErro('Informe um WhatsApp válido para o dono.'); return; }
    if (lat === '' || lng === '') { setErro('Localize a revenda no mapa antes de cadastrar.'); return; }
    setOcupado(true);
    try {
      const r = await rpc(sb, 'converter_prospect', {
        p_prospect_id: p.id, p_registro_anp: registro.trim(), p_telefone_dono: tel, p_raio_km: Number(raio),
        p_nome: nome.trim(), p_endereco: [rua, endereco.bairro.trim()].filter(Boolean).join(' - '), p_lat: Number(lat), p_lng: Number(lng),
        p_nome_dono: nomeDono.trim() || null,
      });
      onConvertido?.(r);
    } catch (err) { setErro(err); } finally { setOcupado(false); }
  }

  return (
    <Modal aberto onFechar={ocupado ? undefined : onFechar} titulo="Converter em revenda" largo>
      <form noValidate onSubmit={salvar}>
        <p className="suave">CNPJ {cnpjBonito(p.cnpj)} · {p.razao_social}</p>
        <Erro erro={erro} />
        <div className="grade-2">
          <label className="campo"><span>Nome no app</span>
            <input value={nome} onChange={(e) => setNome(e.target.value)} required />
          </label>
          <label className="campo"><span>Registro ANP *</span>
            <input value={registro} onChange={(e) => setRegistro(e.target.value)} placeholder="Nº da autorização" required />
          </label>
        </div>
        <CamposEndereco valor={endereco} onMudar={setEndereco} cidadeFixa={p.municipio} />
        <div className="grade-2">
          <CampoTelefone valor={telefone} onMudar={setTelefone} rotulo="WhatsApp do dono *" ajuda="Este número entra como dono no app." />
          <label className="campo"><span>Nome do dono</span>
            <input value={nomeDono} onChange={(e) => setNomeDono(e.target.value)} />
          </label>
        </div>
        <div className="grade-2">
          <label className="campo"><span>Latitude *</span>
            <input value={lat} onChange={(e) => setLat(e.target.value)} inputMode="decimal" />
          </label>
          <label className="campo"><span>Longitude *</span>
            <input value={lng} onChange={(e) => setLng(e.target.value)} inputMode="decimal" />
          </label>
        </div>
        <div className="linha mb">
          <button type="button" className="btn btn-sec btn-peq" onClick={localizar} disabled={localizando}>
            {localizando ? 'Localizando…' : 'Localizar pelo endereço'}
          </button>
          <label className="linha" style={{ gap: '0.4rem' }}>
            <span>Raio de entrega (km)</span>
            <input type="number" min="1" max="100" step="0.5" value={raio} onChange={(e) => setRaio(e.target.value)} style={{ width: 100 }} />
          </label>
        </div>
        <div className="linha">
          <button className="btn" disabled={ocupado}>{ocupado ? 'Cadastrando…' : 'Cadastrar revenda'}</button>
          <button type="button" className="btn btn-sec" onClick={onFechar} disabled={ocupado}>Cancelar</button>
        </div>
      </form>
    </Modal>
  );
}
