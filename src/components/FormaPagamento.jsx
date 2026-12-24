import { PAGAMENTOS } from '../lib/pagamento.js';
import './forma-pagamento.css';

// O cliente escolhe como vai pagar na entrega (dinheiro com troco, Pix ou cartão)
export default function FormaPagamento({ valor, troco, onMudar, onTroco }) {
  return (
    <fieldset className="forma-pagamento">
      <legend>Como vai pagar na entrega?</legend>
      <div className="pagamento-opcoes">
        {PAGAMENTOS.map(([k, nome, Ic]) => (
          <button type="button" key={k} className={valor === k ? 'ativo' : ''} aria-pressed={valor === k} onClick={() => onMudar(k)}>
            <Ic size={22} strokeWidth={1.9} /><span>{nome}</span>
          </button>
        ))}
      </div>
      {valor === 'dinheiro' && (
        <label className="campo pagamento-troco"><span>Precisa de troco? Troco para quanto</span>
          <div className="pagamento-moeda"><i>R$</i>
            <input inputMode="decimal" value={troco} placeholder="Sem troco" maxLength={8}
              onChange={(e) => onTroco(e.target.value.replace(/[^\d,]/g, ''))} />
          </div>
          <small className="suave">Deixe em branco se não precisar. O valor do pedido aparece quando você escolher o depósito.</small>
        </label>
      )}
    </fieldset>
  );
}
