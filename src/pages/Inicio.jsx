import { Link } from 'react-router-dom';
import { ArrowRight, ClipboardList, Clock, Flame, LockKeyhole, MapPin, QrCode, ShieldCheck, Store, Tags } from 'lucide-react';
import Marca from '../components/Marca.jsx';

const PASSOS = [
  { Icone: Flame, titulo: 'Peça pelo site ou pelo ímã', texto: 'Toque em "Pedir gás" aqui ou aponte a câmera para o QR code do ímã da geladeira.' },
  { Icone: MapPin, titulo: 'Busca das mais próximas', texto: 'Primeiro as revendas abertas a até 5 km. Sem resposta, a busca vai para 10, 15 e 20 km.' },
  { Icone: Tags, titulo: 'Receba ofertas', texto: 'As revendas mandam o preço e o tempo de entrega, com a distância de cada uma.' },
  { Icone: Clock, titulo: 'Escolha a melhor', texto: 'Veja a pontualidade real de cada revenda e escolha em poucos toques.' },
  { Icone: ShieldCheck, titulo: 'Entrega com código', texto: 'O entregador confirma com um código de 4 dígitos que só você tem.' },
];

export default function Inicio() {
  return (
    <div className="pagina inicio">
      <header className="cabecalho">
        <Marca />
        <Link to="/admin/login" className="btn btn-texto btn-peq inicio-admin"><LockKeyhole size={16} />Administração</Link>
      </header>

      <section className="inicio-heroi">
        <h1>Ó o gás! Peça agora, da revenda mais perto.</h1>
        <p>Sem app para baixar: diga onde entregar, receba as ofertas das revendas abertas perto de você e escolha a melhor.</p>
        <div className="inicio-acoes">
          <Link to="/pedir" className="btn btn-gigante inicio-pedir"><Flame />Pedir gás agora</Link>
          <Link to="/meus-pedidos" className="btn btn-sec btn-gigante"><ClipboardList />Meus pedidos</Link>
          <span className="inicio-ima"><QrCode size={18} />Tem o ímã Butigás? Aponte a câmera para o QR code.</span>
        </div>
      </section>

      <section className="inicio-passos">
        {PASSOS.map(({ Icone, titulo, texto }) => (
          <div key={titulo} className="cartao inicio-passo">
            <span className="inicio-passo-icone"><Icone size={22} /></span>
            <h3>{titulo}</h3>
            <p className="suave">{texto}</p>
          </div>
        ))}
      </section>

      <section className="cartao inicio-revenda">
        <span className="inicio-passo-icone"><Store size={22} /></span>
        <div>
          <h2>É revenda?</h2>
          <p className="suave">Entre com o número de WhatsApp cadastrado pelo Butigás.</p>
        </div>
        <Link to="/empresa/login" className="btn">Entrar como revenda<ArrowRight /></Link>
      </section>
    </div>
  );
}
