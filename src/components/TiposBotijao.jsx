import { Check } from 'lucide-react';
import Botijao from './Botijao.jsx';
import { TIPOS_BOTIJAO, rotuloTipo } from '../lib/botijoes.js';
import './tipos-botijao.css';

/**
 * Cartões com a imagem de cada tipo; dá para marcar vários. marcados: lista de códigos ("P13").
 * rodape(tipo): conteúdo extra dentro do cartão marcado (ex.: valores do depósito).
 */
export default function TiposBotijao({ marcados, onAlternar, destacarComum, rodape }) {
  return (
    <div className="tipos" role="group" aria-label="Itens: botijões e água">
      {TIPOS_BOTIJAO.map((t) => {
        const ativo = marcados.includes(t.id);
        const botao = (
          <button key={t.id} type="button" role="checkbox" aria-checked={ativo} aria-label={`${rotuloTipo(t)}. ${t.uso}`}
            className={ativo ? 'ativo' : ''} onClick={() => onAlternar(t.id)}>
            {destacarComum && t.comum && <span className="tipo-comum">Mais pedido</span>}
            <span className="tipo-marca">{ativo && <Check size={16} strokeWidth={3} />}</span>
            <Botijao tipo={t.id} />
            <strong>{rotuloTipo(t)}</strong>
            <small>{t.uso}</small>
          </button>
        );
        if (!rodape) return botao;
        // Com rodapé, o cartão é a caixa toda: o botão marca o tipo e os campos ficam embaixo
        return (
          <div key={t.id} className={`tipo-item${ativo ? ' ativo' : ''}`}>
            {botao}
            {ativo && <div className="tipo-rodape">{rodape(t)}</div>}
          </div>
        );
      })}
    </div>
  );
}
