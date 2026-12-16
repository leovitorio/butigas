-- =====================================================================
-- Butigás · 30 · Aviso ao admin quando um depósito pede o código de acesso
-- Enquanto o envio pelo WhatsApp não é automático, o admin recebe no sininho e no
-- celular o nome do depósito que pediu, e toca para enviar. Também avisa quando o
-- mesmo número pede de novo (o pedido repetido reaproveita a linha da lista).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public._notif_otp() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_dep text; v_fone text;
begin
  if new.tipo = 'empresa_negado' then return null; end if; -- tem aviso próprio, com o motivo
  if tg_op = 'UPDATE' and not (new.tipo = 'empresa' and new.enviado_em is null
                               and new.criado_em is distinct from old.criado_em) then
    return null;
  end if;
  select r.nome || case when r.aguardando_validacao then ' (cadastro novo)' else '' end into v_dep
    from revenda_membros m join revendas r on r.id = m.revenda_id
   where m.telefone = new.telefone
   limit 1;
  v_fone := '(' || substr(new.telefone, 3, 2) || ') ' || substr(new.telefone, 5);
  perform public._notificar_admins('otp',
    case when v_dep is not null then 'Código pedido: ' || v_dep else 'Código aguardando envio' end,
    coalesce(v_dep || ' · ', '') || v_fone || ' está esperando o código de acesso. Toque para enviar pelo WhatsApp.',
    '/admin/otp');
  return null;
exception when others then
  raise warning 'notificação de OTP falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_otp on public.otp_pendentes;
create trigger notif_otp after insert or update of criado_em on public.otp_pendentes
  for each row execute function public._notif_otp();
revoke execute on function public._notif_otp() from public, anon, authenticated;
