import { Check } from 'lucide-react';
import Botijao from './Botijao.jsx';
import { TIPOS_BOTIJAO } from '../lib/botijoes.js';
import './tipos-botijao.css';

/** Cartões com a imagem de cada tipo; dá para marcar vários. marcados: lista de códigos ("P13"). */
export default function TiposBotijao({ marcados, onAlternar, destacarComum }) {
  return (
    <div className="tipos" role="group" aria-label="Tipos de botijão">
      {TIPOS_BOTIJAO.map((t) => {
        const ativo = marcados.includes(t.id);
        return (
          <button key={t.id} type="button" role="checkbox" aria-checked={ativo} aria-label={`${t.id}, ${t.kg} kg. ${t.uso}`}
            className={ativo ? 'ativo' : ''} onClick={() => onAlternar(t.id)}>
            {destacarComum && t.comum && <span className="tipo-comum">Mais pedido</span>}
            <span className="tipo-marca">{ativo && <Check size={16} strokeWidth={3} />}</span>
            <Botijao tipo={t.id} />
            <strong>{t.id} · {t.kg} kg</strong>
            <small>{t.uso}</small>
          </button>
        );
      })}
    </div>
  );
}
