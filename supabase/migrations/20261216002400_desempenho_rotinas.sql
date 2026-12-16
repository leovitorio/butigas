-- =====================================================================
-- Butigás · 24 · Rotinas automáticas leves com milhares de depósitos
-- 1) Próximo raio da busca numa passada só pelos depósitos (antes: uma por anel).
-- 2) Rotinas em lote (limpeza diária) não disparam avisos de tempo real.
-- 3) "Pedido novo" no sininho dos depósitos some depois de 30 min (o pedido já
--    não está aberto para oferta): o banco não acumula esses avisos.
-- 4) Notificação no celular também para os depósitos de cada anel novo da busca.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create index if not exists pedidos_abertos_idx on public.pedidos (raio_atualizado_em) where status = 'aguardando_ofertas';
create index if not exists notificacoes_pedido_novo_idx on public.notificacoes (criado_em) where tipo = 'pedido_novo';

-- Menor anel da busca que alcança algum depósito ainda fora do raio atual (até 20 km, anda sempre)
create or replace function public._proximo_raio(p public.pedidos)
returns numeric language sql stable security definer set search_path = public as $$
  with alvo as (select t.lat, t.lng from tags t where t.id = p.tag_id),
  mais_perto as (
    select min(d.km) as km
      from revendas r, alvo
      cross join lateral (select public.distancia_km(r.lat, r.lng, alvo.lat, alvo.lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and d.km > p.raio_km and d.km <= r.raio_km
       and public._vende_tudo(r.tipos_botijao, p.itens) and public._no_horario(r.horarios))
  select min(x) from unnest(public._raios_busca()) x, mais_perto
   where x > p.raio_km and (x <= 20 or (mais_perto.km is not null and x >= mais_perto.km))
$$;

create or replace function public._expandir_raio(p_pedido_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_passo int := greatest(cfg_num('passo_raio_seg', 45)::int, 10);
  v_prox numeric;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return false; end if;
  if now() < p.raio_atualizado_em + make_interval(secs => v_passo) then return false; end if;
  -- Já tem oferta esperando a escolha do cliente: não amplia
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'pendente') then return false; end if;

  v_prox := public._proximo_raio(p);
  if v_prox is null then return false; end if;

  -- O novo anel ganha pelo menos 1 minuto para ofertar
  update pedidos set raio_km = v_prox, raio_atualizado_em = now(),
                     ofertas_ate = greatest(ofertas_ate, now() + make_interval(secs => greatest(v_passo, 60)))
   where id = p.id;
  insert into pedidos_feed (pedido_id, raio_de, raio_ate) values (p.id, p.raio_km, v_prox);
  return true;
end $$;

create or replace function public._expirar_pedidos()
returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; v_passo int := greatest(cfg_num('passo_raio_seg', 45)::int, 10);
begin
  for r in select id from pedidos
            where status = 'aguardando_ofertas'
              and raio_atualizado_em < now() - make_interval(secs => v_passo) loop
    perform public._expandir_raio(r.id);
  end loop;
  for r in select id from pedidos where status = 'aguardando_ofertas' and ofertas_ate < now() loop
    if public._expirar_pedido(r.id) then n := n + 1; end if;
  end loop;
  -- "Pedido novo" no sininho dos depósitos: depois de 30 min o pedido já não aceita oferta
  delete from notificacoes where tipo = 'pedido_novo' and criado_em < now() - interval '30 minutes';
  return n;
end $$;


-- Celular dos depósitos: o anel novo também é avisado (raio_de > 0 só avisa quem ficou fora do anel anterior)
create or replace function public.push_destinatarios(p_pedido_id uuid, p_raio_de numeric default 0)
returns table (endpoint text, p256dh text, auth text, bairro text, quantidade int, distancia_km numeric, descricao text)
language sql stable security definer set search_path = public as $$
  select s.endpoint, s.p256dh, s.auth, t.bairro, p.quantidade, round(d.km::numeric, 1), public._botijoes(p.itens, p.quantidade)
    from pedidos p
    join tags t on t.id = p.tag_id
    join revendas r on r.ativa and not r.bloqueada_financeiro and r.atendendo
    cross join lateral (select public.distancia_km(r.lat, r.lng, t.lat, t.lng) as km) d
    join revenda_membros mb on mb.revenda_id = r.id and mb.ativo and mb.papel in ('dono','atendente')
    join push_subscriptions s on s.user_id = mb.user_id
   where p.id = p_pedido_id and p.status = 'aguardando_ofertas'
     and (coalesce(p_raio_de, 0) = 0 or d.km > p_raio_de) and d.km <= least(r.raio_km, p.raio_km)
     and public._vende_tudo(r.tipos_botijao, p.itens) and public._no_horario(r.horarios)
$$;
drop function if exists public.push_destinatarios(uuid);
revoke execute on function public.push_destinatarios(uuid, numeric) from public, anon, authenticated;
grant execute on function public.push_destinatarios(uuid, numeric) to service_role;

create or replace function public._push_pedido_novo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._chamar_push(jsonb_build_object('type', 'INSERT', 'table', 'pedidos_feed',
    'record', jsonb_build_object('id', new.pedido_id, 'raio_de', new.raio_de)));
  return null;
end $$;
drop trigger if exists push_pedido_novo on public.pedidos;
drop trigger if exists push_pedido_novo on public.pedidos_feed;
create trigger push_pedido_novo after insert on public.pedidos_feed
  for each row execute function public._push_pedido_novo();

