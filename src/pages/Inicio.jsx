import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, ChevronDown, ClipboardList, Clock, Flame, House, KeyRound, LockKeyhole, MapPin, ShieldCheck, Smartphone, Store, Tags, UserRoundX, Wallet,
} from 'lucide-react';
import Marca from '../components/Marca.jsx';
import Botijao from '../components/Botijao.jsx';
import Assistente from '../components/Assistente.jsx';
import { TIPOS_BOTIJAO } from '../lib/botijoes.js';
import './inicio.css';

const VANTAGENS = [
  { Icone: Smartphone, texto: 'Sem baixar app' },
  { Icone: UserRoundX, texto: 'Sem criar conta' },
  { Icone: Wallet, texto: 'Pagamento na entrega' },
  { Icone: ShieldCheck, texto: 'Entrega com código' },
];

const PASSOS = [
  { Icone: Flame, titulo: 'Escolha o botijão', texto: 'Diga o tipo, a quantidade e onde entregar. Nome e endereço bastam.' },
  { Icone: MapPin, titulo: 'A busca começa perto de você', texto: 'Primeiro as revendas abertas a até 5 km. Sem resposta, ela vai se ampliando.' },
  { Icone: Tags, titulo: 'Receba ofertas', texto: 'Cada revenda manda o preço e o tempo de entrega, e você vê a distância dela.' },
  { Icone: Clock, titulo: 'Fique com a melhor', texto: 'Compare preço, prazo e pontualidade e escolha em poucos toques.' },
  { Icone: KeyRound, titulo: 'Confirme com o código', texto: 'O entregador só conclui a entrega com os 4 números que aparecem para você.' },
];

const DUVIDAS = [
  { p: 'Como eu pago?', r: 'Direto para a revenda, na hora da entrega. O Butigás não cobra nada de você.' },
  { p: 'Preciso me cadastrar?', r: 'Não. Você informa só o seu nome e o endereço. No próximo pedido, o endereço já vem preenchido neste aparelho.' },
  { p: 'E se eu fechar a página?', r: 'O pedido continua. Abra “Meus pedidos” neste mesmo aparelho para acompanhar e ver o código de entrega.' },
  { p: 'Para que serve o código de 4 números?', r: 'Ele prova que o gás chegou na sua casa. Passe ao entregador só quando estiver com o botijão.' },
];

export default function Inicio() {
  return (
    <>
    <div className="pagina inicio">
      <header className="cabecalho">
        <Marca />
        <nav className="ini-topo-links" aria-label="Acessos">
          <Link to="/empresa/login" className="btn btn-texto btn-peq inicio-admin"><Store size={16} />Revendas</Link>
          <Link to="/admin/login" className="btn btn-texto btn-peq inicio-admin" aria-label="Administração"><LockKeyhole size={16} /><span className="ini-topo-texto">Administração</span></Link>
        </nav>
      </header>

      <section className="ini-heroi">
        <div className="ini-heroi-texto">
          <h1><span>Ó o gás!</span> Peça agora, da revenda mais perto.</h1>
          <p>Diga onde entregar, receba as ofertas das revendas abertas perto de você e escolha a melhor.</p>
          <div className="inicio-acoes">
            <Link to="/pedir" className="btn btn-gigante inicio-pedir"><Flame />Pedir gás agora</Link>
            <Link to="/meus-pedidos" className="btn btn-gigante ini-vidro"><ClipboardList />Meus pedidos</Link>
          </div>
        </div>
        <Cena />
      </section>

      <ul className="ini-vantagens">
        {VANTAGENS.map(({ Icone, texto }) => <li key={texto}><Icone size={20} />{texto}</li>)}
      </ul>

      <section className="ini-secao">
        <h2>Qual botijão você precisa?</h2>
        <p className="suave">Toque em um para já começar o pedido.</p>
        <div className="ini-tipos">
          {TIPOS_BOTIJAO.map((t) => (
            <Link key={t.id} to="/pedir" state={{ tipo: t.id }} className="ini-tipo" aria-label={`Pedir botijão ${t.id}, ${t.kg} kg`}>
              {t.comum && <span className="ini-tipo-comum">Mais comum</span>}
              <Botijao tipo={t.id} altura={150} />
              <strong>{t.kg} kg</strong>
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
          <h2>Tem uma revenda?</h2>
          <p>Receba no celular os pedidos de quem está perto e mande o seu preço.</p>
        </div>
        <Link to="/empresa/login" className="btn btn-gigante inicio-pedir">Entrar como revenda<ArrowRight /></Link>
      </section>

      <footer className="ini-rodape">Butigás · Gás de cozinha da revenda mais perto</footer>
    </div>
    <Assistente />
    </>
  );
}

// Ilustração: a casa no centro, a busca se abrindo em volta e as ofertas chegando
function Cena() {
  return (
    <div className="ini-cena" aria-hidden="true">
      <i className="ini-onda" /><i className="ini-onda" /><i className="ini-onda" />
      <span className="ini-ponto a"><Store size={18} /></span>
      <span className="ini-ponto b"><Store size={18} /></span>
      <span className="ini-ponto c"><Store size={18} /></span>
      <div className="ini-disco"><Botijao tipo="P13" altura={270} /></div>
      <div className="ini-flutua um"><House size={20} /><span><b>Sua casa</b>Buscando por perto</span></div>
      <div className="ini-flutua dois"><Tags size={20} /><span><b>Oferta nova</b>Preço e prazo na tela</span></div>
      <div className="ini-flutua tres"><ShieldCheck size={20} /><span><b>Gás entregue</b>Código confirmado</span></div>
    </div>
  );
}

function Duvida({ p, r, id }) {
  const [aberta, setAberta] = useState(false);
  return (
    <div className={`ini-duvida ${aberta ? 'aberta' : ''}`}>
      <h3><button type="button" aria-expanded={aberta} aria-controls={id} onClick={() => setAberta(!aberta)}>{p}<ChevronDown size={20} /></button></h3>
      <div id={id} className="ini-resposta" inert={!aberta}><p>{r}</p></div>
    </div>
  );
}
