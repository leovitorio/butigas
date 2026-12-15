-- =====================================================================
-- Butigás · 12 · Telas em tempo real
-- Cada mudança grava um "sinal" que diz só QUAL assunto mudou e PARA QUEM;
-- nenhum dado do pedido, do cliente ou da revenda vai aqui. A tela recebe o
-- sinal pelo Realtime e busca os dados de novo pelas funções de sempre.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create table if not exists public.sinais (
  id         bigint generated always as identity primary key,
  assunto    text not null,
  user_id    uuid,                          -- cliente ou membro interessado
  revenda_id uuid,                          -- revenda interessada
  rede       boolean not null default false, -- interessa a todas as revendas (pedido aberto, escolhido ou encerrado)
  criado_em  timestamptz not null default now()
);

alter table public.sinais enable row level security;
drop policy if exists sinais_leitura on public.sinais;
create policy sinais_leitura on public.sinais for select to authenticated
  using (user_id = auth.uid()
         or revenda_id = public._minha_revenda_id()
         or (rede and public._minha_revenda_id() is not null)
         or public.is_admin());
revoke all on public.sinais from anon, authenticated;
grant select on public.sinais to authenticated;

-- Um sinal igual por transação: importar 1.000 empresas avisa a tela uma vez só
create or replace function public._sinal(p_assunto text, p_user uuid, p_revenda uuid, p_rede boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_chave text := '|' || concat_ws(':', p_assunto, coalesce(p_user::text, '-'), coalesce(p_revenda::text, '-'), p_rede) || '|';
  v_feitos text := coalesce(current_setting('butigas.sinais', true), '');
  v_id bigint;
begin
  if position(v_chave in v_feitos) > 0 then return; end if;
  perform set_config('butigas.sinais', right(v_feitos, 8000) || v_chave, true);
  insert into sinais (assunto, user_id, revenda_id, rede) values (p_assunto, p_user, p_revenda, p_rede) returning id into v_id;
  if v_id % 200 = 0 then delete from sinais where criado_em < now() - interval '1 hour'; end if;
end $$;

-- Um erro aqui nunca derruba a operação: vira só um aviso no log
create or replace function public._sinalizar() returns trigger
language plpgsql security definer set search_path = public as $$
declare n jsonb; a jsonb; v_user uuid; v_rev uuid;
begin
  if tg_op <> 'INSERT' then a := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); else n := a; end if;
  if tg_op = 'UPDATE' and n = a then return null; end if;
  v_rev := nullif(case when tg_table_name = 'revendas' then n ->> 'id' else n ->> 'revenda_id' end, '')::uuid;

  if tg_table_name = 'pedidos' then
    select user_id into v_user from tags where id = (n ->> 'tag_id')::uuid;
    perform public._sinal('pedidos', v_user, v_rev,
      tg_op <> 'UPDATE' or (n ->> 'status', n ->> 'raio_km', n ->> 'ofertas_ate') is distinct from (a ->> 'status', a ->> 'raio_km', a ->> 'ofertas_ate'));
  elsif tg_table_name = 'ofertas' then
    select t.user_id into v_user from pedidos p join tags t on t.id = p.tag_id where p.id = (n ->> 'pedido_id')::uuid;
    perform public._sinal('ofertas', v_user, v_rev, true);
  elsif tg_table_name = 'tags' then
    perform public._sinal('tags', (n ->> 'user_id')::uuid, null);
    if a ->> 'user_id' is distinct from n ->> 'user_id' and a ->> 'user_id' is not null then
      perform public._sinal('tags', (a ->> 'user_id')::uuid, null);
    end if;
  elsif tg_table_name in ('revenda_membros', 'acessos') then
    perform public._sinal(tg_table_name, (n ->> 'user_id')::uuid, v_rev);
  elsif tg_table_name = 'config' then
    perform public._sinal('config', null, null, true);
  else -- revendas, faturas e lancamentos: a revenda; prospects e otp_pendentes: só o admin
    perform public._sinal(tg_table_name, null, case when tg_table_name in ('revendas', 'faturas', 'lancamentos') then v_rev end);
  end if;
  return null;
exception when others then
  raise warning 'sinal de tempo real falhou: %', sqlerrm;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['pedidos', 'ofertas', 'tags', 'revendas', 'revenda_membros', 'acessos', 'faturas', 'lancamentos', 'prospects', 'otp_pendentes', 'config'] loop
    execute format('drop trigger if exists sinalizar on public.%I', t);
    execute format('create trigger sinalizar after insert or update or delete on public.%I for each row execute function public._sinalizar()', t);
  end loop;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sinais') then
    alter publication supabase_realtime add table public.sinais;
  end if;
end $$;

revoke execute on function public._sinal(text, uuid, uuid, boolean), public._sinalizar() from public, anon, authenticated;
