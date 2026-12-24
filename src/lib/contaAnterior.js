import { PREFIXO } from './supabase.js';

// Conta do painel que estava aberta quando alguém abriu um link de atendente/entregador no mesmo celular
// (ex.: o dono testando o link). Ao sair do link, o painel volta para essa conta, sem pedir código de novo.
const CHAVE = `${PREFIXO}empresa-anterior`;
const ehContaDeLink = (email) => /@empresa\.butigas\.invalid$/.test(email || '');

/** Guarda a sessão aberta antes de entrar pelo link. Indo de um link para outro, a primeira conta guardada continua. */
export function guardarContaAnterior(sessao, emailDoLink) {
  try {
    if (!sessao?.refresh_token || sessao.user?.email === emailDoLink) return;
    if (ehContaDeLink(sessao.user?.email) && localStorage.getItem(CHAVE)) return;
    localStorage.setItem(CHAVE, JSON.stringify({ access_token: sessao.access_token, refresh_token: sessao.refresh_token }));
  } catch { /* sem armazenamento: só não volta sozinho */ }
}

export function temContaAnterior() {
  try { return Boolean(localStorage.getItem(CHAVE)); } catch { return false; }
}

export function esquecerContaAnterior() {
  try { localStorage.removeItem(CHAVE); } catch { /* nada */ }
}

/** Reabre a conta guardada. Devolve true se conseguiu. */
export async function voltarContaAnterior(sb) {
  let salva = null;
  try { salva = JSON.parse(localStorage.getItem(CHAVE) || 'null'); } catch { salva = null; }
  esquecerContaAnterior();
  if (!salva?.refresh_token) return false;
  const { data, error } = await sb.auth.setSession(salva);
  return !error && Boolean(data?.session);
}
