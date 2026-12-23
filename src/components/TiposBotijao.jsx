import { Check } from 'lucide-react';
import Botijao from './Botijao.jsx';
import { TIPOS_BOTIJAO, rotuloTipo } from '../lib/botijoes.js';
import './tipos-botijao.css';

/**
 * Cartões com a imagem de cada tipo; dá para marcar vários. marcados: lista de códigos ("P13").
 * rodape(tipo): conteúdo extra dentro do cartão marcado (ex.: valores do depósito).
 * reservarRodape: o espaço do rodapé existe em todos os cartões (vazio nos não marcados), para que
 * marcar um produto não mude o arranjo dos cartões (ex.: a quantidade no pedido).
 * emLinhas: um produto por linha (imagem e nome à esquerda, rodapé ao lado), como nos valores do depósito.
 */
export default function TiposBotijao({ marcados, onAlternar, destacarComum, rodape, reservarRodape = false, emLinhas = false }) {
  return (
    <div className={`tipos${emLinhas ? ' tipos-linhas' : ''}`} role="group" aria-label="Itens: botijões e água">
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
          // Card não marcado: tocar em qualquer parte dele (até na área da quantidade) seleciona
          <div key={t.id} className={`tipo-item${ativo ? ' ativo' : ''}`} onClick={ativo ? undefined : (e) => { if (e.target === e.currentTarget || e.target.closest('.tipo-rodape-reservado')) onAlternar(t.id); }}>
            {botao}
            {ativo ? <div className="tipo-rodape">{rodape(t)}</div>
              : reservarRodape && <div className="tipo-rodape tipo-rodape-reservado" aria-hidden="true" inert="">{rodape(t)}</div>}
          </div>
        );
      })}
    </div>
  );
}
