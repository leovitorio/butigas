// Ações abertas a visitantes que um robô poderia usar para encher o sistema: cadastrar depósito
// e pedir código de acesso. Confere a verificação anti-robô (Cloudflare Turnstile) e só então
// chama o banco. No banco, essas funções não aceitam mais chamada direta de visitante.
// Publicar com --no-verify-jwt (quem chama ainda não tem login).
// Secret: TURNSTILE_SECRET (chave secreta do Turnstile). Sem ele, a verificação fica desligada.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { cors, json } from '../_shared/cors.ts';

const ACOES = new Set(['cadastrar_deposito', 'pedir_codigo_empresa']);

async function humano(token: string | undefined, ip: string | null) {
  const segredo = Deno.env.get('TURNSTILE_SECRET');
  if (!segredo) return true; // ainda não configurado: não bloqueia ninguém
  if (!token) return false;
  const corpo = new FormData();
  corpo.append('secret', segredo);
  corpo.append('response', token);
  if (ip) corpo.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: corpo });
  const d = await r.json().catch(() => ({}));
  return d?.success === true;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ ok: false, erro: 'metodo_invalido' }, 405);
  const corpo = await req.json().catch(() => ({}));
  const { acao, params, token } = corpo ?? {};
  if (!ACOES.has(acao) || typeof params !== 'object' || params === null) return json({ ok: false, erro: 'acao_invalida' });

  const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
  if (!(await humano(token, ip))) return json({ ok: false, erro: 'captcha_invalido' });

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data, error } = await sb.rpc(acao, params);
  // Erros de regra (telefone inválido, muitas tentativas...) voltam com o código, como numa RPC
  if (error) return json({ ok: false, erro: error.message });
  return json({ ok: true, dados: data });
});
