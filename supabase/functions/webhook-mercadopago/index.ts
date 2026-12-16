// Aviso do Mercado Pago de que um pagamento mudou. Não confia no aviso: consulta o pagamento
// na API e só marca a fatura como paga se ele estiver aprovado, for o Pix dela e tiver o valor certo.
// Publicar com --no-verify-jwt (quem chama é o Mercado Pago).
// Secrets: MERCADOPAGO_ACCESS_TOKEN e, recomendado, MERCADOPAGO_WEBHOOK_SECRET (assinatura secreta do painel).
import { createClient } from 'jsr:@supabase/supabase-js@2';

const ok = (corpo: unknown = { ok: true }, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });

async function hmacHex(segredo: string, texto: string) {
  const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const assinatura = await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(texto));
  return [...new Uint8Array(assinatura)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Assinatura x-signature do Mercado Pago: "ts=...,v1=..." sobre "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
async function assinaturaValida(req: Request, dataId: string) {
  const segredo = Deno.env.get('MERCADOPAGO_WEBHOOK_SECRET');
  // Sem segredo ou sem assinatura (avisos pelo notification_url), vale a conferência na API, logo abaixo:
  // um aviso falso não paga nada, porque o pagamento precisa existir, estar aprovado e ser o Pix da fatura.
  if (!segredo || !req.headers.get('x-signature')) return true;
  const partes = Object.fromEntries((req.headers.get('x-signature') || '').split(',').map((p) => p.trim().split('=')));
  if (!partes.ts || !partes.v1) return false;
  const manifesto = `id:${dataId.toLowerCase()};request-id:${req.headers.get('x-request-id') || ''};ts:${partes.ts};`;
  return (await hmacHex(segredo, manifesto)) === partes.v1;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return ok();
  const busca = new URL(req.url).searchParams;
  const corpo = await req.json().catch(() => ({}));
  const tipo = corpo.type || corpo.topic || busca.get('type') || busca.get('topic');
  const dataId = String(corpo.data?.id || busca.get('data.id') || busca.get('id') || '');
  if (tipo !== 'payment' || !/^\d+$/.test(dataId)) return ok({ ok: true, ignorado: true });
  if (!(await assinaturaValida(req, dataId))) {
    console.error('assinatura do aviso não confere: confira o MERCADOPAGO_WEBHOOK_SECRET');
    return ok({ ok: false, erro: 'assinatura_invalida' }, 401);
  }

  const token = Deno.env.get('MERCADOPAGO_ACCESS_TOKEN');
  if (!token) return ok({ ok: false, erro: 'pix_nao_configurado' }, 500);
  const r = await fetch(`https://api.mercadopago.com/v1/payments/${dataId}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) {
    console.error('consulta ao Mercado Pago', r.status, 'pagamento', dataId);
    // Pagamento que não existe (como o da notificação simulada do painel) ou token recusado: não há o que fazer,
    // responde 200 para o aviso não ficar voltando. Só falha temporária do Mercado Pago pede nova tentativa.
    if (r.status >= 500) return ok({ ok: false, erro: 'mercadopago_fora' }, 502);
    return ok({ ok: true, ignorado: true, motivo: r.status === 404 ? 'pagamento_nao_encontrado' : 'consulta_recusada' });
  }
  const pag = await r.json();
  if (pag.status !== 'approved' || !pag.external_reference) return ok({ ok: true, status: pag.status });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data, error } = await admin.rpc('_confirmar_pix_fatura', {
    p_fatura_id: pag.external_reference, p_pix_id: String(pag.id), p_valor: pag.transaction_amount,
  });
  if (error) { console.error('falhou ao confirmar', error.message); return ok({ ok: false }, 500); }
  return ok(data);
});
