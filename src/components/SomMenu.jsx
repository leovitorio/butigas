import { useState } from 'react';
import { Check, Volume2, VolumeX } from 'lucide-react';
import { definirSom, somLigado } from '../lib/push.js';

// Interruptor do menu: som do Butigás quando chega pedido (depósito) ou notificação (admin), neste aparelho
export default function SomMenu({ chave, rotulo = 'Som dos pedidos' }) {
  const [ligado, setLigado] = useState(() => somLigado(chave));
  function alternar() {
    const novo = !ligado;
    definirSom(novo, chave); // ao ligar, toca o som uma vez para a pessoa ouvir
    setLigado(novo);
  }
  return (
    <div className="menu-notificacoes menu-som">
      <label>
        {ligado ? <Volume2 size={20} /> : <VolumeX size={20} />}
        <span>{rotulo}</span>
        <button type="button" role="switch" aria-checked={ligado} aria-label={rotulo}
          className={`interruptor${ligado ? ' ligado' : ''}`} onClick={alternar}>
          <span className="interruptor-bola">{ligado && <Check size={14} strokeWidth={3} />}</span>
        </button>
      </label>
    </div>
  );
}
