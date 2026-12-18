// Verificação anti-robô (Cloudflare Turnstile). Quase sempre invisível: só mostra o quadradinho
// para marcar quando desconfia de robô. Sem a chave pública configurada, fica desligada
// (o app funciona igual) — ver VITE_TURNSTILE_SITE_KEY.
const CHAVE = import.meta.env.VITE_TURNSTILE_SITE_KEY;
export const captchaLigado = () => Boolean(CHAVE);

let carregando = null;
function carregar() {
  if (window.turnstile) return Promise.resolve();
  carregando ||= new Promise((ok, falhou) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => ok();
    s.onerror = () => { carregando = null; falhou(new Error('Não foi possível carregar a verificação de segurança. Confira a internet e tente de novo.')); };
    document.head.appendChild(s);
  });
  return carregando;
}

/** Um token novo a cada uso (o Cloudflare aceita cada token uma vez só). Sem chave: undefined. */
export async function tokenCaptcha() {
  if (!CHAVE) return undefined;
  await carregar();
  return new Promise((ok, falhou) => {
    const caixa = document.createElement('div');
    caixa.className = 'captcha-caixa';
    document.body.appendChild(caixa);
    let id = null;
    const fim = () => setTimeout(() => { try { if (id != null) window.turnstile.remove(id); } catch { /* já saiu */ } caixa.remove(); }, 0);
    id = window.turnstile.render(caixa, {
      sitekey: CHAVE,
      language: 'pt-br',
      appearance: 'interaction-only', // aparece só se precisar que a pessoa marque
      callback: (t) => { ok(t); fim(); },
      'error-callback': () => { falhou(new Error('A verificação de segurança não passou. Tente de novo.')); fim(); },
      'timeout-callback': () => { falhou(new Error('A verificação de segurança demorou demais. Tente de novo.')); fim(); },
    });
  });
}
