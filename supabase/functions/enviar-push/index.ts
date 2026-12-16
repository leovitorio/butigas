// Chamado pelos gatilhos do banco (pg_net): pedido novo (type INSERT) ou aviso do sininho (type NOTIFICACAO).
// Pedido novo vai para os depósitos da região; aviso do sininho, para os aparelhos de quem o recebeu.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { json } from '../_shared/cors.ts';

webpush.setVapidDetails(
  Deno.env.get('VAPID_SUBJECT') ?? 'mailto:contato@butigas.com.br',
  Deno.env.get('VAPID_PUBLIC_KEY')!,
  Deno.env.get('VAPID_PRIVATE_KEY')!,
);

Deno.serve(async (req) => {
  const segredo = Deno.env.get('PUSH_WEBHOOK_SECRET');
  if (!segredo || req.headers.get('x-webhook-secret') !== segredo) return json({ erro: 'nao_autorizado' }, 401);

  const corpo = await req.json().catch(() => ({}));
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  // Monta a lista de envios: pedido novo para os depósitos da região, ou um aviso do sininho para quem o recebeu
  type Envio = { endpoint: string; p256dh: string; auth: string; payload: string; ttl: number };
  let envios: Envio[] = [];
  if (corpo?.type === 'NOTIFICACAO' && corpo.notificacao_id) {
    const { data, error } = await sb.rpc('push_da_notificacao', { p_notificacao_id: corpo.notificacao_id });
    if (error) return json({ erro: error.message }, 500);
    envios = (data ?? []).map((d: Record<string, string>) => ({
      endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, ttl: 3600,
      payload: JSON.stringify({ title: d.titulo, body: d.corpo || '', url: d.link || '/', tag: `aviso-${d.tipo}-${corpo.notificacao_id}` }),
    }));
  } else if (corpo?.type === 'INSERT' && corpo?.record?.id) {
    const pedidoId = corpo.record.id;
    const { data, error } = await sb.rpc('push_destinatarios', { p_pedido_id: pedidoId });
    if (error) return json({ erro: error.message }, 500);
    envios = (data ?? []).map((d: Record<string, string | number>) => ({
      endpoint: String(d.endpoint), p256dh: String(d.p256dh), auth: String(d.auth), ttl: 180,
      payload: JSON.stringify({
        title: 'Ó o gás! Novo pedido na sua região',
        body: `${d.descricao} · ${d.bairro} · ${String(d.distancia_km).replace('.', ',')} km. Você tem 3 minutos para ofertar.`,
        url: '/empresa',
        tag: `pedido-${pedidoId}`,
      }),
    }));
  } else {
    return json({ ignorado: true });
  }

  let enviados = 0;
  const expiradas: string[] = [];
  await Promise.all(envios.map(async (d) => {
    try {
      await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, d.payload, { TTL: d.ttl, urgency: 'high' });
      enviados++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) expiradas.push(d.endpoint);
    }
  }));

  if (expiradas.length) await sb.from('push_subscriptions').delete().in('endpoint', expiradas);
  return json({ enviados, removidas: expiradas.length });
});
