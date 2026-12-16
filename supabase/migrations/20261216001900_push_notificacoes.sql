-- =====================================================================
-- Butigás · 19 · Avisos do sininho também no celular (com o app fechado)
-- Cada notificação nova (cliente: pedido confirmado, saiu, chegou, entregue,
-- cancelado, expirado; depósito e admin: os avisos deles) vai para os
-- aparelhos que ativaram as notificações. O "pedido novo na região" dos
-- depósitos já tem push próprio (migration 18) e não é repetido aqui.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Um mesmo aparelho pode ter as notificações do cliente e do depósito (contas diferentes)
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'push_subscriptions_endpoint_key') then
    alter table public.push_subscriptions drop constraint push_subscriptions_endpoint_key;
  end if;
end $$;
create unique index if not exists push_subscriptions_usuario_endpoint on public.push_subscriptions (user_id, endpoint);

create or replace function public.salvar_push(p_endpoint text, p_p256dh text, p_auth text)
returns json language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' then raise exception 'push_invalido'; end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (user_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth;
  return json_build_object('ok', true);
end $$;

-- Chama a Edge Function enviar-push pelo pg_net (endereço e segredo no Vault). Nunca atrapalha quem chamou.
create or replace function public._chamar_push(p_corpo jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    return;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'butigas_push_url'),
                    max(decrypted_secret) filter (where name = 'butigas_push_segredo')
               from vault.decrypted_secrets where name in ('butigas_push_url', 'butigas_push_segredo')$q$
    into v_url, v_seg;
  if v_url is null or v_seg is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
    using v_url, p_corpo, jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
exception when others then
  raise warning 'push falhou: %', sqlerrm;
end $$;

create or replace function public._push_pedido_novo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._chamar_push(jsonb_build_object('type', 'INSERT', 'table', 'pedidos', 'record', jsonb_build_object('id', new.id)));
  return null;
end $$;

create or replace function public._push_notificacao() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo <> 'pedido_novo' and exists (select 1 from push_subscriptions where user_id = new.user_id) then
    perform public._chamar_push(jsonb_build_object('type', 'NOTIFICACAO', 'notificacao_id', new.id));
  end if;
  return null;
end $$;

drop trigger if exists push_notificacao on public.notificacoes;
create trigger push_notificacao after insert on public.notificacoes
  for each row execute function public._push_notificacao();

-- Para a Edge Function: o aviso e os aparelhos de quem vai receber
create or replace function public.push_da_notificacao(p_notificacao_id uuid)
returns table (endpoint text, p256dh text, auth text, titulo text, corpo text, link text, tipo text)
language sql stable security definer set search_path = public as $$
  select s.endpoint, s.p256dh, s.auth, n.titulo, n.corpo, n.link, n.tipo
    from notificacoes n
    join push_subscriptions s on s.user_id = n.user_id
   where n.id = p_notificacao_id
$$;

revoke execute on function public._chamar_push(jsonb), public._push_pedido_novo(), public._push_notificacao(),
  public.push_da_notificacao(uuid) from public, anon, authenticated;
grant execute on function public.push_da_notificacao(uuid) to service_role;
