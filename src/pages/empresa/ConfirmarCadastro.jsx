import { useEffect, useRef, useState } from 'react';
import { BadgeCheck, LocateFixed, MapPinCheck } from 'lucide-react';
import Marca from '../../components/Marca.jsx';
import CamposEndereco from '../../components/CamposEndereco.jsx';
import { Aviso, Carregando, Erro } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { mascaraCep } from '../../lib/formatar.js';
import { acharNoMapa, pontoDoEndereco, usarMinhaLocalizacao } from '../../lib/geo.js';
import { ENDERECO_VAZIO, ruaENumero, separarNumero, simples, faltaNumero } from '../../lib/endereco.js';

// Primeiro acesso da empresa convidada: entrar com o código já confirma, sem formulário.
// Só aparece tela se o endereço cadastrado não for achado no mapa ou se algo falhar.
export default function ConfirmarCadastro({ sb, convite, onConfirmado, onSair }) {
  const [endereco, setEndereco] = useState({
    ...ENDERECO_VAZIO, ...separarNumero(convite.endereco), cep: mascaraCep(convite.cep || ''), bairro: convite.bairro || '', municipio: convite.municipio,
  });
  const [local, setLocal] = useState(null);
  const [avisoLocal, setAvisoLocal] = useState(null);
  const [tela, setTela] = useState(null); // null: confirmando sozinho | 'local' | 'falha'
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const iniciou = useRef(false);

  async function aceitar(dados) {
    try { await rpc(sb, 'aceitar_convite', dados); }
    catch (e) { if (e.message !== 'convite_inexistente') throw e; } // já confirmada em outra aba
    await onConfirmado();
  }

  async function confirmarSozinho() {
    setErro(null); setTela(null);
    try {
      if (convite.tem_posicao) { await aceitar({}); return; }
      const pos = await acharNoMapa({ rua: convite.endereco, bairro: convite.bairro, municipio: convite.municipio, cep: convite.cep });
      if (pos) await aceitar({ p_lat: pos.lat, p_lng: pos.lng });
      else setTela('local');
    } catch (e) { setErro(e); setTela('falha'); }
  }

  useEffect(() => {
    if (iniciou.current) return;
    iniciou.current = true;
    confirmarSozinho();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A localização acha a rua, e o CEP vem dela; a cidade é a do cadastro
  async function usarLocal() {
    setErro(null); setAvisoLocal(null); setOcupado(true);
    try {
      const { local: ponto, endereco: achado, aviso } = await usarMinhaLocalizacao();
      setLocal(ponto);
      if (achado && simples(achado.municipio) !== simples(convite.municipio)) {
        setLocal(null); setAvisoLocal(`Sua localização é em ${achado.municipio}, e o cadastro é de ${convite.municipio}. Escreva o endereço do depósito.`); return;
      }
      if (achado) {
        setEndereco((x) => ({
          ...x, cep: mascaraCep(achado.cep), logradouro: achado.logradouro, bairro: achado.bairro,
          ...(achado.logradouro.trim().toLowerCase() !== x.logradouro.trim().toLowerCase() && { numero: '' }),
        }));
      }
      setAvisoLocal(aviso);
    } catch (e) { setErro(e.message); } finally { setOcupado(false); }
  }

  async function confirmar(e) {
    e.preventDefault(); setErro(null);
    if (!endereco.logradouro.trim()) { setErro('Informe o CEP ou escreva a rua.'); return; }
    if (faltaNumero(endereco)) { setErro(faltaNumero(endereco)); return; }
    setOcupado(true);
    try {
      const rua = ruaENumero(endereco); const bairro = endereco.bairro.trim();
      const pos = await pontoDoEndereco({ local, logradouro: endereco.logradouro, rua, bairro, municipio: convite.municipio, cep: endereco.cep });
      if (!pos) { setErro('Não achamos esse endereço no mapa. Se você está no depósito, use a sua localização.'); return; }
      await aceitar({ p_lat: pos.lat, p_lng: pos.lng, p_endereco: rua, p_bairro: bairro || null });
    } catch (err) { setErro(err); } finally { setOcupado(false); }
  }

  if (!tela) return <Carregando texto="Confirmando sua empresa…" />;

  return (
    <div className="pagina">
      <header className="cabecalho"><Marca /></header>
      {tela === 'falha' ? (
        <div className="cartao">
          <Erro erro={erro} onTentar={confirmarSozinho} />
          <button type="button" className="btn btn-texto" onClick={onSair}>Sair</button>
        </div>
      ) : (
        <div className="colunas">
          <div className="cartao">
            <h1>Onde fica seu depósito?</h1>
            <p>Só falta isto: não achamos o endereço da <strong>{convite.nome}</strong> no mapa, e é ele que define quais pedidos chegam para você.</p>
            <button type="button" className="btn btn-texto" onClick={onSair} disabled={ocupado}>Não é minha empresa · sair</button>
          </div>
          <form noValidate className="cartao" onSubmit={confirmar}>
            <Erro erro={erro} />
            <CamposEndereco valor={endereco} onMudar={setEndereco} cidadeFixa={convite.municipio} />
            <button type="button" className="btn btn-sec btn-peq mb" disabled={ocupado} onClick={local ? () => setLocal(null) : usarLocal}>
              {local ? <><MapPinCheck size={18} />Usando a localização do aparelho · desfazer</> : <><LocateFixed size={18} />Estou no depósito: usar minha localização</>}
            </button>
            {avisoLocal && <Aviso tipo="alerta">{avisoLocal}</Aviso>}
            <button className="btn btn-bloco btn-gigante" disabled={ocupado}><BadgeCheck />{ocupado ? 'Confirmando…' : 'Confirmar'}</button>
          </form>
        </div>
      )}
    </div>
  );
}
