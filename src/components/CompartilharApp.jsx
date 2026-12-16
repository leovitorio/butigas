import { SITE_ABERTO } from '../lib/site.js';
import { urlWhatsApp } from '../lib/formatar.js';
import IconeWhatsApp from './IconeWhatsApp.jsx';

// Endereço público do app: o do .env ou o do site aberto (no computador de desenvolvimento, o publicado)
const ehLocal = /^(localhost|127\.|192\.168\.|10\.)/.test(window.location.hostname);
const SITE = (import.meta.env.VITE_SITE_URL || (ehLocal ? 'https://leovitorio.github.io/butigas' : SITE_ABERTO)).replace(/\/$/, '');

// O convite usa "/?convite": o WhatsApp guarda a prévia (imagem com a logo) por endereço, e assim
// não reaproveita uma prévia antiga sem imagem.
// Sem emojis: os de dois caracteres chegam quebrados em alguns WhatsApp. Negrito e marcadores simples sempre funcionam.
const TEXTO = [
  '*Olha essa novidade que eu encontrei!*',
  '',
  'Com o *Butigás* você acha os depósitos de gás de cozinha *mais perto de você*. Eles mandam o preço e o prazo de entrega, e você escolhe a melhor.',
  '',
  '• Sem baixar app',
  '• Sem cadastro',
  '• Paga só na entrega',
  '',
  `Experimenta: ${SITE}/?convite`,
].join('\n');

/** Ícone do WhatsApp com o convite pronto: no computador abre o WhatsApp Web, no celular o app. */
export default function CompartilharApp({ className = '' }) {
  return (
    <a className={`compartilhar-app ${className}`} href={urlWhatsApp('', TEXTO)} target="_blank" rel="noreferrer"
       aria-label="Compartilhar o Butigás no WhatsApp" title="Compartilhar no WhatsApp">
      <IconeWhatsApp />
    </a>
  );
}
