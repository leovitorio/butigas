import { rpc } from './supabase.js';

// "Excluir meus dados": apaga no banco o que identifica o cliente e limpa este aparelho
export async function excluirMeusDados(sb) {
  const r = await rpc(sb, 'excluir_meus_dados');
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  try {
    ['butigas-cliente', 'butigas-aparelho'].forEach((k) => localStorage.removeItem(k));
    sessionStorage.removeItem('butigas-jaozinho-conversa');
  } catch { /* sem armazenamento */ }
  return r;
}
