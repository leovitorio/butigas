// Send SMS Hook do Supabase Auth.
// OTP_MODO=manual   (fase 1): grava o código em otp_pendentes; o admin envia pelo WhatsApp.
// OTP_MODO=whatsapp (fase 2): envia pela WhatsApp Cloud API com um modelo de autenticação.
import { Webhook } from 'https://esm.sh/standardwebhooks@1.0.0';
import { createClient } from 'jsr:@supabase/supabase-js@2';

const erro = (http_code: number, message: string) =>
  new Response(JSON.stringify({ error: { http_code, message } }), {
    status: http_code, headers: { 'Content-Type': 'application/json' },
  });

async function enviarWhatsApp(telefone: string, codigo: string) {
  const token = Deno.env.get('WHATSAPP_TOKEN');
  const numeroId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');
  const modelo = Deno.env.get('WHATSAPP_TEMPLATE') ?? 'codigo_butigas';
  if (!token || !numeroId) throw new Error('WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID não configurados');
  const r = await fetch(`https://graph.facebook.com/v21.0/${numeroId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: telefone,
      type: 'template',
      template: {
        name: modelo,
        language: { code: 'pt_BR' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: codigo }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: codigo }] },
        ],
      },
    }),
  });
  if (!r.ok) throw new Error(`WhatsApp respondeu ${r.status}: ${await r.text()}`);
}

Deno.serve(async (req) => {
  const corpo = await req.text();
  let dados: { user: Record<string, string>; sms: { otp: string; sms_type?: string; phone?: string } };
  try {
    const segredo = (Deno.env.get('SEND_SMS_HOOK_SECRETS') ?? '').replace('v1,whsec_', '');
    dados = new Webhook(segredo).verify(corpo, Object.fromEntries(req.headers)) as typeof dados;
  } catch {
    return erro(401, 'Assinatura do hook inválida');
  }

  const telefone = String(dados.sms?.phone || dados.user?.new_phone || dados.user?.phone || '').replace(/\D/g, '');
  const codigo = dados.sms?.otp;
  if (!telefone || !codigo) return erro(400, 'Telefone ou código ausente');

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  // Rate limit e registro (o admin vê os códigos no modo manual)
  const { data: reg, error } = await sb.rpc('registrar_otp', {
    p_telefone: telefone, p_codigo: codigo, p_tipo: dados.sms?.sms_type ?? null,
  });
  if (error) return erro(500, `Falha ao registrar o código: ${error.message}`);
  if (!reg?.ok) return erro(429, 'Muitos códigos pedidos para este número. Aguarde alguns minutos.');

  if ((Deno.env.get('OTP_MODO') ?? 'manual') === 'whatsapp') {
    try {
      await enviarWhatsApp(telefone, codigo);
      await sb.from('otp_pendentes').update({ enviado_em: new Date().toISOString() })
        .eq('telefone', telefone).eq('codigo', codigo).is('enviado_em', null);
    } catch (e) {
      return erro(500, `Falha no envio pelo WhatsApp: ${(e as Error).message}`);
    }
  }

  return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
});
