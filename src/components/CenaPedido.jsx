import { useEffect, useState } from 'react';
import { Check, Home, MapPin, Smartphone, Truck } from 'lucide-react';
import AvatarButi from './AvatarButi.jsx';
import './cena-pedido.css';

// A história do pedido em 4 atos, repetida: pedir, o Jãozin achar a revenda, o motoboy sair e o gás chegar
const ATOS = [
  { Icone: Smartphone, titulo: 'Você pede pelo celular' },
  { Icone: MapPin, titulo: 'O Jãozin acha a revenda mais perto' },
  { Icone: Truck, titulo: 'A revenda manda o motoboy' },
  { Icone: Home, titulo: 'O gás chega na sua casa' },
];
const DURACAO = 3600;
const reduzir = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export default function CenaPedido() {
  const [ato, setAto] = useState(0);
  const [pausa, setPausa] = useState(0); // depois de um toque nos passos, espera um pouco antes de seguir

  useEffect(() => {
    if (reduzir()) return undefined;
    const t = setTimeout(() => { setPausa(0); setAto((a) => (a + 1) % ATOS.length); }, DURACAO + pausa);
    return () => clearTimeout(t);
  }, [ato, pausa]);

  return (
    <figure className={`cena-pedido ato-${ato + 1}`}>
      <svg viewBox="0 0 640 470" role="img" aria-label="Animação: a pessoa pede gás pelo celular, o Jãozin encontra a revenda mais perto, a revenda envia o motoboy e o gás chega na casa dela.">
        <defs>
          <linearGradient id="cp-pele" x1="0" x2="1"><stop offset="0" stopColor="#d9a07a" /><stop offset="1" stopColor="#b97a54" /></linearGradient>
          <linearGradient id="cp-blusa" x1="0" x2="1"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#d9e1ec" /></linearGradient>
          <linearGradient id="cp-jeans" x1="0" x2="1"><stop offset="0" stopColor="#30507f" /><stop offset="1" stopColor="#1d3557" /></linearGradient>
          <linearGradient id="cp-botijao" x1="0" x2="1"><stop offset="0" stopColor="#0b3a78" /><stop offset=".35" stopColor="#2f7be0" /><stop offset="1" stopColor="#0a3269" /></linearGradient>
          <linearGradient id="cp-tela" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#eaf1fb" /></linearGradient>
          <radialGradient id="cp-brilho"><stop offset="0" stopColor="#bfe0ff" stopOpacity=".9" /><stop offset="1" stopColor="#bfe0ff" stopOpacity="0" /></radialGradient>
          <symbol id="cp-gas" viewBox="0 0 40 48">
            <path d="M12 6h16v6H12z" fill="#9aa6b5" /><rect x="10" y="2" width="20" height="6" rx="2" fill="url(#cp-botijao)" />
            <rect x="3" y="10" width="34" height="32" rx="13" fill="url(#cp-botijao)" />
            <rect x="8" y="40" width="24" height="7" rx="2" fill="#0a3269" />
            <rect x="8" y="16" width="3" height="20" rx="1.5" fill="#fff" opacity=".4" />
          </symbol>
        </defs>

        {/* chão, calçada e rua */}
        <rect x="0" y="392" width="640" height="18" fill="#dfe8f5" opacity=".9" />
        <rect x="0" y="410" width="640" height="60" fill="#0b2c5c" opacity=".55" />
        <path d="M0 440H640" stroke="#fff" strokeOpacity=".5" strokeWidth="4" strokeDasharray="26 22" className="cp-faixa" />

        {/* revenda */}
        <g className="cp-revenda">
          <rect x="22" y="250" width="170" height="142" rx="6" fill="#fff" />
          <path d="M14 250h186l-10-34H24z" fill="#104fa2" />
          <path d="M24 216h22l-4 34H14zM68 216h22l2 34H64zM112 216h22l6 34h-26zM156 216h22l12 34h-26z" fill="#fff" opacity=".9" />
          <rect x="40" y="186" width="134" height="30" rx="8" fill="#0b3a78" />
          <text x="107" y="207" textAnchor="middle" className="cp-placa">REVENDA</text>
          <rect x="36" y="270" width="78" height="60" rx="4" fill="#dbe7f7" />
          <use href="#cp-gas" x="42" y="292" width="20" height="24" /><use href="#cp-gas" x="64" y="292" width="20" height="24" /><use href="#cp-gas" x="86" y="292" width="20" height="24" />
          <rect x="128" y="290" width="48" height="102" rx="3" fill="#104fa2" opacity=".85" />
          <circle cx="168" cy="342" r="3" fill="#fff" />
          <g className="cp-pino">
            <path d="M107 120c-16 0-28 12-28 27 0 21 28 45 28 45s28-24 28-45c0-15-12-27-28-27z" fill="#fff" />
            <circle cx="107" cy="147" r="10" fill="#104fa2" />
          </g>
        </g>

        {/* casa */}
        <g className="cp-casa">
          <path d="M440 262l90-72 90 72z" fill="#fff" opacity=".95" />
          <rect x="452" y="258" width="156" height="134" fill="#f4f7fb" />
          <rect x="470" y="286" width="44" height="40" rx="3" fill="#bcd3f0" /><path d="M492 286v40M470 306h44" stroke="#fff" strokeWidth="3" />
          <rect x="540" y="300" width="46" height="92" rx="3" fill="#0b3a78" /><circle cx="577" cy="348" r="3" fill="#fff" />
        </g>
        {/* busca: ondas saindo da casa */}
        <g className="cp-busca">
          <circle cx="530" cy="300" r="60" /><circle cx="530" cy="300" r="60" /><circle cx="530" cy="300" r="60" />
        </g>
        {/* caminho da revenda até a casa */}
        <path className="cp-rota" d="M150 425C260 455 380 400 520 425" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeDasharray="2 14" />

        {/* pessoa: pede pelo celular, depois recebe o botijão */}
        <g className="cp-pessoa" transform="translate(432 228) scale(1.25)">
          <ellipse cx="0" cy="131" rx="30" ry="5" fill="#04142f" opacity=".25" />
          <path d="M-15 72h13l-1 56h-11zM2 72h13l-1 56H3z" fill="url(#cp-jeans)" />
          <path d="M-17 126h17v6h-20q-2-5 3-6zM2 126h17q5 1 3 6H2z" fill="#1d2433" />
          <path d="M-21 28q0-12 12-14h18q12 2 12 14l-3 46h-36z" fill="url(#cp-blusa)" />
          <path d="M-6 16q6 8 12 0" fill="none" stroke="#c8d3e2" strokeWidth="2" />
          <rect x="-5" y="4" width="10" height="13" rx="3" fill="url(#cp-pele)" />
          {/* braço esquerdo, solto */}
          <path d="M-19 24q-9 20-7 46" fill="none" stroke="url(#cp-blusa)" strokeWidth="11" strokeLinecap="round" />
          <circle cx="-26" cy="72" r="5" fill="url(#cp-pele)" />
          {/* cabeça */}
          <ellipse cx="0" cy="-10" rx="14" ry="16" fill="url(#cp-pele)" />
          <path d="M-15 -12q-2-20 15-21 17 1 15 21-4-11-15-12-11 1-15 12z" fill="#2a1b14" />
          <path d="M-14 -10q-3 10 1 16" fill="none" stroke="#2a1b14" strokeWidth="3" strokeLinecap="round" />
          <path d="M-9 -9h5M4 -9h5" stroke="#3b2a20" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="-6" cy="-4.5" r="1.7" fill="#1d1410" /><circle cx="6" cy="-4.5" r="1.7" fill="#1d1410" />
          <path d="M0 -3v5" stroke="#a5694a" strokeWidth="1.4" strokeLinecap="round" />
          <path className="cp-boca" d="M-5 5q5 4 10 0" fill="none" stroke="#7a3b2a" strokeWidth="1.8" strokeLinecap="round" />
          <ellipse cx="-13.5" cy="-3" rx="2" ry="3.5" fill="#b97a54" />
          {/* braço direito com o celular */}
          <g className="cp-braco-cel">
            <path d="M19 24q8 18 0 30q-6 6-12-8" fill="none" stroke="url(#cp-blusa)" strokeWidth="11" strokeLinecap="round" />
            <rect x="-2" y="26" width="12" height="20" rx="2.5" fill="#142033" />
            <rect x="-0.5" y="28" width="9" height="15" rx="1.5" fill="#9fd0ff" className="cp-cel-luz" />
            <circle cx="5" cy="46" r="5" fill="url(#cp-pele)" />
          </g>
          {/* botijão recebido */}
          <use href="#cp-gas" x="20" y="92" width="34" height="40" className="cp-recebido" />
        </g>

        {/* motoboy */}
        <g className="cp-moto-trilha">
          <g className="cp-moto" transform="translate(150 432)">
            <ellipse cx="0" cy="2" rx="48" ry="5" fill="#04142f" opacity=".3" />
            <g transform="translate(-30 -16)"><g className="cp-roda"><circle r="16" fill="#142033" /><circle r="8" fill="#9aa6b5" /><path d="M-8 0h16M0 -8v16" stroke="#142033" strokeWidth="2" /></g></g>
            <g transform="translate(32 -16)"><g className="cp-roda"><circle r="16" fill="#142033" /><circle r="8" fill="#9aa6b5" /><path d="M-8 0h16M0 -8v16" stroke="#142033" strokeWidth="2" /></g></g>
            <path d="M-36 -30h40l14-14h10l8 28h-14l-6-8h-40z" fill="#d63939" />
            <path d="M18 -44l10-14" stroke="#142033" strokeWidth="4" strokeLinecap="round" />
            <path d="M-48 -36h22v8h-22z" fill="#142033" />
            <use href="#cp-gas" x="-56" y="-74" width="30" height="38" className="cp-carga" />
            {/* piloto */}
            <path d="M-14 -34l6-30q2-8 10-8h6q8 1 8 9l-2 14 14 6-4 8-20-6z" fill="#104fa2" />
            <path d="M-12 -34h22l4 18h-10l-4-10h-12z" fill="#1d2433" />
            <circle cx="6" cy="-84" r="13" fill="#fff" /><path d="M6 -84h13a13 13 0 0 1-3 9h-10z" fill="#142033" opacity=".85" />
            <path d="M-6 -88q12-12 25-2" fill="none" stroke="#104fa2" strokeWidth="4" strokeLinecap="round" />
          </g>
        </g>

        {/* celular grande, com as telas do app */}
        <g className="cp-celular" transform="translate(236 34)">
          <rect x="0" y="0" width="150" height="250" rx="24" fill="#142033" />
          <rect x="7" y="7" width="136" height="236" rx="18" fill="url(#cp-tela)" />
          <rect x="55" y="14" width="40" height="7" rx="3.5" fill="#142033" />
          <text x="22" y="44" className="cp-app">Butigás</text>
          <g className="cp-tela cp-tela-1">
            <use href="#cp-gas" x="50" y="58" width="50" height="60" />
            <text x="75" y="138" textAnchor="middle" className="cp-tela-t">Botijão P13</text>
            <rect x="22" y="152" width="106" height="34" rx="12" fill="#104fa2" className="cp-botao" />
            <text x="75" y="174" textAnchor="middle" className="cp-botao-t">Pedir gás</text>
            <circle cx="96" cy="176" r="10" fill="#fff" opacity=".5" className="cp-toque" />
          </g>
          <g className="cp-tela cp-tela-2">
            <text x="75" y="80" textAnchor="middle" className="cp-tela-t">Procurando…</text>
            <rect x="18" y="96" width="114" height="40" rx="10" fill="#fff" stroke="#c4d5ee" />
            <circle cx="34" cy="116" r="7" fill="#104fa2" />
            <text x="48" y="113" className="cp-mini-b">Gás Central</text><text x="48" y="127" className="cp-mini">a 1,2 km · 25 min</text>
            <rect x="18" y="144" width="114" height="40" rx="10" fill="#fff" stroke="#dde2ea" opacity=".7" />
            <circle cx="34" cy="164" r="7" fill="#9aa6b5" />
            <text x="48" y="161" className="cp-mini-b">Gás Bom</text><text x="48" y="175" className="cp-mini">a 3,8 km · 40 min</text>
          </g>
          <g className="cp-tela cp-tela-3">
            <text x="75" y="80" textAnchor="middle" className="cp-tela-t">A caminho!</text>
            <rect x="22" y="96" width="106" height="10" rx="5" fill="#dbe7f7" />
            <rect x="22" y="96" width="106" height="10" rx="5" fill="#104fa2" className="cp-progresso" />
            <text x="75" y="136" textAnchor="middle" className="cp-mini">Chega em até</text>
            <text x="75" y="166" textAnchor="middle" className="cp-grande">25 min</text>
          </g>
          <g className="cp-tela cp-tela-4">
            <circle cx="75" cy="96" r="24" fill="#1f9254" />
            <path d="M63 96l8 8 16-16" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
            <text x="75" y="146" textAnchor="middle" className="cp-tela-t">Gás entregue!</text>
            <text x="75" y="168" textAnchor="middle" className="cp-mini">Código confirmado</text>
            <text x="75" y="196" textAnchor="middle" className="cp-codigo">4 8 2 1</text>
          </g>
        </g>

        {/* o Jãozin ajudando */}
        <g className="cp-jaozin">
          <g transform="translate(150 70)"><AvatarButi tamanho={92} acenando /></g>
          <g className="cp-fala">
            <rect x="96" y="18" width="150" height="40" rx="14" fill="#fff" />
            <path d="M150 56l8 12 6-12z" fill="#fff" />
            <text x="171" y="43" textAnchor="middle" className="cp-fala-t">Achei a mais perto!</text>
          </g>
        </g>
        <g className="cp-ok">
          <rect x="440" y="128" width="150" height="40" rx="14" fill="#fff" />
          <circle cx="462" cy="148" r="11" fill="#1f9254" /><path d="M456 148l4 4 8-8" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
          <text x="480" y="153" className="cp-fala-t">Entregue em casa</text>
        </g>
      </svg>
      <figcaption>
        <ol className="cena-passos">
          {ATOS.map(({ Icone, titulo }, i) => (
            <li key={titulo} className={i === ato ? 'atual' : i < ato ? 'feito' : ''}>
              <button type="button" onClick={() => { setAto(i); setPausa(6000); }} aria-current={i === ato ? 'step' : undefined}>
                <span className="cena-passo-ic">{i < ato ? <Check size={16} /> : <Icone size={16} />}</span><span className="cena-passo-t">{titulo}</span>
              </button>
            </li>
          ))}
        </ol>
      </figcaption>
    </figure>
  );
}
