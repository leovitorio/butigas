import { SITE_ABERTO } from '../lib/site.js';
import { urlWhatsApp } from '../lib/formatar.js';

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
      <svg viewBox="0 0 32 32" width="20" height="20" aria-hidden="true">
        <path fill="currentColor" d="M16.04 3C9 3 3.3 8.68 3.3 15.7c0 2.24.59 4.43 1.7 6.36L3.2 28.8l6.9-1.8a12.7 12.7 0 0 0 5.930 1.5h.01c7.03 0 12.74-5.69 12.74-12.7 0-3.4-1.33-6.59-3.74-8.99A12.66 12.66 0 0 0 16.04 3zm0 23.33h-.01c-1.9 0-3.77-.51-5.4-1.48l-.39-.23-4.1 1.07 1.1-3.99-.25-.41a10.5 10.5 0 0 1-1.62-5.6c0-5.830 4.76-10.57 10.62-10.57 2.83 0 5.5 1.1 7.5 3.1a10.5 10.5 0 0 1 3.11 7.48c0 5.830-4.76 10.57-10.56 10.57zm5.8-7.92c-.32-.16-1.88-.93-2.17-1.03-.29-.11-.5-.16-.72.16-.21.32-.82 1.03-1 1.24-.19.21-.37.24-.69.08-.32-.16-1.34-.49-2.56-1.57-.94-.84-1.58-1.88-1.77-2.2-.18-.32-.02-.49.14-.65.15-.14.32-.37.48-.56.16-.18.21-.32.32-.53.1-.21.05-.4-.03-.56-.08-.16-.72-1.73-.99-2.37-.26-.62-.52-.54-.72-.55h-.61c-.21 0-.56.08-.85.4-.29.32-1.12 1.090-1.12 2.66s1.15 3.090 1.31 3.3c.16.21 2.26 3.44 5.47 4.83.77.33 1.36.52 1.83.67.77.24 1.47.21 2.02.13.62-.09 1.88-.77 2.15-1.51.27-.74.27-1.38.19-1.51-.08-.13-.29-.21-.61-.37z" />
      </svg>
    </a>
  );
}
