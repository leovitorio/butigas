import { useEffect, useState } from 'react';
import { Check, Home, MapPin, Smartphone, Truck } from 'lucide-react';
import AvatarButi from './AvatarButi.jsx';
import './cena-pedido.css';

// A história do pedido em 4 atos, repetida: pedir, o Jãozin achar a revenda, o motoboy sair e o gás chegar
const ATOS = [
  { Icone: Smartphone, titulo: 'Você pede pelo celular' },
  { Icone: MapPin, titulo: 'O Jãozin acha o depósito mais perto' },
  { Icone: Truck, titulo: 'O depósito manda o motoboy' },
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
      <svg viewBox="0 0 640 470" role="img" aria-label="Animação: a pessoa pede gás pelo celular, o Jãozin encontra o depósito mais perto, o depósito envia o motoboy e o gás chega na casa dela.">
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

        {/* revenda: porta de 2,10 m = 150 unidades (1 m ≈ 71) */}
        <g className="cp-revenda">
          <rect x="18" y="206" width="186" height="186" rx="6" fill="#fff" />
          <path d="M10 206h202l-10-36H20z" fill="#104fa2" />
          <path d="M20 170h24l-4 36H10zM68 170h24l2 36H64zM116 170h24l6 36h-26zM164 170h24l14 36h-26z" fill="#fff" opacity=".9" />
          <rect x="40" y="132" width="142" height="32" rx="8" fill="#0b3a78" />
          <text x="111" y="154" textAnchor="middle" className="cp-placa">DEPÓSITO</text>
          <rect x="32" y="234" width="84" height="70" rx="4" fill="#dbe7f7" />
          <use href="#cp-gas" x="38" y="270" width="22" height="27" /><use href="#cp-gas" x="62" y="270" width="22" height="27" /><use href="#cp-gas" x="86" y="270" width="22" height="27" />
          <rect x="132" y="242" width="56" height="150" rx="3" fill="#104fa2" opacity=".85" />
          <circle cx="178" cy="322" r="3.5" fill="#fff" />
          <g transform="translate(4 -62)"><g className="cp-pino">
            <path d="M107 120c-16 0-28 12-28 27 0 21 28 45 28 45s28-24 28-45c0-15-12-27-28-27z" fill="#fff" />
            <circle cx="107" cy="147" r="10" fill="#104fa2" />
          </g></g>
        </g>
        {/* a busca do Jãozin chegando à revenda */}
        <g className="cp-busca">
          <circle cx="111" cy="250" r="50" /><circle cx="111" cy="250" r="50" /><circle cx="111" cy="250" r="50" />
        </g>

        {/* casa: na mesma escala (porta de 150) */}
        <g className="cp-casa" transform="translate(-12 0)">
          <path d="M426 212l112-92 112 92z" fill="#fff" opacity=".95" />
          <rect x="442" y="206" width="192" height="186" fill="#f4f7fb" />
          <rect x="458" y="240" width="64" height="62" rx="3" fill="#bcd3f0" /><path d="M490 240v62M458 271h64" stroke="#fff" strokeWidth="3" />
          <rect x="560" y="242" width="58" height="150" rx="3" fill="#0b3a78" /><circle cx="607" cy="322" r="3.5" fill="#fff" />
        </g>
        {/* caminho da revenda até a casa */}
        <path className="cp-rota" d="M150 425C260 455 380 400 520 425" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeDasharray="2 14" />

        {/* pessoa: ~86% da altura da porta (1,80 m para 2,10 m); pede pelo celular e depois recebe o botijão */}
        <g className="cp-pessoa" transform="translate(466 288.7) scale(0.63)">
          <ellipse cx="0" cy="164" rx="40" ry="6" fill="#04142f" opacity=".28" />
          {/* pernas (calça jeans) */}
          <path d="M-19 84h17l-2 72h-13zM2 84h17l-3 72H4z" fill="url(#cp-jeans)" />
          <path d="M-12 100q2 24 0 52M10 100q-2 24 0 52" stroke="#16294a" strokeWidth="1.5" opacity=".5" fill="none" />
          {/* tênis */}
          <path d="M-22 154h20v8h-24q-1-7 4-8zM3 154h20q6 1 5 8H3z" fill="#fff" />
          <path d="M-26 161h24v3h-24zM3 161h25v3H3z" fill="#9aa6b5" />
          {/* camiseta */}
          <path d="M-24 30q2-14 16-16h16q14 2 16 16l4 24-9 3-2-10 1 39h-36l1-39-2 10-9-3z" fill="url(#cp-blusa)" />
          <path d="M-8 14q8 9 16 0" fill="#c9a389" />
          <path d="M-8 14q8 10 16 0" fill="none" stroke="#c7d3e3" strokeWidth="2.5" />
          <path d="M-17 50q-1 20 1 36M17 52q1 18-1 34" stroke="#c7d3e3" strokeWidth="1.4" fill="none" />
          <path d="M-14 66h28" stroke="#104fa2" strokeWidth="5" opacity=".9" />
          {/* pescoço */}
          <path d="M-6 2h12v14q-6 4-12 0z" fill="#b97a54" />
          {/* braço esquerdo, solto, com a mão */}
          <path d="M-27 50q-6 18-4 34" fill="none" stroke="url(#cp-pele)" strokeWidth="9" strokeLinecap="round" />
          <ellipse cx="-31" cy="88" rx="5" ry="6.5" fill="#c98b62" />
          {/* cabeça */}
          <path d="M-14 -14q0-20 14-20t14 20v8q0 16-14 18-14-2-14-18z" fill="url(#cp-pele)" />
          <ellipse cx="-14.5" cy="-6" rx="3" ry="4.5" fill="#b97a54" />
          <ellipse cx="14.5" cy="-6" rx="3" ry="4.5" fill="#c98b62" />
          {/* cabelo cacheado */}
          <g fill="#2a1b14">
            <circle cx="-12" cy="-26" r="8" /><circle cx="-2" cy="-31" r="9" /><circle cx="10" cy="-28" r="8.5" /><circle cx="17" cy="-18" r="7" />
            <circle cx="-18" cy="-16" r="7" /><circle cx="-19" cy="-5" r="5.5" /><circle cx="19" cy="-7" r="5" /><circle cx="4" cy="-22" r="7" />
          </g>
          <path d="M-12 -17q12-8 25 0" fill="#2a1b14" />
          {/* rosto */}
          <path d="M-9 -12q3-2 6 0M3 -12q3-2 6 0" stroke="#2a1b14" strokeWidth="1.6" strokeLinecap="round" fill="none" />
          <g className="cp-olhos">
            <ellipse cx="-6" cy="-6" rx="2.6" ry="2.2" fill="#fff" /><ellipse cx="6" cy="-6" rx="2.6" ry="2.2" fill="#fff" />
            <circle cx="-5.5" cy="-5.8" r="1.6" fill="#3b2416" /><circle cx="6.5" cy="-5.8" r="1.6" fill="#3b2416" />
            <circle cx="-5" cy="-6.4" r=".55" fill="#fff" /><circle cx="7" cy="-6.4" r=".55" fill="#fff" />
          </g>
          <path d="M0 -4q-2 5 0 6q1.5 .5 2-.5" stroke="#a0603f" strokeWidth="1.2" fill="none" strokeLinecap="round" />
          <ellipse cx="-9" cy="1" rx="3" ry="1.8" fill="#e07b6a" opacity=".35" /><ellipse cx="9" cy="1" rx="3" ry="1.8" fill="#e07b6a" opacity=".35" />
          <path className="cp-boca" d="M-4 5q4 3 8 0" fill="none" stroke="#8a3b2e" strokeWidth="1.8" strokeLinecap="round" />
          {/* luz do celular no rosto */}
          <ellipse cx="4" cy="6" rx="16" ry="12" fill="url(#cp-brilho)" opacity=".35" className="cp-cel-reflexo" />
          {/* braço direito com o celular */}
          <g className="cp-braco-cel">
            <path d="M25 50q8 18-2 26q-8 5-16-4" fill="none" stroke="url(#cp-pele)" strokeWidth="9" strokeLinecap="round" />
            <rect x="-2" y="48" width="15" height="25" rx="3" fill="#142033" transform="rotate(-8 5 60)" />
            <rect x="0" y="50.5" width="11" height="20" rx="2" fill="#9fd0ff" className="cp-cel-luz" transform="rotate(-8 5 60)" />
            <path d="M2 70q4 4 10 1l1-8q-6-2-11 1z" fill="#c98b62" />
          </g>
          {/* botijão recebido */}
          <use href="#cp-gas" x="22" y="110" width="46" height="55" className="cp-recebido" />
        </g>

        {/* motoboy: moto de ~1,8 m e piloto na mesma escala da pessoa (sentado, ~1,40 m do chão ao capacete) */}
        <g className="cp-moto-trilha">
          <g className="cp-moto" transform="translate(140 432) scale(1.3)">
            <ellipse cx="0" cy="2" rx="48" ry="4.5" fill="#04142f" opacity=".3" />
            <g transform="translate(-30 -16)"><g className="cp-roda"><circle r="16" fill="#142033" /><circle r="10.5" fill="#2b3647" /><circle r="6" fill="#9aa6b5" /><path d="M-10 0h20M0 -10v20" stroke="#142033" strokeWidth="2" /></g></g>
            <g transform="translate(32 -16)"><g className="cp-roda"><circle r="16" fill="#142033" /><circle r="10.5" fill="#2b3647" /><circle r="6" fill="#9aa6b5" /><path d="M-10 0h20M0 -10v20" stroke="#142033" strokeWidth="2" /></g></g>
            <path d="M-30 -16l14-14M32 -16l-8-30" stroke="#5b6576" strokeWidth="3" strokeLinecap="round" />
            <path d="M-36 -30h40l14-14h10l8 28h-14l-6-8h-40z" fill="#d63939" />
            <path d="M-28 -30h30" stroke="#fff" strokeWidth="2" opacity=".5" />
            <path d="M-34 -34h34q2 0 2 4h-38q0-4 2-4z" fill="#142033" />
            <path d="M18 -44l8-14" stroke="#142033" strokeWidth="3.5" strokeLinecap="round" />
            <circle cx="36" cy="-42" r="3.5" fill="#ffe08a" />
            <path d="M-50 -36h22v6h-22z" fill="#142033" />
            <use href="#cp-gas" x="-49" y="-63" width="22" height="27" className="cp-carga" />
            {/* piloto (desenhado na escala da pessoa e encaixado no banco) */}
            <g transform="translate(-10 -32) scale(0.485)">
              {/* perna de trás */}
              <path d="M-2 -6l34-6-8 40" fill="none" stroke="#1d3557" strokeWidth="15" strokeLinejoin="round" strokeLinecap="round" />
              {/* tronco com jaqueta */}
              <path d="M-14 2l8-56q4-10 18-8l12 8-6 58z" fill="#104fa2" />
              <path d="M2 -56l-6 56" stroke="#0b3a78" strokeWidth="3" />
              <path d="M-12 -20h28" stroke="#fff" strokeWidth="4" opacity=".8" />
              {/* perna da frente */}
              <path d="M2 -2l38-6-10 40" fill="none" stroke="#30507f" strokeWidth="15" strokeLinejoin="round" strokeLinecap="round" />
              <path d="M22 30h20q5 1 4 7H20q-1-6 2-7z" fill="#fff" /><path d="M19 36h28v3H19z" fill="#9aa6b5" />
              {/* braço até o guidão */}
              <path d="M14 -50l28 10 30-14" fill="none" stroke="#104fa2" strokeWidth="11" strokeLinejoin="round" strokeLinecap="round" />
              <circle cx="75" cy="-56" r="6" fill="#c98b62" />
              {/* pescoço, rosto e capacete */}
              <path d="M10 -64h10v8h-10z" fill="#b97a54" />
              <path d="M16 -66q8 0 12-8v-6h-16z" fill="#c98b62" />
              <circle cx="14" cy="-82" r="18" fill="#fff" />
              <path d="M-4 -82a18 18 0 0 1 36 0z" fill="#fff" />
              <path d="M-2 -88q14-16 32-4" fill="none" stroke="#104fa2" strokeWidth="5" strokeLinecap="round" />
              <path d="M16 -84h16a18 18 0 0 1-4 12h-12z" fill="#142033" opacity=".88" />
              <path d="M20 -82h8" stroke="#fff" strokeWidth="1.5" opacity=".5" strokeLinecap="round" />
            </g>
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
            <text x="75" y="80" textAnchor="middle" className="cp-tela-t cp-procurando">Procurando…</text>
            <text x="75" y="80" textAnchor="middle" className="cp-tela-t cp-achei">Achei 2 depósitos!</text>
            <g className="cp-lista">
            <rect x="18" y="96" width="114" height="40" rx="10" fill="#fff" stroke="#c4d5ee" />
            <circle cx="34" cy="116" r="7" fill="#104fa2" />
            <text x="48" y="113" className="cp-mini-b">Gás Central</text><text x="48" y="127" className="cp-mini">a 1,2 km · 25 min</text>
            <rect x="18" y="144" width="114" height="40" rx="10" fill="#fff" stroke="#dde2ea" opacity=".7" />
            <circle cx="34" cy="164" r="7" fill="#9aa6b5" />
            <text x="48" y="161" className="cp-mini-b">Gás Bom</text><text x="48" y="175" className="cp-mini">a 3,8 km · 40 min</text>
            </g>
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
          <rect x="428" y="128" width="184" height="40" rx="14" fill="#fff" />
          <circle cx="450" cy="148" r="11" fill="#1f9254" /><path d="M444 148l4 4 8-8" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
          <text x="468" y="153" className="cp-fala-t">Entregue em casa</text>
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
