// Envia um SMS pela Comtele.
// Código do cliente: recebe só { codigo_cliente_id }, do mesmo jeito.
// Aviso a depósito não ativado: recebe só { aviso_sms_id }; telefone e texto vêm de aviso_sms_para_envio,
// que cancela se o depósito já ativou ou pediu para parar. Depois marca enviado ou erro.
// Código de acesso: recebe só { otp_id }; telefone e código vêm do banco (otp_para_sms), que só
// devolve se o número estiver cadastrado e o código ainda pendente. Depois marca como enviado. Só o próprio sistema chama (cabeçalho x-webhook-secret = PUSH_WEBHOOK_SECRET).
// Secret: COMTELE_API_KEY. Rota opcional: COMTELE_ROTA (número da rota da conta; padrão 17).
// Tenta a API atual (GatewayV4); se a chave for da API antiga, usa o formato antigo.
// Publicar com --no-verify-jwt.
import { json } from '../_shared/cors.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';

const soDigitos = (s: string) => String(s ?? '').replace(/\D/g, '');

async function gatewayV4(chave: string, numero: string, mensagem: string, tag: string) {
  const r = await fetch('https://api.comtele.com.br/messages/sms/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': chave },
    body: JSON.stringify({
      receivers: [Number(numero)], contactGroups: [], message: mensagem,
      route: Number(Deno.env.get('COMTELE_ROTA') ?? 17), tag, custom: '', scheduleDate: null,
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
  const corpo = await req.json().catch(() => ({}));
  let { telefone, mensagem } = corpo;
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  if (corpo.otp_id) {
    // Confere no banco antes de mandar: número cadastrado e código pendente
    const { data, error } = await sb.rpc('otp_para_sms', { p_id: corpo.otp_id });
    if (error) return json({ ok: false, erro: 'banco', detalhe: error.message });
    if (!data) return json({ ok: false, erro: 'nao_cadastrado_ou_ja_enviado' });
    telefone = data.telefone;
    mensagem = `Butigas: seu codigo de acesso e ${data.codigo}. Vale ate voce pedir outro. Nao compartilhe com ninguem.`;
  }
  if (corpo.codigo_admin_id) {
    // Segunda etapa do acesso ao painel admin
    const { data, error } = await sb.rpc('codigo_admin_para_sms', { p_id: corpo.codigo_admin_id });
    if (error) return json({ ok: false, erro: 'banco', detalhe: error.message });
    if (!data) return json({ ok: false, erro: 'vencido_ou_ja_enviado' });
    telefone = data.telefone;
    mensagem = `Butigas ADMIN: seu codigo de acesso e ${data.codigo}. Se nao foi voce, troque sua senha agora.`;
  }
  if (corpo.codigo_cliente_id) {
    // Confirmação do celular do cliente no primeiro pedido
    const { data, error } = await sb.rpc('codigo_cliente_para_sms', { p_id: corpo.codigo_cliente_id });
    if (error) return json({ ok: false, erro: 'banco', detalhe: error.message });
    if (!data) return json({ ok: false, erro: 'vencido_ou_ja_enviado' });
    telefone = data.telefone;
    mensagem = `Butigas: seu codigo para confirmar o pedido e ${data.codigo}. Nao compartilhe com ninguem.`;
  }
  if (corpo.aviso_sms_id) {
    // Aviso a depósito com cadastro não ativado: há pedidos na região dele
    const { data, error } = await sb.rpc('aviso_sms_para_envio', { p_id: corpo.aviso_sms_id });
    if (error) return json({ ok: false, erro: 'banco', detalhe: error.message });
    if (!data) return json({ ok: false, erro: 'cancelado_ou_ja_enviado' });
    telefone = data.telefone;
    mensagem = data.mensagem;
  }
  let numero = soDigitos(telefone);
  if (numero.length === 10 || numero.length === 11) numero = '55' + numero;
  if (!/^55\d{10,11}$/.test(numero) || !mensagem) {
    if (corpo.aviso_sms_id) await sb.rpc('marcar_aviso_sms', { p_id: corpo.aviso_sms_id, p_ok: false });
    return json({ ok: false, erro: 'dados_invalidos' });
  }

  const tag = corpo.aviso_sms_id ? 'butigas-aviso' : 'butigas-codigo';
  const v4 = await gatewayV4(chave, numero, String(mensagem).slice(0, 160), tag);
  const antiga = v4.ok ? null : await apiAntiga(chave, numero, String(mensagem).slice(0, 160));
  const ok = v4.ok || !!antiga?.ok;
  if (ok && corpo.otp_id) await sb.rpc('marcar_otp_sms', { p_id: corpo.otp_id });
  if (ok && corpo.codigo_admin_id) await sb.rpc('marcar_codigo_admin_sms', { p_id: corpo.codigo_admin_id });
  if (ok && corpo.codigo_cliente_id) await sb.rpc('marcar_codigo_cliente_sms', { p_id: corpo.codigo_cliente_id });
  if (corpo.aviso_sms_id) await sb.rpc('marcar_aviso_sms', { p_id: corpo.aviso_sms_id, p_ok: ok });
  return json({ ok, via: v4.ok ? 'gateway_v4' : antiga?.ok ? 'api_antiga' : null, v4, antiga });
});
