-- =====================================================================
-- Butigás · 23 · Tempo real em escala: canais em vez de "sinais" na tabela
-- Antes, cada mudança gravava um sinal e o Realtime conferia, para CADA pessoa
-- conectada, se ela podia vê-lo (custo cresce com o nº de conectados × mudanças).
-- Agora o banco manda o aviso por canais privados do Realtime (realtime.send),
-- e a permissão é conferida uma vez, quando a tela entra no canal:
--   u:<usuário>  avisos de quem é: cliente, membros do depósito, entregador
--   admin        tudo, para o painel do admin
--   rede         pedidos e ofertas abertos, para os depósitos; leva só a posição
--                arredondada (~1 km) e o raio, e cada depósito decide se é perto dele
-- A tabela sinais continua sendo gravada (auditoria e testes), mas sai do Realtime.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Envia um aviso a um canal privado. Sem Realtime (ex.: banco de teste), não faz nada.
create or replace function public._canal(p_topico text, p_carga jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then return; end if;
  execute 'select realtime.send($1, ''sinal'', $2, true)' using p_carga, p_topico;
exception when others then
  raise warning 'aviso no canal % falhou: %', p_topico, sqlerrm;
end $$;

drop function if exists public._sinal(text, uuid, uuid, boolean);
create or replace function public._sinal(p_assunto text, p_user uuid, p_revenda uuid, p_rede boolean default false, p_pedido uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_chave text := '|' || concat_ws(':', p_assunto, coalesce(p_user::text, '-'), coalesce(p_revenda::text, '-'), p_rede, coalesce(p_pedido::text, '-')) || '|';
  v_feitos text := coalesce(current_setting('butigas.sinais', true), '');
  v_id bigint;
  v_carga jsonb := jsonb_build_object('assunto', p_assunto);
  m record;
  p record;
begin
  if position(v_chave in v_feitos) > 0 then return; end if;
  perform set_config('butigas.sinais', right(v_feitos, 8000) || v_chave, true);
  insert into sinais (assunto, user_id, revenda_id, rede) values (p_assunto, p_user, p_revenda, p_rede) returning id into v_id;
  if v_id % 200 = 0 then delete from sinais where criado_em < now() - interval '1 hour'; end if;

  perform public._canal('admin', v_carga);
  if p_user is not null then perform public._canal('u:' || p_user, v_carga); end if;
  if p_revenda is not null then
    for m in select distinct user_id from revenda_membros where revenda_id = p_revenda and ativo loop
      if m.user_id is distinct from p_user then perform public._canal('u:' || m.user_id, v_carga); end if;
    end loop;
  end if;
  if p_rede then
    if p_pedido is not null then
      select round(coalesce(pe.lat, t.lat)::numeric, 2) as lat, round(coalesce(pe.lng, t.lng)::numeric, 2) as lng, pe.raio_km
        into p from pedidos pe join tags t on t.id = pe.tag_id where pe.id = p_pedido;
      perform public._canal('rede', v_carga || jsonb_build_object('lat', p.lat, 'lng', p.lng, 'raio', p.raio_km));
    else
      perform public._canal('rede', v_carga);
    end if;
  end if;
end $$;

create or replace function public._sinalizar() returns trigger
language plpgsql security definer set search_path = public as $$
declare n jsonb; a jsonb; v_user uuid; v_rev uuid;
begin
  -- Rotinas em lote (ex.: limpeza diária) pedem silêncio: nenhum aviso de tempo real
  if current_setting('butigas.silencio', true) = 'on' then return null; end if;
  if tg_op <> 'INSERT' then a := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); else n := a; end if;
  if tg_op = 'UPDATE' and n = a then return null; end if;
  v_rev := nullif(case when tg_table_name = 'revendas' then n ->> 'id' else n ->> 'revenda_id' end, '')::uuid;

  if tg_table_name = 'pedidos' then
    select user_id into v_user from tags where id = (n ->> 'tag_id')::uuid;
    perform public._sinal('pedidos', v_user, v_rev,
      tg_op <> 'UPDATE' or (n ->> 'status', n ->> 'raio_km', n ->> 'ofertas_ate') is distinct from (a ->> 'status', a ->> 'raio_km', a ->> 'ofertas_ate'),
      (n ->> 'id')::uuid);
  elsif tg_table_name = 'ofertas' then
    select t.user_id into v_user from pedidos p join tags t on t.id = p.tag_id where p.id = (n ->> 'pedido_id')::uuid;
    perform public._sinal('ofertas', v_user, v_rev, true, (n ->> 'pedido_id')::uuid);
  elsif tg_table_name = 'tags' then
    perform public._sinal('tags', (n ->> 'user_id')::uuid, null);
    if a ->> 'user_id' is distinct from n ->> 'user_id' and a ->> 'user_id' is not null then
      perform public._sinal('tags', (a ->> 'user_id')::uuid, null);
    end if;
  elsif tg_table_name in ('revenda_membros', 'acessos') then
    perform public._sinal(tg_table_name, (n ->> 'user_id')::uuid, v_rev);
  elsif tg_table_name = 'config' then
    perform public._sinal('config', null, null, true);
  else -- revendas, faturas e lancamentos: o depósito; prospects e otp_pendentes: só o admin
    perform public._sinal(tg_table_name, null, case when tg_table_name in ('revendas', 'faturas', 'lancamentos') then v_rev end);
  end if;
  return null;
exception when others then
  raise warning 'sinal de tempo real falhou: %', sqlerrm;
  return null;
end $$;

revoke execute on function public._canal(text, jsonb), public._sinal(text, uuid, uuid, boolean, uuid) from public, anon, authenticated;

-- Quem pode entrar em cada canal (conferido uma vez, ao entrar)
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists butigas_canais on realtime.messages';
    execute $p$create policy butigas_canais on realtime.messages for select to authenticated using (
      realtime.topic() = 'u:' || (select auth.uid())::text
      or (realtime.topic() = 'admin' and (select public.is_admin()))
      or (realtime.topic() = 'rede' and (select public._minha_revenda_id()) is not null))$p$;
  end if;
end $$;

-- Sinais e feed de pedidos saem do Realtime: os avisos agora vão pelos canais
do $$
declare t text;
begin
  foreach t in array array['sinais', 'pedidos_feed'] loop
    if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end $$;
