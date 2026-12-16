-- =====================================================================
-- Butigás · 22 · Desempenho com milhares de pedidos e depósitos
-- 1) Índice de pedidos por depósito (Entregas, Desempenho, admin).
-- 2) Regras de acesso (RLS) calculam "quem sou eu" uma vez por consulta, e não
--    uma vez por linha: (select função()) vira um valor fixo no plano do Postgres.
-- 3) meus_pedidos(): a lista do cliente numa chamada só (antes: 1 chamada por pedido).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create index if not exists pedidos_revenda_idx on public.pedidos (revenda_id, criado_em desc) where revenda_id is not null;
create index if not exists pedidos_revenda_cancelados_idx on public.pedidos (revenda_id, cancelado_em) where cancelado_por is not null;

-- Conjuntos do usuário atual, lidos sem passar pelas regras (evita o ciclo pedidos <-> ofertas)
create or replace function public._minhas_tags() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from tags where user_id = auth.uid()
$$;
create or replace function public._pedidos_que_ofertei() returns setof uuid
language sql stable security definer set search_path = public as $$
  select pedido_id from ofertas where revenda_id = public._minha_revenda_id()
$$;
create or replace function public._pedidos_do_cliente() returns setof uuid
language sql stable security definer set search_path = public as $$
  select p.id from pedidos p join tags t on t.id = p.tag_id where t.user_id = auth.uid()
$$;
revoke execute on function public._minhas_tags(), public._pedidos_que_ofertei(), public._pedidos_do_cliente() from public, anon;
grant execute on function public._minhas_tags(), public._pedidos_que_ofertei(), public._pedidos_do_cliente() to authenticated;

drop policy if exists config_admin on public.config;
create policy config_admin on public.config for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists admins_leitura on public.admins;
create policy admins_leitura on public.admins for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists prospects_admin on public.prospects;
create policy prospects_admin on public.prospects for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists revendas_leitura on public.revendas;
create policy revendas_leitura on public.revendas for select to authenticated
  using ((select public.is_admin()) or id = (select public._minha_revenda_id()));
drop policy if exists revendas_admin_update on public.revendas;
create policy revendas_admin_update on public.revendas for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists membros_leitura on public.revenda_membros;
create policy membros_leitura on public.revenda_membros for select to authenticated
  using ((select public.is_admin()) or revenda_id = (select public._minha_revenda_id()));
drop policy if exists tags_leitura on public.tags;
create policy tags_leitura on public.tags for select to authenticated
  using ((select public.is_admin()) or user_id = (select auth.uid()));
drop policy if exists tags_admin_update on public.tags;
create policy tags_admin_update on public.tags for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists pedidos_leitura on public.pedidos;
create policy pedidos_leitura on public.pedidos for select to authenticated
  using (
    (select public.is_admin())
    or tag_id in (select public._minhas_tags())
    or revenda_id = (select public._minha_revenda_id())
    or id in (select public._pedidos_que_ofertei())
  );
drop policy if exists ofertas_leitura on public.ofertas;
create policy ofertas_leitura on public.ofertas for select to authenticated
  using (
    (select public.is_admin())
    or revenda_id = (select public._minha_revenda_id())
    or pedido_id in (select public._pedidos_do_cliente())
  );
drop policy if exists faturas_leitura on public.faturas;
create policy faturas_leitura on public.faturas for select to authenticated
  using ((select public.is_admin()) or (revenda_id = (select public._minha_revenda_id()) and (select public._meu_papel()) = 'dono'));
drop policy if exists lancamentos_leitura on public.lancamentos;
create policy lancamentos_leitura on public.lancamentos for select to authenticated
  using ((select public.is_admin()) or (revenda_id = (select public._minha_revenda_id()) and (select public._meu_papel()) = 'dono'));
drop policy if exists otp_admin on public.otp_pendentes;
create policy otp_admin on public.otp_pendentes for select to authenticated using ((select public.is_admin()));
drop policy if exists acessos_admin on public.acessos;
create policy acessos_admin on public.acessos for select to authenticated using ((select public.is_admin()));
drop policy if exists push_proprias on public.push_subscriptions;
create policy push_proprias on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists push_apagar_proprias on public.push_subscriptions;
create policy push_apagar_proprias on public.push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));
drop policy if exists feed_membros on public.pedidos_feed;
create policy feed_membros on public.pedidos_feed for select to authenticated
  using ((select public.is_admin()) or (select public._minha_revenda_id()) is not null);
drop policy if exists notificacoes_proprias on public.notificacoes;
create policy notificacoes_proprias on public.notificacoes for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists sinais_leitura on public.sinais;
create policy sinais_leitura on public.sinais for select to authenticated
  using (user_id = (select auth.uid())
         or revenda_id = (select public._minha_revenda_id())
         or (rede and (select public._minha_revenda_id()) is not null)
         or (select public.is_admin()));

-- Lista de "Meus pedidos" e do Jãozin: os pedidos deste aparelho, mais novos primeiro, já com os detalhes
-- Não é "stable": ao montar cada pedido, o que já passou do prazo é encerrado (grava no banco)
create or replace function public.meus_pedidos(p_limite int default 50)
returns json language plpgsql security definer set search_path = public as $$
declare v json;
begin
  if auth.uid() is null then return json_build_object('total', 0, 'itens', '[]'::json); end if;
  select json_build_object(
    'total', (select count(*) from pedidos p join tags t on t.id = p.tag_id where t.user_id = auth.uid()),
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
revoke execute on function public.meus_pedidos(int) from public, anon, authenticated;
grant execute on function public.meus_pedidos(int) to authenticated;
