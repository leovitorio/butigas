import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Flame, LocateFixed, MessageSquare, Minus, Pencil, Plus, Smartphone } from 'lucide-react';
import { Aviso, Erro } from '../../components/Estados.jsx';
import Botijao from '../../components/Botijao.jsx';
import TiposBotijao from '../../components/TiposBotijao.jsx';
import CamposEndereco from '../../components/CamposEndereco.jsx';
import { CampoCodigo, CampoTelefone } from '../../components/Campos.jsx';
import { rpc } from '../../lib/supabase.js';
import { useCarregandoNoAssistente } from '../../lib/carregando.js';
import { MAX_BOTIJOES, TIPOS_BOTIJAO, contar, contarTotal, rotuloTipo, unidade } from '../../lib/botijoes.js';
import { mascaraCep, soDigitos, telefoneBonito, telefoneE164 } from '../../lib/formatar.js';
import { acharNoMapa, buscarCep, enderecoDaPosicao, minhaLocalizacao } from '../../lib/geo.js';
import { ENDERECO_VAZIO, faltaNumero, ruaENumero, simples } from '../../lib/endereco.js';
import { Concordancia } from '../../components/RodapeLegal.jsx';
import FormaPagamento from '../../components/FormaPagamento.jsx';

const PRECISAO_MAXIMA_M = 300; // acima disso (computador, Wi-Fi) a posição serve para sugerir a rua, não para a entrega
// A quantidade fica dentro do cartão de cada produto: itens, nome, endereço e resumo
const ETAPAS = ['Itens', 'Nome', 'Endereço', 'Resumo'];
const RESUMO = 3;

// Botijões já escolhidos fora daqui: { tipo } pela apresentação ou { itens: { P13: 2 } } pelo assistente
function itensIniciais(e) {
  const validos = Object.entries(e?.itens || {})
    .filter(([id, n]) => TIPOS_BOTIJAO.some((t) => t.id === id) && Number.isInteger(n) && n > 0 && n <= MAX_BOTIJOES);
  if (validos.length) return Object.fromEntries(validos);
  return { [TIPOS_BOTIJAO.some((t) => t.id === e?.tipo) ? e.tipo : 'P13']: 1 };
}

const enderecoDe = (s) => (s?.logradouro ? {
  cep: mascaraCep(s.cep || ''), logradouro: s.logradouro, numero: s.numero || '', complemento: s.complemento || '',
  bairro: s.bairro || '', municipio: s.municipio || '',
} : ENDERECO_VAZIO);
// O complemento não muda o lugar no mapa
const lugar = (e) => [e.cep, e.logradouro, e.numero, e.bairro, e.municipio].map((x) => x.trim()).join('|');

/**
 * Pedido em etapas: itens (gás e água), quantidade, nome, endereço e resumo. Nada é enviado antes do
 * "Confirmar pedido". sugestao: nome e endereço do último pedido deste aparelho.
 */
