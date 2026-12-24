import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, ChevronDown, ClipboardList, Clock, Flame, KeyRound, LayoutDashboard, MapPin, ShieldCheck, Smartphone, Store, Tags, UserRoundX, Wallet,
} from 'lucide-react';
import Marca from '../components/Marca.jsx';
import Botijao from '../components/Botijao.jsx';
import Assistente from '../components/Assistente.jsx';
import CenaPedido from '../components/CenaPedido.jsx';
import LogoAnimado from '../components/LogoAnimado.jsx';
import RodapeLegal from '../components/RodapeLegal.jsx';
import CompartilharApp from '../components/CompartilharApp.jsx';
import { TIPOS_BOTIJAO, rotuloTipo } from '../lib/botijoes.js';
import './inicio.css';
import { PREFIXO } from '../lib/supabase.js';

// Vídeo no fundo da abertura no lugar da animação. Para voltar à animação, troque para false.
const VIDEO_NO_FUNDO = true;
const VIDEO_FUNDO = `${import.meta.env.BASE_URL}video/video_fundo.mp4`;
const semMovimento = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
// Quanto tempo o vídeo fica como cartão ao lado do texto antes de crescer para o fundo
const ESPERA_FUNDO = 6000;
// Intervalo entre uma volta e outra do vídeo: a logo animada fica na tela por esse tempo
const INTERVALO_LOGO = 10000;

// O vídeo surge num cartão na coluna da direita e, depois de alguns segundos, cresce até cobrir a faixa.
// Cada vez que termina, a logo animada aparece por 10 s e o vídeo recomeça.
// No celular (uma coluna só) e com "reduzir movimento" ele já começa no fundo.
function VideoAbertura() {
  const lugar = useRef(null);
  const video = useRef(null);
  const [fundo, setFundo] = useState(semMovimento);
  const [caixa, setCaixa] = useState(null);
  const [proporcao, setProporcao] = useState(16 / 9);
  const [tocando, setTocando] = useState(false);
  const [logo, setLogo] = useState(0); // 0 = vídeo; >0 = logo na tela (muda a cada intervalo para a animação recomeçar)
  const comecou = useRef(false);

  // O vídeo só começa a tocar depois que o cartão termina de surgir
  const iniciar = () => {
    if (comecou.current || semMovimento()) return;
    comecou.current = true;
    video.current?.play().catch(() => {});
  };
  // Sem cartão (celular): começa direto no fundo
  useEffect(() => { if (fundo) iniciar(); }, [fundo]);

  useEffect(() => {
    if (!logo) return undefined;
    const t = setTimeout(() => {
      setLogo(0);
      const v = video.current;
      if (v) { v.currentTime = 0; v.play().catch(() => {}); }
    }, INTERVALO_LOGO);
    return () => clearTimeout(t);
  }, [logo]);

  useLayoutEffect(() => {
    if (fundo) return undefined;
    const medir = () => {
      const l = lugar.current;
      if (!l || !l.offsetWidth) { setFundo(true); return; } // coluna escondida: celular
      setCaixa({ top: l.offsetTop, left: l.offsetLeft, width: l.offsetWidth, height: l.offsetHeight });
    };
    medir();
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  }, [fundo, proporcao]);

  useEffect(() => {
    if (fundo || !tocando) return undefined;
    const t = setTimeout(() => setFundo(true), ESPERA_FUNDO);
    return () => clearTimeout(t);
  }, [fundo, tocando]);

  const estilo = fundo ? { top: 0, left: 0, width: '100%', height: '100%' }
    : caixa ? { top: caixa.top, left: caixa.left, width: caixa.width, height: caixa.height } : { opacity: 0 };
  return (
    <>
      {/* moldura que se move e cresce; o vídeo fica um pouco maior dentro dela para cortar a faixa clara das bordas do arquivo */}
      <div className={`ini-heroi-video${fundo ? ' no-fundo' : ' cartao'}${logo ? ' oculto' : ''}`} style={estilo} aria-hidden="true"
        onAnimationEnd={(e) => { if (e.animationName === 'ini-video-surge') iniciar(); }}>
        <video
          ref={video} className="ini-heroi-video-el"
          src={VIDEO_FUNDO} muted playsInline preload="auto" tabIndex={-1}
          onLoadedMetadata={(e) => { const v = e.currentTarget; if (v.videoWidth && v.videoHeight) setProporcao(v.videoWidth / v.videoHeight); }}
          onPlaying={() => setTocando(true)}
          onEnded={() => { setFundo(true); setLogo((n) => n + 1); }}
        />
      </div>
      <div className={`ini-heroi-veu${fundo ? ' ligado' : ''}`} aria-hidden="true" />
      <div className={`ini-heroi-logo-fundo${logo ? ' ligado' : ''}`} aria-hidden="true">
        {logo > 0 && <LogoAnimado key={logo} tamanho={180} texto className="ini-heroi-logo" />}
      </div>
      <div ref={lugar} className="ini-heroi-lugar" style={{ aspectRatio: proporcao }} aria-hidden="true" />
    </>
  );
}

