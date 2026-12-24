import { rpc, PREFIXO } from './supabase.js';

// "Excluir meus dados": apaga no banco o que identifica o cliente e limpa este aparelho.
// Com pedido em andamento (parcial), só os pedidos fechados são apagados: a conta e o endereço ficam.
export async function excluirMeusDados(sb) {
  const r = await rpc(sb, 'excluir_meus_dados');
  if (r?.parcial) return r;
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  try {
    [`${PREFIXO}cliente`, 'butigas-aparelho'].forEach((k) => localStorage.removeItem(k));
    sessionStorage.removeItem('butigas-jaozinho-conversa');
  } catch { /* sem armazenamento */ }
  return r;
}
