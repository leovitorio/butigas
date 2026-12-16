// Gera (ou reaproveita) o Pix de uma fatura fechada no Mercado Pago.
// Quem pede precisa ser o dono da revenda: a RPC fatura_para_pix confere com o JWT dele.
// Secrets: MERCADOPAGO_ACCESS_TOKEN (obrigatório) e MERCADOPAGO_EMAIL_PAGADOR (opcional).
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { cors, json } from '../_shared/cors.ts';

const VALIDADE_H = 24; // o Pix vale por 24 horas; depois, é só gerar outro
const SOBRA_MIN = 10; // Pix que vence em menos de 10 minutos não é reaproveitado

// "2026-12-17T10:30:00.000-03:00": formato de data que o Mercado Pago aceita
function dataMercadoPago(d: Date) {
  const brt = new Date(d.getTime() - 3 * 3600 * 1000);
  return brt.toISOString().replace('Z', '-03:00');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const auth = req.headers.get('Authorization');
  if (!auth) return json({ ok: false, erro: 'nao_autenticado' }, 401);
  const token = Deno.env.get('MERCADOPAGO_ACCESS_TOKEN');
  if (!token) return json({ ok: false, erro: 'pix_nao_configurado' });

  let faturaId: string | undefined;
  try { faturaId = (await req.json()).fatura_id; } catch { /* corpo inválido */ }
  if (!faturaId) return json({ ok: false, erro: 'fatura_inexistente' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const comoUsuario = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });
  const { data: f, error } = await comoUsuario.rpc('fatura_para_pix', { p_fatura_id: faturaId });
  if (error) return json({ ok: false, erro: error.message });

  const resposta = (x: { pix_copia_cola: string; pix_qr: string; pix_expira_em: string }) =>
    json({ ok: true, valor: f.valor_total, copia_cola: x.pix_copia_cola, qr: x.pix_qr, expira_em: x.pix_expira_em });

  // Já tem um Pix valendo: usa o mesmo (pagar duas cobranças diferentes seria confuso)
  if (f.pix_id && f.pix_copia_cola && new Date(f.pix_expira_em).getTime() > Date.now() + SOBRA_MIN * 60000) return resposta(f);

  const expira = new Date(Date.now() + VALIDADE_H * 3600 * 1000);
  const mp = await fetch('https://api.mercadopago.com/v1/payments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({
      transaction_amount: Number(f.valor_total),
      description: `Butigás · fatura de ${f.periodo_inicio} a ${f.periodo_fim}`,
      payment_method_id: 'pix',
      external_reference: f.id,
      notification_url: `${url}/functions/v1/webhook-mercadopago`,
      date_of_expiration: dataMercadoPago(expira),
      payer: { email: Deno.env.get('MERCADOPAGO_EMAIL_PAGADOR') || `revenda-${String(f.id).slice(0, 8)}@butigas.com.br` },
    }),
  });
  const pag = await mp.json().catch(() => null);
  const dados = pag?.point_of_interaction?.transaction_data;
  if (!mp.ok || !dados?.qr_code) {
    console.error('Mercado Pago recusou o Pix', mp.status, JSON.stringify(pag)?.slice(0, 500));
    return json({ ok: false, erro: 'pix_falhou' });
  }

  const novo = { pix_copia_cola: dados.qr_code, pix_qr: dados.qr_code_base64, pix_expira_em: pag.date_of_expiration || expira.toISOString() };
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { error: e2 } = await admin.rpc('_salvar_pix_fatura', {
    p_fatura_id: f.id, p_pix_id: String(pag.id), p_copia_cola: novo.pix_copia_cola, p_qr: novo.pix_qr, p_expira_em: novo.pix_expira_em,
  });
  if (e2) { console.error('não salvou o Pix', e2.message); return json({ ok: false, erro: 'pix_falhou' }); }
  return resposta(novo);
});
