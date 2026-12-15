import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import LogoAnimado from './LogoAnimado.jsx';
import { usePendentes } from '../lib/carregando.js';

const MINIMO_VISIVEL = 350; // depois de aparecer, não some num piscar
const FOLGA_SAIR = 300; // tudo pronto por esse tempo: aí sim sai (sem repique entre etapas)

/** Tela de carregamento única, por cima de tudo. Também libera a abertura (index.html). */
export default function CarregandoGlobal() {
  const { n, texto } = usePendentes();
  const [visivel, setVisivel] = useState(false);
  const desde = useRef(0);
  const pronto = useRef(false);

  useEffect(() => {
    if (n > 0) {
      if (!visivel) { desde.current = Date.now(); setVisivel(true); }
      return undefined;
    }
    const resta = Math.max(FOLGA_SAIR, MINIMO_VISIVEL - (Date.now() - desde.current));
    const t = setTimeout(() => {
      setVisivel(false);
      if (!pronto.current) { // primeira tela pronta: a abertura pode sair
        pronto.current = true;
        (document.fonts?.ready || Promise.resolve()).then(() => { window.butigasPronto = true; window.dispatchEvent(new Event('butigas-pronto')); });
      }
    }, visivel ? resta : FOLGA_SAIR);
    return () => clearTimeout(t);
  }, [n, visivel]);

  // Enquanto a abertura está na tela, ela mesma faz o papel do carregamento
  // Aparece no mesmo quadro em que algo começa a carregar (a tela nunca fica vazia) e fica até tudo assentar
  if (!(n > 0 || visivel) || document.getElementById('abertura')) return null;
  return createPortal(
    <div className="carregando-tela carregando-global" role="status" aria-live="polite" aria-busy="true">
      <div className="carregando-caixa"><LogoAnimado tamanho={64} /><span>{texto || 'Carregando…'}</span></div>
    </div>,
    document.body,
  );
}
