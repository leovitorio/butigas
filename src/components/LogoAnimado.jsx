import { createPortal } from 'react-dom';
import { useCarregandoNoAssistente, useCarregandoNoLugar } from '../lib/carregando.js';

// Variação animada da logo Butigás: o botijão entra com um leve salto
// e a chama acende e tremula. Usada na abertura do app e nos carregamentos.
// Respeita "reduzir movimento" do aparelho (fica estática).
export default function LogoAnimado({ tamanho = 72, texto = false, className = '' }) {
  return (
    <span className={`logo-animado ${className}`} role="img" aria-label="Butigás">
      <svg viewBox="0 0 512 512" width={tamanho} height={tamanho} aria-hidden="true">
        <g className="la-fundo" fill="#104fa2">
          <path fillRule="evenodd" d="M178 34H334Q352 34 356 52L368 108H144L156 52Q160 34 178 34ZM190 56H236Q244 56 244 64V82Q244 90 236 90H190Q182 90 182 82V64Q182 56 190 56ZM276 56H322Q330 56 330 64V82Q330 90 322 90H276Q268 90 268 82V64Q268 56 276 56Z" />
          <path d="M256 114C386 114 434 164 434 262V318C434 418 376 454 256 454C136 454 78 418 78 318V262C78 164 126 114 256 114Z" />
          <path d="M148 460H364L374 490Q377 500 366 500H146Q135 500 138 490Z" />
        </g>
        <g transform="translate(256 290) scale(0.72) translate(-256 -235)">
          <g className="la-chama"><path d="M256 70c18 70 96 112 96 210 0 66-43 120-96 120s-96-54-96-120c0-46 22-78 44-104 4 34 18 56 40 66-12-74 0-128 12-172z" fill="#ffffff" /></g>
          <g className="la-miolo"><path d="M256 250c10 34 48 54 48 100 0 30-22 52-48 52s-48-22-48-52c0-26 14-42 26-52 2 18 10 28 20 32-4-34 0-58 2-80z" fill="#A9A9A9" /></g>
        </g>
      </svg>
      {texto && (
        <span className="la-texto" aria-hidden="true">
          {'Butigás'.split('').map((l, i) => <span key={i} style={{ '--i': i }}>{l}</span>)}
        </span>
      )}
    </span>
  );
}

// Modal de carregamento em tela inteira, por cima de tudo
export function CarregandoTela({ texto = 'Carregando…' }) {
  const local = useCarregandoNoLugar(); // dentro do Jãozinho: só na janela dele
  useCarregandoNoAssistente(true, texto);
  if (local) return null;
  return createPortal(
    <div className="carregando-tela" role="status" aria-live="polite" aria-busy="true">
      <div className="carregando-caixa">
        <LogoAnimado tamanho={64} />
        <span>{texto}</span>
      </div>
    </div>,
    document.body,
  );
}
