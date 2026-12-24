import { PREFIXO, supabase } from './supabase.js';

// Contas de depósito abertas neste celular (dono, atendente, entregador por link…).
// Só uma fica ativa de cada vez no painel; as outras ficam guardadas para trocar com um toque,
// pelo menu de contas da página inicial. Trocar de conta não encerra a outra no servidor.
const CHAVE = `${PREFIXO}empresa-contas`;
const CHAVE_ADMIN = `${PREFIXO}admin`;

function ler() {
  try { const l = JSON.parse(localStorage.getItem(CHAVE) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; }
}
function gravar(lista) {
  try { localStorage.setItem(CHAVE, JSON.stringify(lista)); } catch { /* sem armazenamento: o menu só não lembra */ }
}

/** Contas guardadas, da usada por último para a mais antiga. */
export function listarContas() {
  return ler().sort((a, b) => (b.usada_em || 0) - (a.usada_em || 0));
}

/** O admin está logado neste celular? (a sessão do admin fica guardada à parte) */
export function temAdminNoAparelho() {
  try { return Boolean(localStorage.getItem(CHAVE_ADMIN)); } catch { return false; }
}

/** Guarda (ou atualiza) a conta da sessão. perfil: o do painel, para os nomes do menu. */
export function guardarConta(sessao, perfil) {
  if (!sessao?.user?.id || !sessao.refresh_token) return;
  const lista = ler();
  const atual = lista.find((c) => c.uid === sessao.user.id) || { uid: sessao.user.id };
  const nova = {
    ...atual,
    access_token: sessao.access_token,
    refresh_token: sessao.refresh_token,
    usada_em: Date.now(),
    ...(perfil ? { deposito: perfil.revenda?.nome || atual.deposito, papel: perfil.papel, nome: perfil.nome || null } : {}),
  };
  gravar([...lista.filter((c) => c.uid !== nova.uid), nova]);
}

/** Atualiza só as chaves da conta (o Supabase troca a chave de renovação a cada renovação). */
export function atualizarChaves(sessao) {
  if (!sessao?.user?.id || !sessao.refresh_token) return;
  const lista = ler();
  const c = lista.find((x) => x.uid === sessao.user.id);
  if (!c) return;
  c.access_token = sessao.access_token;
  c.refresh_token = sessao.refresh_token;
  gravar(lista);
}

export function removerConta(uid) {
  gravar(ler().filter((c) => c.uid !== uid));
}

/** Deixa a conta uid ativa no painel do depósito. Devolve true se conseguiu (se não, ela sai da lista). */
export async function ativarConta(uid) {
  const sb = supabase('empresa');
  const { data: { session } } = await sb.auth.getSession();
  if (session?.user?.id === uid) return true;
  if (session) atualizarChaves(session); // a que estava aberta fica guardada com as chaves de agora
  const alvo = ler().find((c) => c.uid === uid);
  if (!alvo) return false;
  const { data, error } = await sb.auth.setSession({ access_token: alvo.access_token, refresh_token: alvo.refresh_token });
  if (error || !data?.session) { removerConta(uid); return false; }
  guardarConta(data.session);
  return true;
}

/** Nome e descrição de uma conta no menu. */
export function rotuloConta(c) {
  const papel = { dono: 'Dono', atendente: 'Atendente', entregador: 'Entregador' }[c.papel] || 'Depósito';
  if (c.papel === 'dono' || !c.nome) return { titulo: c.deposito || 'Depósito', detalhe: papel };
  return { titulo: c.nome, detalhe: `${papel} · ${c.deposito || 'depósito'}` };
}
