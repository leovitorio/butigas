import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, ChevronDown, ClipboardList, Clock, Flame, KeyRound, LayoutDashboard, MapPin, ShieldCheck, Smartphone, Store, Tags, UserRoundX, Wallet,
} from 'lucide-react';
import Marca from '../components/Marca.jsx';
import Botijao from '../components/Botijao.jsx';
import Assistente from '../components/Assistente.jsx';
import CenaPedido from '../components/CenaPedido.jsx';
import RodapeLegal from '../components/RodapeLegal.jsx';
import CompartilharApp from '../components/CompartilharApp.jsx';
import { TIPOS_BOTIJAO, rotuloTipo } from '../lib/botijoes.js';
import './inicio.css';

// Vídeo no fundo da abertura no lugar da animação. Para voltar à animação, troque para false.
const VIDEO_NO_FUNDO = true;
const VIDEO_FUNDO = `${import.meta.env.BASE_URL}video/video_fundo.mp4`;
const semMovimento = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const VANTAGENS = [
  { Icone: Smartphone, texto: 'Sem baixar app' },
  { Icone: UserRoundX, texto: 'Sem criar conta' },
  { Icone: Wallet, texto: 'Pagamento na entrega' },
  { Icone: ShieldCheck, texto: 'Entrega com código' },
];

const PASSOS = [
  { Icone: Flame, titulo: 'Escolha o gás ou a água', texto: 'Diga o tipo, a quantidade e onde entregar. Nome e endereço bastam.' },
  { Icone: MapPin, titulo: 'A busca começa perto de você', texto: 'Começa pelos depósitos abertos mais próximos que têm o que você pediu. Sem resposta, ela vai se ampliando de 5 em 5 km.' },
  { Icone: Tags, titulo: 'Receba ofertas', texto: 'Cada depósito manda o preço e o tempo de entrega, e você vê a distância de cada um.' },
  { Icone: Clock, titulo: 'Fique com a melhor', texto: 'Compare preço, prazo e pontualidade e escolha em poucos toques.' },
  { Icone: KeyRound, titulo: 'Confirme com o código', texto: 'O entregador só conclui a entrega com os 4 números que aparecem para você.' },
];

const DUVIDAS = [
  { p: 'Como eu pago?', r: 'Direto para o depósito, na hora da entrega. O Butigás não cobra nada de você.' },
  { p: 'Preciso me cadastrar?', r: 'Não. Você informa só o seu nome e o endereço. No próximo pedido, o endereço já vem preenchido neste aparelho.' },
  { p: 'E se eu fechar a página?', r: 'O pedido continua. Abra “Meus pedidos” neste mesmo aparelho para acompanhar e ver o código de entrega.' },
  { p: 'Para que serve o código de 4 números?', r: 'Ele prova que o gás chegou na sua casa. Passe ao entregador só quando estiver com o botijão.' },
];

// Atalho para o painel: só aparece no aparelho onde o admin está logado (a sessão fica guardada nele)
const temAdminNoAparelho = () => { try { return Boolean(localStorage.getItem('butigas-admin')); } catch { return false; } };

export default function Inicio() {
  const [admin] = useState(temAdminNoAparelho);
  return (
    <>
    <div className="pagina inicio">
      <header className="cabecalho">
        <Marca />
        <nav className="ini-topo-links" aria-label="Acessos">
          <CompartilharApp />
          {admin && <Link to="/admin" className="btn btn-texto btn-peq inicio-admin" aria-label="Painel do admin"><LayoutDashboard size={16} /><span className="rotulo-largo">Painel do admin</span><span className="rotulo-curto">Admin</span></Link>}
          <Link to="/empresa/login" className="btn btn-texto btn-peq inicio-admin"><Store size={16} />Depósitos</Link>
        </nav>
      </header>

      <section className={`ini-heroi${VIDEO_NO_FUNDO ? ' com-video' : ''}`}>
        {VIDEO_NO_FUNDO && (
          <video className="ini-heroi-video" src={VIDEO_FUNDO} autoPlay={!semMovimento()} muted loop playsInline preload="auto" aria-hidden="true" tabIndex={-1} />
        )}
        <div className="ini-heroi-texto">
          <h1><span>Ó o gás!</span> Peça agora, do depósito mais perto.</h1>
          <p>Diga onde entregar, receba as ofertas dos depósitos abertos perto de você e escolha a melhor.</p>
          <div className="inicio-acoes">
            <Link to="/pedir" className="btn btn-gigante inicio-pedir"><Flame />Pedir gás agora</Link>
            <Link to="/meus-pedidos" className="btn btn-gigante ini-vidro"><ClipboardList />Meus pedidos</Link>
          </div>
        </div>
        {!VIDEO_NO_FUNDO && <CenaPedido />}
      </section>

      <ul className="ini-vantagens">
        {VANTAGENS.map(({ Icone, texto }) => <li key={texto}><Icone size={20} />{texto}</li>)}
      </ul>

      <section className="ini-secao">
        <h2>Gás ou água: do que você precisa?</h2>
        <p className="suave">Toque em um para já começar o pedido.</p>
        <div className="ini-tipos">
          {TIPOS_BOTIJAO.map((t) => (
            <Link key={t.id} to="/pedir" state={{ tipo: t.id }} className="ini-tipo" aria-label={`Pedir ${rotuloTipo(t)}`}>
              {t.comum && <span className="ini-tipo-comum">Mais comum</span>}
              <Botijao tipo={t.id} altura={150} />
              <strong>{t.agua ? 'Água 20 L' : t.medida}</strong>
              <small>{t.uso}</small>
              <span className="ini-tipo-ir">Pedir<ArrowRight size={16} /></span>
            </Link>
          ))}
        </div>
      </section>

      <section className="ini-secao">
        <h2>Do pedido ao fogão aceso</h2>
        <ol className="ini-passos">
          {PASSOS.map(({ Icone, titulo, texto }) => (
            <li key={titulo}>
              <span className="ini-passo-icone"><Icone size={24} /></span>
              <div><h3>{titulo}</h3><p>{texto}</p></div>
            </li>
          ))}
        </ol>
      </section>

      <section className="ini-secao">
        <h2>Dúvidas rápidas</h2>
        <div className="ini-duvidas">{DUVIDAS.map((d, i) => <Duvida key={d.p} id={`duvida-${i}`} {...d} />)}</div>
      </section>

      <section className="ini-revenda">
        <span className="ini-revenda-icone"><Store size={28} /></span>
        <div>
          <h2>Tem um depósito de gás?</h2>
          <p>Receba no celular os pedidos de quem está perto e mande o seu preço.</p>
        </div>
        <Link to="/empresa/login" className="btn btn-gigante inicio-pedir">Entrar como depósito<ArrowRight /></Link>
      </section>

      <RodapeLegal className="ini-rodape" />
    </div>
    <Assistente />
    </>
  );
}

function Duvida({ p, r, id }) {
  const [aberta, setAberta] = useState(true); // já abertas: a resposta aparece sem precisar tocar
  return (
    <div className={`ini-duvida ${aberta ? 'aberta' : ''}`}>
      <h3><button type="button" aria-expanded={aberta} aria-controls={id} onClick={() => setAberta(!aberta)}>{p}<ChevronDown size={20} /></button></h3>
      <div id={id} className="ini-resposta" inert={!aberta}><p>{r}</p></div>
    </div>
  );
}
