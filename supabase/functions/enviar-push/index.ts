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
    // Pedido para aceitar: vai com o prazo, para sumir da tela (e nem ser entregue) depois que ele acaba
    let ate: number | undefined;
    if ((data ?? [])[0]?.tipo === 'pedido_para_aceitar') {
      const [{ data: n }, { data: c }] = await Promise.all([
        sb.from('notificacoes').select('criado_em').eq('id', corpo.notificacao_id).maybeSingle(),
        sb.from('config').select('valor').eq('chave', 'prazo_aceite_seg').maybeSingle(),
      ]);
      ate = (n ? Date.parse(n.criado_em) : Date.now()) + (Number(c?.valor) || 120) * 1000;
    }
    const ttl = ate ? Math.max(Math.round((ate - Date.now()) / 1000), 5) : 3600;
    envios = (data ?? []).map((d: Record<string, string>) => ({
      endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, ttl,
      payload: JSON.stringify({ ate, title: d.titulo, body: d.corpo || '', url: d.link || '/', tag: `aviso-${d.tipo}-${corpo.notificacao_id}` }),
    }));
  } else if (corpo?.type === 'INSERT' && corpo?.record?.id) {
    const pedidoId = corpo.record.id;
    // raio_de > 0: a busca se ampliou; avisa só os depósitos do anel novo
    const { data, error } = await sb.rpc('push_destinatarios', { p_pedido_id: pedidoId, p_raio_de: Number(corpo.record.raio_de) || 0 });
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
  const falhas: { servico: string; status: number | string }[] = [];
  await Promise.all(envios.map(async (d) => {
    try {
      await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, d.payload, { TTL: d.ttl, urgency: 'high' });
      enviados++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode ?? 'erro';
      falhas.push({ servico: new URL(d.endpoint).hostname, status });
      // 404/410: inscrição vencida; 403: feita com outra chave (não volta a funcionar)
      if (status === 403 || status === 404 || status === 410) expiradas.push(d.endpoint);
      else console.error('push falhou', status, (e as Error).message);
    }
  }));

  let removidas = 0;
  if (expiradas.length) {
    const { data, error } = await sb.rpc('_remover_pushes', { p_endpoints: [...new Set(expiradas)] });
    if (error) console.error('não removeu as inscrições vencidas', error.message); else removidas = data ?? 0;
  }
  return json({ enviados, removidas, falhas });
});
