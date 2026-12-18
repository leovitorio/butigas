-- =====================================================================
-- Butigás · 42 · Código de acesso do depósito por SMS (Comtele)
-- Quando um código de depósito é criado (Receber código ou cadastro), o banco chama a
-- função enviar-sms na hora. Se a Comtele aceitar, o código fica marcado como enviado
-- por SMS; se não, continua pendente na tela Códigos para o admin mandar pelo WhatsApp.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.otp_pendentes add column if not exists enviado_via text;

-- O número precisa existir no banco: membro ativo de um depósito (dono, atendente ou entregador)
-- ou empresa da lista de prospecção que não pediu para ficar de fora
create or replace function public._contato_cadastrado(p_tel text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from revenda_membros m join revendas r on r.id = m.revenda_id
                  where m.telefone = p_tel and m.ativo and r.excluida_em is null)
      or exists (select 1 from prospects p
                  where p.revenda_id is null and p.status_prospeccao <> 'descartado'
                    and public._tel_curto(coalesce(nullif(p.telefone1, ''), p.telefone2)) = public._tel_curto(p_tel))
$$;

-- A função enviar-sms pede aqui o telefone e o código: só sai se o código ainda está pendente,
-- é de acesso de depósito e o número existe no banco
create or replace function public.otp_para_sms(p_id uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('telefone', o.telefone, 'codigo', o.codigo)
    from otp_pendentes o
   where o.id = p_id and o.tipo = 'empresa' and o.enviado_em is null and coalesce(o.codigo, '') <> ''
     and public._contato_cadastrado(o.telefone)
$$;

-- Chama a função enviar-sms (o endereço é o mesmo do enviar-push, trocando o nome)
create or replace function public._sms_codigo() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  if new.tipo is distinct from 'empresa' or new.enviado_em is not null or coalesce(new.codigo, '') = '' then return null; end if;
  if not public._contato_cadastrado(new.telefone) then return null; end if;  -- número fora do banco: nada de SMS
  if tg_op = 'UPDATE' and new.criado_em is not distinct from old.criado_em then return null; end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    return null;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'butigas_push_url'),
                    max(decrypted_secret) filter (where name = 'butigas_push_segredo')
               from vault.decrypted_secrets where name in ('butigas_push_url', 'butigas_push_segredo')$q$
    into v_url, v_seg;
  if v_url is null or v_seg is null then return null; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 8000)'
    using replace(v_url, '/enviar-push', '/enviar-sms'),
          jsonb_build_object('otp_id', new.id),
          jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
  return null;
exception when others then
  raise warning 'sms do código falhou: %', sqlerrm;  -- o código continua pendente para o admin
  return null;
end $$;

drop trigger if exists sms_codigo on public.otp_pendentes;
create trigger sms_codigo after insert or update of criado_em on public.otp_pendentes
  for each row execute function public._sms_codigo();

-- A função enviar-sms marca o código como enviado quando a Comtele aceita
create or replace function public.marcar_otp_sms(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update otp_pendentes set enviado_em = now(), enviado_via = 'sms' where id = p_id and enviado_em is null
$$;

-- Aviso ao admin: o código vai por SMS; o WhatsApp fica de reserva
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
    coalesce(v_dep || ' · ', '') || v_fone || ' pediu o código de acesso. Ele vai por SMS automaticamente; se não chegar, toque para enviar pelo WhatsApp.',
    '/admin/otp');
  return null;
exception when others then
  raise warning 'notificação de OTP falhou: %', sqlerrm;
  return null;
end $$;

revoke execute on function public._sms_codigo(), public.marcar_otp_sms(uuid), public._notif_otp(),
  public._contato_cadastrado(text), public.otp_para_sms(uuid) from public, anon, authenticated;
grant execute on function public.marcar_otp_sms(uuid), public.otp_para_sms(uuid) to service_role;
