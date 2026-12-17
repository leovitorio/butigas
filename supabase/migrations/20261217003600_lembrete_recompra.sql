-- =====================================================================
-- Butigás · 36 · Lembrete de recompra
-- Uma vez por dia (10h de Brasília), quem recebeu o último gás há uns 40 dias — ou no
-- ritmo próprio, para quem já pediu mais de uma vez — recebe no sininho e no celular:
-- "Seu gás deve estar acabando?". Um lembrete por pedido; nunca com pedido em andamento.
-- O cliente pode desligar em Meus pedidos.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.pedidos add column if not exists lembrete_recompra_em timestamptz;
alter table public.tags add column if not exists lembrete_recompra boolean not null default true;
insert into public.config (chave, valor, descricao) values
  ('lembrete_recompra_dias', '40', 'Dias depois da entrega para lembrar o cliente de pedir de novo (quem pediu mais vezes segue o próprio ritmo)')
on conflict (chave) do nothing;

create index if not exists pedidos_entregues_lembrete_idx on public.pedidos (entregue_em) where status = 'entregue' and lembrete_recompra_em is null;

create or replace function public._lembrar_recompra()
returns int language plpgsql security definer set search_path = public as $$
declare v_padrao int := greatest(cfg_num('lembrete_recompra_dias', 40)::int, 7); n int := 0; x record;
begin
  perform set_config('butigas.silencio', 'on', true); -- só a notificação avisa; sem sinal de tempo real por pedido
  for x in
    with ultimo as (
      -- o último gás entregue de cada endereço, ainda sem lembrete (antes da limpeza de 90 dias)
      select distinct on (p.tag_id) p.id, p.tag_id, p.entregue_em, p.itens, p.quantidade
        from pedidos p
       where p.status = 'entregue' and p.entregue_em > now() - interval '85 days'
       order by p.tag_id, p.entregue_em desc
    ), ritmo as (
      -- intervalo médio entre as entregas do mesmo endereço no último ano (de 15 a 90 dias)
      select tag_id, least(greatest(avg(extract(epoch from dif) / 86400), 15), 90) as dias
        from (select tag_id, entregue_em - lag(entregue_em) over (partition by tag_id order by entregue_em) as dif
                from pedidos where status = 'entregue' and entregue_em > now() - interval '365 days') g
       where dif is not null
       group by tag_id
    )
    select u.id, t.user_id, u.itens, u.quantidade,
           floor(extract(epoch from now() - u.entregue_em) / 86400)::int as passaram
      from ultimo u
      join tags t on t.id = u.tag_id
      left join ritmo r on r.tag_id = u.tag_id
      join pedidos pu on pu.id = u.id
     where pu.lembrete_recompra_em is null
       and t.user_id is not null and t.status = 'ativa' and t.lembrete_recompra
       and u.entregue_em < now() - make_interval(days => coalesce(r.dias, v_padrao)::int)
       and not exists (select 1 from pedidos a where a.tag_id = u.tag_id
                        and a.status in ('aguardando_ofertas','oferta_escolhida','em_rota'))
  loop
    perform public._notificar(x.user_id, 'recompra', 'Seu gás deve estar acabando?',
      'Faz ' || x.passaram || ' dias que chegou o seu ' || public._botijoes(x.itens, x.quantidade)
        || '. Peça de novo com um toque e receba as ofertas dos depósitos perto de você.',
      '/meus-pedidos?pedir=novo');
    update pedidos set lembrete_recompra_em = now() where id = x.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- O cliente liga ou desliga os lembretes (vale para os endereços deste aparelho)
create or replace function public.definir_lembrete_recompra(p_ligado boolean)
returns json language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  update tags set lembrete_recompra = coalesce(p_ligado, true) where user_id = auth.uid();
  return json_build_object('ok', true, 'ligado', coalesce(p_ligado, true));
end $$;

-- Meus pedidos também diz se o lembrete está ligado
create or replace function public.meus_pedidos(p_limite int default 50)
returns json language plpgsql security definer set search_path = public as $$
declare v json;
begin
  if auth.uid() is null then return json_build_object('total', 0, 'itens', '[]'::json); end if;
  select json_build_object(
    'total', (select count(*) from pedidos p join tags t on t.id = p.tag_id where t.user_id = auth.uid()),
    'lembrete_recompra', coalesce((select bool_and(lembrete_recompra) from tags where user_id = auth.uid()), true),
    'itens', coalesce((select json_agg(x.j order by x.criado_em desc) from (
       select p.criado_em, public.pedido_do_cliente(p.id)::jsonb
              || jsonb_build_object('criado_em', p.criado_em, 'tags', jsonb_build_object('codigo', t.codigo, 'endereco_completo', t.endereco_completo)) as j
         from pedidos p join tags t on t.id = p.tag_id
        where t.user_id = auth.uid()
        order by p.criado_em desc
        limit least(greatest(coalesce(p_limite, 50), 1), 100)) x), '[]'::json))
    into v;
  return v;
end $$;

revoke execute on function public._lembrar_recompra(), public.definir_lembrete_recompra(boolean), public.meus_pedidos(int)
  from public, anon, authenticated;
grant execute on function public.definir_lembrete_recompra(boolean), public.meus_pedidos(int) to authenticated;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('butigas-lembrete-recompra', '0 13 * * *', 'select public._lembrar_recompra()'); -- 10h em Brasília
  end if;
exception when others then
  raise notice 'agendamento do lembrete de recompra: %', sqlerrm;
end $$;