const VANTAGENS = [
  { Icone: Smartphone, texto: 'Sem baixar app' },
  { Icone: UserRoundX, texto: 'Sem criar conta' },
  { Icone: Wallet, texto: 'Pagamento na entrega' },
  { Icone: ShieldCheck, texto: 'Entrega com código' },
];

const PASSOS = [
  { Icone: Flame, titulo: 'Escolha o gás ou a água', texto: 'Diga o tipo, a quantidade e onde entregar. Nome e endereço bastam.' },
  { Icone: MapPin, titulo: 'O app busca perto de você', texto: 'Só entram os depósitos abertos que atendem o seu endereço e têm tudo o que você pediu.' },
  { Icone: Tags, titulo: 'Veja 3 opções', texto: 'O mais barato, o mais perto e o mais rápido, com o preço, a distância e o tempo de entrega de cada um.' },
  { Icone: Clock, titulo: 'Escolha e pronto', texto: 'O depósito tem 1 minuto para aceitar. Se não puder, você recebe novas opções na hora.' },
  { Icone: KeyRound, titulo: 'Confirme com o código', texto: 'O entregador só conclui a entrega com os 4 números que aparecem para você.' },
];

const DUVIDAS = [
  { p: 'Como eu pago?', r: 'Direto para o depósito, na hora da entrega. O Butigás não cobra nada de você.' },
  { p: 'Preciso me cadastrar?', r: 'Não. Você informa só o seu nome e o endereço. No próximo pedido, o endereço já vem preenchido neste aparelho.' },
  { p: 'E se eu fechar a página?', r: 'O pedido continua. Abra “Meus pedidos” neste mesmo aparelho para acompanhar e ver o código de entrega.' },
  { p: 'Para que serve o código de 4 números?', r: 'Ele prova que o gás chegou na sua casa. Passe ao entregador só quando estiver com o botijão.' },
];

// Atalho para o painel: só aparece no aparelho onde o admin está logado (a sessão fica guardada nele)
const temAdminNoAparelho = () => { try { return Boolean(localStorage.getItem(`${PREFIXO}admin`)); } catch { return false; } };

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
        <div className="ini-heroi-texto">
          <h1><span>Ó o gás!</span> Peça agora, do depósito mais perto.</h1>
          <p>Diga onde entregar, veja as opções dos depósitos abertos perto de você e escolha a melhor.</p>
          <div className="inicio-acoes">
            <Link to="/pedir" className="btn btn-gigante inicio-pedir"><Flame />Pedir gás agora</Link>
            <Link to="/meus-pedidos" className="btn btn-gigante ini-vidro"><ClipboardList />Meus pedidos</Link>
          </div>
        </div>
        {VIDEO_NO_FUNDO ? <VideoAbertura /> : <CenaPedido />}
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
