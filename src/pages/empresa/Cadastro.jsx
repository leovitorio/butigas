import { useState } from 'react';
import { ArrowLeft, CircleCheck, LocateFixed, LogIn, MapPinCheck, Store } from 'lucide-react';
import { Link } from 'react-router-dom';
import Marca from '../../components/Marca.jsx';
import CamposEndereco from '../../components/CamposEndereco.jsx';
import { Aviso } from '../../components/Estados.jsx';
import { CampoTelefone } from '../../components/Campos.jsx';
import { Concordancia } from '../../components/RodapeLegal.jsx';
import { supabase, rpcProtegido } from '../../lib/supabase.js';
import { mensagemErro } from '../../lib/erros.js';
import { telefoneBonito, telefoneE164, mascaraCep } from '../../lib/formatar.js';
import { acharNoMapa, minhaLocalizacao, enderecoPelaLocalizacao } from '../../lib/geo.js';
import { ENDERECO_VAZIO, acharCidade, ruaENumero, faltaNumero } from '../../lib/endereco.js';
import './empresa.css';

// /empresa/cadastro — o dono cadastra o próprio depósito. Ele nasce aguardando validação
// e é ativado no primeiro acesso com o código que chega por SMS.
export default function Cadastro() {
  const sb = supabase('empresa');
  const [nome, setNome] = useState('');
  const [tel, setTel] = useState('');
  const [endereco, setEndereco] = useState(ENDERECO_VAZIO);
  const [local, setLocal] = useState(null);
  const [avisoLocal, setAvisoLocal] = useState(null);
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [feito, setFeito] = useState(null);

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

  async function enviar(e) {
    e.preventDefault(); setErro(null);
    const e164 = telefoneE164(tel);
    if (nome.trim().length < 2) { setErro('Informe o nome do depósito.'); return; }
    if (!e164) { setErro('Informe o celular do dono com DDD. É nele que chega o código de acesso, por SMS.'); return; }
    if (!endereco.logradouro.trim()) { setErro('Informe o CEP ou escreva a rua do depósito.'); return; }
    if (faltaNumero(endereco)) { setErro(faltaNumero(endereco)); return; }
    if (!endereco.municipio.trim()) { setErro('Informe a cidade.'); return; }
    const cidade = acharCidade(endereco.municipio);
    if (!cidade) { setErro(`Ainda não atendemos ${endereco.municipio.trim()}. Por enquanto, só BH e Itabira.`); return; }
    setOcupado(true);
    try {
      const rua = ruaENumero(endereco); const bairro = endereco.bairro.trim();
      const pos = local || await acharNoMapa({ rua, bairro, municipio: cidade.municipio, cep: endereco.cep });
      if (!pos) { setErro('Não achamos esse endereço no mapa. Se você está no depósito, use a sua localização.'); return; }
      const r = await rpcProtegido(sb, 'cadastrar_deposito', {
        p_nome: nome.trim(), p_telefone: e164, p_endereco: [rua, bairro].filter(Boolean).join(' - '),
        p_municipio: cidade.municipio, p_regiao: cidade.regiao, p_lat: pos.lat, p_lng: pos.lng,
      });
      setFeito({ ja: r.ja_cadastrada, tel: e164 });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) { setErro(mensagemErro(err)); } finally { setOcupado(false); }
  }

  const voltar = <Link to="/empresa/login" className="btn btn-sec btn-peq"><ArrowLeft size={17} />Voltar para a entrada</Link>;

  if (feito) {
    const login = `/empresa/login?tel=${encodeURIComponent(feito.tel)}`;
    return (
      <div className="pagina">
        <header className="cabecalho"><Marca /></header>
        <div className="cartao cadastro-feito">
          <CircleCheck size={44} className="cadastro-feito-ic" />
          {feito.ja ? (
            <>
              <h1>Este número já é de um depósito</h1>
              <p>O celular {telefoneBonito(feito.tel)} já está no Butigás. É só entrar com ele.</p>
            </>
          ) : (
            <>
              <h1>Cadastro recebido!</h1>
              <p>O <strong>código de acesso</strong> chega por SMS no número <strong>{telefoneBonito(feito.tel)}</strong> em instantes.</p>
              <p>Quando ele chegar, entre com o número e o código: <strong>seu depósito é ativado na hora</strong> e já pode receber pedidos.</p>
              <p className="suave">Depois de entrar, ajuste o que você vende (gás e água), os horários e o raio de entrega.</p>
            </>
          )}
          <Link to={login} className="btn btn-bloco btn-gigante"><LogIn />Entrar com o código</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="pagina">
      <header className="cabecalho"><Marca /></header>
      <form noValidate className="cartao cadastro-deposito" onSubmit={enviar}>
        <div className="mb">{voltar}</div>
        <h1><Store className="ic-titulo" />Cadastrar meu depósito</h1>
        <p className="suave">Entrar no Butigás não custa nada: você paga só uma pequena comissão pelo gás que entregar pelo app. Seu celular é confirmado pelo código de acesso, que chega por SMS.</p>
        <label className="campo"><span>Nome do depósito</span>
          <input value={nome} maxLength={120} autoComplete="organization" onChange={(e) => setNome(e.target.value)} />
        </label>
        <CampoTelefone valor={tel} onMudar={setTel} rotulo="Celular do dono" ajuda="O código de acesso chega por SMS neste número." />
        <h2 className="mt">Endereço do depósito</h2>
        <p className="suave">Os pedidos chegam pela distância a partir daqui.</p>
        <CamposEndereco valor={endereco} onMudar={setEndereco} />
        <button type="button" className="btn btn-sec btn-peq mb" disabled={ocupado} onClick={local ? () => setLocal(null) : usarLocal}>
          {local ? <><MapPinCheck size={18} />Usando a localização do aparelho · desfazer</> : <><LocateFixed size={18} />Estou no depósito: usar minha localização</>}
        </button>
        {avisoLocal && <Aviso tipo="alerta">{avisoLocal}</Aviso>}
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <button className="btn btn-bloco btn-gigante" disabled={ocupado}><Store />{ocupado ? 'Enviando…' : 'Cadastrar depósito'}</button>
        <Concordancia acao="cadastrar o depósito" revenda />
      </form>
    </div>
  );
}