export default function FazerPedido({ sb, codigo, sugestao, onCriado, aoMudarEtapa }) {
  const navegar = useNavigate();
  const loc = useLocation();
  const [qtds, setQtds] = useState(() => itensIniciais(loc.state)); // quantidade por tipo; só os tipos escolhidos
  const [nome, setNome] = useState(sugestao?.nome || '');
  const [end, setEnd] = useState(() => enderecoDe(sugestao));
  const [local, setLocal] = useState(null);
  const [erro, setErro] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [localizando, setLocalizando] = useState(false); // false | 'local' (achando o CEP) | 'cep' (achando o endereço pelo CEP)
  const [avisoLocal, setAvisoLocal] = useState(null);
  // Celular: sugerido (opcional) para o entregador ter mais um contato. Código por SMS só se essa trava estiver ligada.
  const [precisaCelular, setPrecisaCelular] = useState(false);
  const [comCodigo, setComCodigo] = useState(false);
  const [sugerirCelular, setSugerirCelular] = useState(false);
  // Como vai pagar na entrega (a última escolha já vem marcada)
  const [pagamento, setPagamento] = useState(null);
  const [troco, setTroco] = useState('');
  const [celular, setCelular] = useState('');
  const [enviadoPara, setEnviadoPara] = useState(null);
  const [codigoSms, setCodigoSms] = useState('');
  const [espera, setEspera] = useState(0);
  useEffect(() => {
    rpc(sb, 'meu_celular').then((r) => { setPrecisaCelular(Boolean(r?.precisa)); setComCodigo(r?.codigo === true); setSugerirCelular(Boolean(r?.sugerir)); }).catch(() => {});
    rpc(sb, 'meu_pagamento').then((r) => {
      if (!r?.pagamento) return;
      setPagamento((x) => x || r.pagamento);
      if (r.troco_para) setTroco((x) => x || String(r.troco_para).replace('.', ','));
    }).catch(() => {});
  }, [sb]);
  useEffect(() => {
    if (espera <= 0) return undefined;
    const id = setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [espera]);
  useCarregandoNoAssistente(ocupado || localizando, localizando === 'cep' ? 'Buscando o endereço pelo CEP…' : localizando ? 'Buscando sua localização…' : (loc.state?.etapa || 0) >= RESUMO ? 'Enviando seu pedido…' : 'Conferindo o endereço…');
  // Etapa mais adiantada já liberada. "Pedir de novo" com endereço e nome guardados abre no resumo.
  const [alcancada, setAlcancada] = useState(() => (loc.state?.repetir && sugestao?.logradouro && sugestao?.nome ? RESUMO : loc.state?.itens ? 1 : 0));
  const titulo = useRef(null);
  // Última posição achada, com o endereço a que ela pertence
  const posicao = useRef(sugestao?.lat != null ? { lugar: lugar(enderecoDe(sugestao)), lat: sugestao.lat, lng: sugestao.lng } : null);

  // A etapa fica no histórico: o "voltar" do celular volta uma etapa, sem perder o preenchido
  const etapa = Math.min(loc.state?.etapa || 0, alcancada);
  const revisando = alcancada === RESUMO && etapa < RESUMO;
  const sugerido = sugestao?.logradouro && lugar(end) === lugar(enderecoDe(sugestao));

  const escolhidos = TIPOS_BOTIJAO.filter((t) => qtds[t.id]);
  const total = escolhidos.reduce((soma, t) => soma + qtds[t.id], 0);
  const alternar = (id) => { setErro(null); setQtds(({ [id]: tinha, ...resto }) => (tinha ? resto : { ...resto, [id]: 1 })); };

  function ir(n) {
    setErro(null);
    setAlcancada((x) => Math.max(x, n));
    navegar(loc.pathname, { state: { etapa: n } });
  }

  const primeira = useRef(true);
  useEffect(() => {
    if (primeira.current) { primeira.current = false; return; }
    setErro(null);
    if (aoMudarEtapa) aoMudarEtapa(); else window.scrollTo({ top: 0 }); // dentro do assistente, rola só a conversa
    titulo.current?.focus({ preventScroll: true });
  }, [etapa]);

  // Se depois a pessoa troca o CEP ou a cidade, a entrega é em outro lugar: vale o endereço, não o aparelho
  const localVale = local && local.precisao <= PRECISAO_MAXIMA_M
    && (!local.municipio || simples(local.municipio) === simples(end.municipio.trim()))
    && (!local.cep || soDigitos(local.cep) === soDigitos(end.cep));

  // Duas etapas: a localização acha só o CEP; o endereço (rua, bairro, cidade) vem da busca pelo CEP,
  // igual a quando a pessoa digita o CEP. Assim não fica o bairro errado que o mapa às vezes sugere.
  async function usarLocalizacao() {
    setErro(null); setAvisoLocal(null); setLocalizando('local');
    try {
      const pos = await minhaLocalizacao();
      const mapa = await enderecoDaPosicao(pos).catch(() => null);
      let novo = null;
      if (mapa?.cep) {
        setLocalizando('cep');
        setEnd((x) => ({ ...x, cep: mascaraCep(mapa.cep) }));
        const doCep = await buscarCep(mapa.cep).catch(() => null);
        if (doCep?.logradouro) novo = { cep: mapa.cep, logradouro: doCep.logradouro, bairro: doCep.bairro || '', municipio: doCep.municipio };
        else if (doCep) {
          novo = { cep: mapa.cep, logradouro: mapa.logradouro, bairro: '', municipio: doCep.municipio || mapa.municipio };
          setAvisoLocal('Esse CEP vale para a cidade toda: confira a rua e escreva o bairro.');
        }
      }
      if (!novo && mapa) {
        novo = { cep: '', logradouro: mapa.logradouro, bairro: '', municipio: mapa.municipio };
        setAvisoLocal('Não achamos o CEP deste lugar: confira a rua e escreva o bairro, ou digite o CEP.');
      }
      if (novo) {
        // O número vem da pessoa: o do endereço anterior não vale na rua nova
        setEnd((x) => ({
          ...x, cep: mascaraCep(novo.cep), logradouro: novo.logradouro, bairro: novo.bairro, municipio: novo.municipio,
          ...(simples(novo.logradouro) !== simples(x.logradouro) && { numero: '', complemento: '' }),
        }));
      }
      setLocal({ ...pos, cep: novo?.cep || '', municipio: novo?.municipio || '', achou: Boolean(novo?.logradouro) });
    } catch (e) { setErro(e.message); } finally { setLocalizando(false); }
  }

  function outroEndereco() { setEnd(ENDERECO_VAZIO); setLocal(null); setErro(null); setAvisoLocal(null); }

  function erroDoEndereco() {
    const cep = soDigitos(end.cep);
    if (cep && cep.length !== 8) return 'Confira o CEP: são 8 números.';
    if (!end.logradouro.trim() || !end.bairro.trim() || !end.municipio.trim()) return 'Preencha rua, bairro e cidade.';
    if (faltaNumero(end)) return faltaNumero(end);
    return null;
  }

  // Confere a etapa do endereço e acha a casa no mapa já aqui, onde ainda dá para corrigir
  async function conferirEndereco() {
    const falta = erroDoEndereco();
    if (falta) { setErro(falta); return false; }
    if (localVale) { posicao.current = { lugar: lugar(end), lat: local.lat, lng: local.lng }; return true; }
    if (posicao.current?.lugar === lugar(end)) return true;
    setOcupado(true);
    try {
      const pos = await acharNoMapa({ rua: ruaENumero(end), bairro: end.bairro.trim(), municipio: end.municipio.trim(), cep: end.cep });
      if (!pos) { setErro({ codigo: 'localizacao_invalida' }); return false; }
      posicao.current = { lugar: lugar(end), ...pos };
      return true;
    } finally { setOcupado(false); }
  }

  async function confirmar() {
    setOcupado(true);
    try {
      const r = await rpc(sb, 'fazer_pedido', {
        p_codigo: codigo, p_itens: escolhidos.map((t) => ({ tipo: t.id, quantidade: qtds[t.id] })), p_nome: nome, p_cep: soDigitos(end.cep),
        p_logradouro: end.logradouro, p_numero: end.numero, p_complemento: end.complemento,
        p_bairro: end.bairro, p_municipio: end.municipio, p_lat: posicao.current.lat, p_lng: posicao.current.lng,
      });
      // A forma de pagamento vai para o pedido que acabou de sair e fica para os próximos
      await rpc(sb, 'definir_pagamento', { p_codigo: codigo, p_pagamento: pagamento, p_troco: valorTroco() }).catch(() => {});
      await onCriado(r.pedido_id);
    } catch (e) {
      if (e.message === 'celular_nao_verificado') setPrecisaCelular(true);
      setErro(e);
    } finally { setOcupado(false); }
  }

  const valorTroco = () => (pagamento === 'dinheiro' && troco.trim() ? Number(troco.replace(/\./g, '').replace(',', '.')) : null);

  // Celular opcional, sem código: se a pessoa digitou, guarda e já envia o pedido
  async function informarCelularEPedir() {
    if (!soDigitos(celular)) { await confirmar(); return; }
    const e164 = telefoneE164(celular);
    if (!e164 || soDigitos(celular).length !== 11) { setErro({ codigo: 'celular_invalido' }); return; }
    setOcupado(true);
    try {
      await rpc(sb, 'informar_celular_cliente', { p_telefone: e164 });
      setSugerirCelular(false);
    } catch (e) { setErro(e); return; } finally { setOcupado(false); }
    await confirmar();
  }

  async function pedirCodigoSms() {
    const e164 = telefoneE164(celular);
    if (!e164 || soDigitos(celular).length !== 11) { setErro({ codigo: 'celular_invalido' }); return; }
    setOcupado(true);
    try {
      await rpc(sb, 'pedir_codigo_cliente', { p_telefone: e164 });
      setEnviadoPara(e164); setCodigoSms(''); setEspera(30);
    } catch (e) { setErro(e); } finally { setOcupado(false); }
  }

  // Confere o código e já envia o pedido
  async function confirmarCelularEPedir() {
    if (codigoSms.length !== 4) { setErro('Digite os 4 números do código que chegou por SMS.'); return; }
    setOcupado(true);
    try {
      const r = await rpc(sb, 'confirmar_codigo_cliente', { p_codigo: codigoSms });
      if (!r?.ok) { setErro({ codigo: r?.erro || 'codigo_invalido' }); setCodigoSms(''); return; }
      setPrecisaCelular(false);
    } catch (e) { setErro(e); return; } finally { setOcupado(false); }
    await confirmar();
  }

  async function avancar(e) {
    e.preventDefault();
    if (ocupado || localizando) return;
    setErro(null);
    if (etapa === 0 && !escolhidos.length) { setErro('Escolha pelo menos um item.'); return; }
    if (etapa === 0 && total > MAX_BOTIJOES) { setErro(`O máximo por pedido é ${MAX_BOTIJOES} itens no total. Você escolheu ${total}.`); return; }
    if (etapa === 1 && nome.trim().length < 2) { setErro('Informe seu nome.'); return; }
    if (etapa === 2 && !(await conferirEndereco())) return;
    if (etapa === RESUMO) {
      // Alterou algo e pulou direto para o resumo pelo histórico: confere antes de enviar
      if (!escolhidos.length) { ir(0); return; }
      if (total > MAX_BOTIJOES) { ir(0); return; }
      if (nome.trim().length < 2) { ir(1); return; }
      if (posicao.current?.lugar !== lugar(end) || erroDoEndereco()) { ir(2); return; }
      if (!pagamento) { setErro('Escolha como vai pagar na entrega.'); return; }
      const t = valorTroco();
      if (t !== null && !(t > 0 && t <= 10000)) { setErro('Confira o valor do troco.'); return; }
      if (sugerirCelular && !precisaCelular) { await informarCelularEPedir(); return; }
      if (precisaCelular) { await (enviadoPara ? confirmarCelularEPedir() : pedirCodigoSms()); return; }
      await confirmar();
      return;
    }
    // Revisando (já tem nome e endereço): qualquer etapa volta direto ao resumo
    ir(revisando ? RESUMO : etapa + 1);
  }

  // Abaixo de 1, o produto sai do pedido (o mesmo que desmarcar o card)
  const mudarQtd = (id, n) => { if (n < 1) { alternar(id); return; } setErro(null); setQtds((x) => ({ ...x, [id]: n })); };
  let conteudo;
  if (etapa === 0) conteudo = (
    <>
      <p className="suave">{revisando ? 'Adicione ou tire itens e ajuste as quantidades.' : 'Escolha um ou mais (gás, água ou os dois) e a quantidade de cada.'}</p>
      <TiposBotijao marcados={escolhidos.map((t) => t.id)} onAlternar={alternar} destacarComum reservarRodape
        rodape={(t) => <Contador tipo={t.id} valor={qtds[t.id] || 1} cheio={total >= MAX_BOTIJOES} onMudar={(n) => mudarQtd(t.id, n)} />} />
      {escolhidos.length > 1 && <p className="centro" style={{ margin: '0.6rem 0 0' }}>Total: <strong>{contarTotal(escolhidos.map((t) => t.id), total)}</strong></p>}
      {total >= MAX_BOTIJOES && <p className="suave centro" style={{ margin: 0 }}>O máximo por pedido é {MAX_BOTIJOES} itens no total.</p>}
    </>
  );
  else if (etapa === 1) conteudo = (
    <label className="campo"><span>Seu nome</span>
      <input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" maxLength={80} />
      <small className="suave">Só o depósito que você escolher vê o seu nome.</small>
    </label>
  );
  else if (etapa === 2) conteudo = (
    <>
      {sugerido && (
        <Aviso tipo="ok">Este é o endereço do seu último pedido. Confira ou altere.{' '}
          <button type="button" className="btn btn-sec btn-peq mt" onClick={outroEndereco}>Usar outro endereço</button>
        </Aviso>
      )}
      <button type="button" className="btn btn-sec btn-bloco" onClick={usarLocalizacao} disabled={localizando || ocupado}>
        {localizando === 'cep' ? 'Buscando o endereço pelo CEP…' : localizando ? 'Localizando…' : <><LocateFixed />Usar minha localização</>}
      </button>
      <p className="suave centro">Opcional, se você estiver no local da entrega. Ou comece pelo CEP:</p>
      <CamposEndereco valor={end} onMudar={(f) => { setErro(null); setEnd(f); }} comComplemento />
      {avisoLocal && <Aviso tipo="alerta">{avisoLocal}</Aviso>}
      {localVale && !avisoLocal && <Aviso tipo="ok">Localização recebida. {local.achou ? 'Confira a rua e o número da casa.' : 'Agora preencha o endereço.'}</Aviso>}
      {local && !localVale && <Aviso tipo="info">Vamos usar o endereço escrito para achar sua casa. Confira a rua e o bairro.</Aviso>}
    </>
  );
  else conteudo = (
    <dl className="resumo">
      {escolhidos.map((t) => (
        <Linha key={t.id} rotulo={rotuloTipo(t)} imagem={<Botijao tipo={t.id} altura={72} />}>
          <strong>{contar(qtds[t.id], t.id)}</strong>
        </Linha>
      ))}
      <div className="resumo-linha">
        <div className="resumo-dado"><dt>Total</dt><dd><strong>{contarTotal(escolhidos.map((t) => t.id), total)}</strong></dd></div>
        <button type="button" className="btn btn-texto btn-peq" onClick={() => ir(0)}><Pencil />Mudar itens</button>
      </div>
      <Linha rotulo="Nome" onAlterar={() => ir(1)}><strong>{nome.trim()}</strong></Linha>
      <Linha rotulo="Endereço" onAlterar={() => ir(2)}>
        <strong>{ruaENumero(end)}{end.complemento.trim() && ` - ${end.complemento.trim()}`}</strong><br />
        <span className="suave">{end.bairro.trim()}, {end.municipio.trim()}{end.cep && ` · CEP ${end.cep}`}</span>
      </Linha>
    </dl>
  );
  const blocoPagamento = etapa === RESUMO && (
    <FormaPagamento valor={pagamento} troco={troco} onMudar={(v) => { setErro(null); setPagamento(v); }} onTroco={(v) => { setErro(null); setTroco(v); }} />
  );
  const blocoCelular = etapa === RESUMO && sugerirCelular && !precisaCelular ? (
    <div className="confirmar-celular">
      <h2><Smartphone size={20} />Seu celular <small className="suave">(opcional)</small></h2>
      <p className="suave">Ajuda o entregador a falar com você se precisar. Não enviamos código.</p>
      <CampoTelefone valor={celular} onMudar={(v) => { setErro(null); setCelular(v); }} rotulo="Seu celular" />
    </div>
  ) : etapa === RESUMO && precisaCelular && (
    <div className="confirmar-celular">
      <h2><Smartphone size={20} />Confirme seu celular</h2>
      <p className="suave">Só no primeiro pedido. O depósito que você escolher usa este número se precisar falar com você na entrega.</p>
      {!enviadoPara ? (
        <CampoTelefone valor={celular} onMudar={(v) => { setErro(null); setCelular(v); }} rotulo="Seu celular" ajuda="Enviamos um código de 4 números por SMS." />
      ) : (
        <>
          <p>Enviamos um código por SMS para <strong>{telefoneBonito(enviadoPara)}</strong>.{' '}
            <button type="button" className="btn btn-texto btn-peq" disabled={ocupado} onClick={() => { setEnviadoPara(null); setCodigoSms(''); setErro(null); }}>Trocar número</button>
          </p>
          <CampoCodigo valor={codigoSms} onMudar={(v) => { setErro(null); setCodigoSms(v); }} digitos={4} rotulo="Código do SMS" />
          <button type="button" className="btn btn-texto btn-peq" disabled={ocupado || espera > 0} onClick={pedirCodigoSms}>
            {espera > 0 ? `Não chegou? Reenviar em ${espera}s` : 'Não chegou? Reenviar código'}
          </button>
        </>
      )}
    </div>
  );

  const TITULOS = [revisando ? 'Mudar itens' : 'O que você precisa?', 'Quem recebe?', 'Onde entregar?', 'Confira seu pedido'];
  const rotuloAvancar = etapa === RESUMO && precisaCelular && comCodigo && !enviadoPara ? (ocupado ? 'Enviando código…' : <><MessageSquare />Receber código por SMS</>)
    : etapa === RESUMO && precisaCelular && comCodigo ? (ocupado ? 'Confirmando…' : <><Flame />Confirmar e enviar pedido</>)
    : etapa === RESUMO ? (ocupado ? 'Enviando pedido…' : <><Flame />Confirmar pedido</>)
    : ocupado ? 'Conferindo endereço…' : revisando ? <><Check />Voltar ao resumo</> : <>Continuar<ArrowRight /></>;

  return (
    <form noValidate onSubmit={avancar}>
      <ol className="etapas" aria-label="Etapas do pedido">
        {ETAPAS.map((nomeEtapa, i) => (
          <li key={nomeEtapa} className={i === etapa ? 'atual' : i < etapa ? 'feita' : ''} aria-current={i === etapa ? 'step' : undefined}>
            <button type="button" onClick={() => ir(i)} disabled={i >= etapa || ocupado} aria-label={`${nomeEtapa}, etapa ${i + 1} de ${ETAPAS.length}`}>
              <i>{i < etapa ? <Check size={15} strokeWidth={3} /> : i + 1}</i><span>{nomeEtapa}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="cartao">
        <h1 ref={titulo} tabIndex={-1} className="etapa-titulo">{TITULOS[etapa]}</h1>
        {conteudo}
        {blocoPagamento}
        {blocoCelular}
        {etapa === RESUMO && <p className="suave">Os depósitos abertos perto de você enviam o preço e o prazo, e você escolhe. O pagamento é na entrega, direto ao entregador.</p>}
        {etapa === RESUMO && <Concordancia acao="confirmar o pedido" />}
        {erro && <div className="mt"><Erro erro={erro} /></div>}
        <div className="etapa-acoes">
          {etapa > 0 && !revisando && (
            <button type="button" className="btn btn-sec" onClick={() => ir(etapa - 1)} disabled={ocupado}><ArrowLeft />Voltar</button>
          )}
          <button className="btn btn-gigante" disabled={ocupado || localizando}>{rotuloAvancar}</button>
        </div>
      </div>
    </form>
  );
}

// Quantidade dentro do cartão do produto: − 2 botijões +. cheio: o pedido já está no limite.
// Com 1 unidade, o − tira o produto do pedido.
function Contador({ tipo, valor, cheio, onMudar }) {
  return (
    <div className="tipo-qtd" role="group" aria-label={`Quantidade de ${unidade(2, tipo)} ${tipo}`}>
      <button type="button" onClick={() => onMudar(valor - 1)} aria-label={valor <= 1 ? `Tirar ${tipo} do pedido` : `Tirar um ${tipo}`}><Minus size={18} /></button>
      <span aria-live="polite"><strong>{valor}</strong><small>{unidade(valor, tipo)}</small></span>
      <button type="button" onClick={() => onMudar(valor + 1)} disabled={cheio} aria-label={`Adicionar um ${tipo}`}><Plus size={18} /></button>
    </div>
  );
}

function Linha({ rotulo, imagem, onAlterar, children }) {
  return (
    <div className="resumo-linha">
      {imagem}
      <div className="resumo-dado"><dt>{rotulo}</dt><dd>{children}</dd></div>
      {onAlterar && <button type="button" className="btn btn-texto btn-peq" onClick={onAlterar} aria-label={`Alterar ${rotulo.toLowerCase()}`}><Pencil />Alterar</button>}
    </div>
  );
}
