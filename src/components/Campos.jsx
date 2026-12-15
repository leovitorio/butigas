import { mascaraTelefone, soDigitos } from '../lib/formatar.js';

export function CampoTelefone({ valor, onMudar, rotulo = 'Celular (WhatsApp)', ajuda, autoFocus }) {
  return (
    <label className="campo">
      <span>{rotulo}</span>
      <input
        type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(31) 99999-9999"
        value={valor} onChange={(e) => onMudar(mascaraTelefone(e.target.value))} autoFocus={autoFocus}
      />
      {ajuda && <small className="suave">{ajuda}</small>}
    </label>
  );
}

export function CampoCodigo({ valor, onMudar, digitos = 6, rotulo = 'Código recebido', autoFocus = true }) {
  return (
    <label className="campo">
      <span>{rotulo}</span>
      <input
        className="input-codigo" type="text" inputMode="numeric" autoComplete="one-time-code"
        pattern="[0-9]*" maxLength={digitos} placeholder={'•'.repeat(digitos)}
        value={valor} onChange={(e) => onMudar(soDigitos(e.target.value).slice(0, digitos))} autoFocus={autoFocus}
      />
    </label>
  );
}
