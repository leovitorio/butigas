import { useState } from 'react';
import { Check, Volume2, VolumeX } from 'lucide-react';
import { definirSom, somLigado } from '../lib/push.js';

// Interruptor do menu do depósito: som do Butigás quando chega pedido (neste aparelho)
export default function SomMenu() {
  const [ligado, setLigado] = useState(somLigado);
  function alternar() {
    const novo = !ligado;
    definirSom(novo); // ao ligar, toca o som uma vez para a pessoa ouvir
    setLigado(novo);
  }
  return (
    <div className="menu-notificacoes menu-som">
      <label>
        {ligado ? <Volume2 size={20} /> : <VolumeX size={20} />}
        <span>Som dos pedidos</span>
        <button type="button" role="switch" aria-checked={ligado} aria-label="Som dos pedidos"
          className={`interruptor${ligado ? ' ligado' : ''}`} onClick={alternar}>
          <span className="interruptor-bola">{ligado && <Check size={14} strokeWidth={3} />}</span>
        </button>
      </label>
    </div>
  );
}
