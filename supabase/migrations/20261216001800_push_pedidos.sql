-- =====================================================================
-- Butigás · 18 · Notificação no celular dos depósitos a cada pedido novo
-- Um gatilho em pedidos chama a Edge Function enviar-push pelo pg_net.
-- O endereço da função e o segredo do webhook ficam no Vault do Supabase
-- (nomes 'butigas_push_url' e 'butigas_push_segredo'), nunca no git.
-- Sem pg_net ou sem os segredos, o gatilho não faz nada (o pedido segue normal).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
exception when others then
  raise notice 'pg_net indisponível: %', sqlerrm;
end $$;

create or replace function public._push_pedido_novo() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    return null;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'butigas_push_url'),
                    max(decrypted_secret) filter (where name = 'butigas_push_segredo')
               from vault.decrypted_secrets where name in ('butigas_push_url', 'butigas_push_segredo')$q$
    into v_url, v_seg;
  if v_url is null or v_seg is null then return null; end if;
  -- Mesmo formato do Database Webhook do painel: { type, table, record }
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
    using v_url,
          jsonb_build_object('type', 'INSERT', 'table', 'pedidos', 'record', jsonb_build_object('id', new.id)),
          jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
  return null;
exception when others then
  raise warning 'push do pedido falhou: %', sqlerrm; -- nunca atrapalha o pedido
  return null;
end $$;

drop trigger if exists push_pedido_novo on public.pedidos;
create trigger push_pedido_novo after insert on public.pedidos
  for each row execute function public._push_pedido_novo();

revoke execute on function public._push_pedido_novo() from public, anon, authenticated;
