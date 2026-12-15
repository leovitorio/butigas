// Chamado pelo Database Webhook (INSERT em public.pedidos).
// Envia Web Push "Ó o gás! Novo pedido na sua região" aos membros das revendas no raio.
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
  const pedidoId = corpo?.record?.id;
  if (corpo?.type !== 'INSERT' || !pedidoId) return json({ ignorado: true });

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const { data: destinos, error } = await sb.rpc('push_destinatarios', { p_pedido_id: pedidoId });
  if (error) return json({ erro: error.message }, 500);

  let enviados = 0;
  const expiradas: string[] = [];
  await Promise.all((destinos ?? []).map(async (d: Record<string, string | number>) => {
    const payload = JSON.stringify({
      title: 'Ó o gás! Novo pedido na sua região',
      body: `${d.descricao} · ${d.bairro} · ${String(d.distancia_km).replace('.', ',')} km. Você tem 3 minutos para ofertar.`,
      url: '/empresa',
      tag: `pedido-${pedidoId}`,
    });
    try {
      await webpush.sendNotification(
        { endpoint: String(d.endpoint), keys: { p256dh: String(d.p256dh), auth: String(d.auth) } },
        payload, { TTL: 180, urgency: 'high' },
      );
      enviados++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) expiradas.push(String(d.endpoint));
    }
  }));

  if (expiradas.length) await sb.from('push_subscriptions').delete().in('endpoint', expiradas);
  return json({ enviados, removidas: expiradas.length });
});
