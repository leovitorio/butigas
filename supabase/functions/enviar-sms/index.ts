// Envia um SMS pela Comtele. Só o próprio sistema chama (cabeçalho x-webhook-secret = PUSH_WEBHOOK_SECRET).
// Secret: COMTELE_API_KEY. Rota opcional: COMTELE_ROTA (número da rota da conta; padrão 17).
// Tenta a API atual (GatewayV4); se a chave for da API antiga, usa o formato antigo.
// Publicar com --no-verify-jwt.
import { json } from '../_shared/cors.ts';

const soDigitos = (s: string) => String(s ?? '').replace(/\D/g, '');

async function gatewayV4(chave: string, numero: string, mensagem: string) {
  const r = await fetch('https://api.comtele.com.br/messages/sms/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': chave },
    body: JSON.stringify({
      receivers: [Number(numero)], contactGroups: [], message: mensagem,
      route: Number(Deno.env.get('COMTELE_ROTA') ?? 17), tag: 'butigas-codigo', custom: '', scheduleDate: null,
    }),
  });
  const corpo = await r.text();
  let d: Record<string, unknown> = {};
  try { d = JSON.parse(corpo); } catch { /* corpo sem JSON */ }
  return { ok: r.ok && d.hasError === false, status: r.status, resposta: corpo.slice(0, 400) };
}

async function apiAntiga(chave: string, numero: string, mensagem: string) {
  const r = await fetch('https://sms.comtele.com.br/api/v2/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'auth-key': chave },
    body: JSON.stringify({ Sender: 'Butigas', Receivers: numero.replace(/^55/, ''), Content: mensagem }),
  });
  const corpo = await r.text();
  let d: Record<string, unknown> = {};
  try { d = JSON.parse(corpo); } catch { /* corpo sem JSON */ }
  return { ok: r.ok && d.Success !== false, status: r.status, resposta: corpo.slice(0, 400) };
}

Deno.serve(async (req) => {
  const segredo = Deno.env.get('PUSH_WEBHOOK_SECRET');
  if (!segredo || req.headers.get('x-webhook-secret') !== segredo) return json({ erro: 'nao_autorizado' }, 401);
  const chave = Deno.env.get('COMTELE_API_KEY');
  if (!chave) return json({ ok: false, erro: 'sem_chave' });
  const { telefone, mensagem } = await req.json().catch(() => ({}));
  let numero = soDigitos(telefone);
  if (numero.length === 10 || numero.length === 11) numero = '55' + numero;
  if (!/^55\d{10,11}$/.test(numero) || !mensagem) return json({ ok: false, erro: 'dados_invalidos' });

  const v4 = await gatewayV4(chave, numero, String(mensagem).slice(0, 160));
  if (v4.ok) return json({ ok: true, via: 'gateway_v4', v4 });
  const antiga = await apiAntiga(chave, numero, String(mensagem).slice(0, 160));
  return json({ ok: antiga.ok, via: antiga.ok ? 'api_antiga' : null, v4, antiga });
});
