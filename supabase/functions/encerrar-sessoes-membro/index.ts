// Desativa um membro (dono da revenda ou admin) e encerra todas as sessões dele.
// A permissão é validada pela RPC desativar_membro, chamada com o JWT de quem pediu.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { cors, json } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const auth = req.headers.get('Authorization');
  if (!auth) return json({ ok: false, erro: 'nao_autenticado' }, 401);

  let membroId: string | undefined;
  try { membroId = (await req.json()).membro_id; } catch { /* corpo inválido */ }
  if (!membroId) return json({ ok: false, erro: 'membro_inexistente' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const comoUsuario = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });
  const { data: userId, error } = await comoUsuario.rpc('desativar_membro', { p_membro_id: membroId });
  if (error) return json({ ok: false, erro: error.message });

  // Sessões e refresh tokens apagados: o aparelho não consegue renovar o acesso.
  // (auth.admin.signOut exige o JWT do próprio usuário; por isso apagamos pelo user_id.)
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: sessoes, error: e2 } = await admin.rpc('_encerrar_sessoes', { p_user_id: userId });
  if (e2) return json({ ok: false, erro: `Membro desativado, mas falhou ao encerrar sessões: ${e2.message}` });

  return json({ ok: true, sessoes_encerradas: sessoes });
});
