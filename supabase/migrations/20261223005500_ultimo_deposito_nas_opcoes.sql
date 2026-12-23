-- =====================================================================
-- Butigás · O depósito da última entrega entra nas opções do próximo pedido
-- Quando o cliente pede de novo, o depósito que fez a última entrega a ele (pedido entregue)
-- aparece já na primeira busca, com o selo "Entregou da última vez": num cartão a mais, se
-- não estiver entre as 3 opções, ou só com o selo, se já estiver. Precisa poder atender como
-- qualquer outro (aberto, vende tudo, tem preço, alcança o endereço, não está lotado).
-- O cliente pode tocar em "Não mostrar mais" e esse depósito deixa de ser destacado.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Depósitos que o cliente pediu para não destacar
create table if not exists public.clientes_ocultar_ultimo (
  user_id    uuid not null references auth.users(id) on delete cascade,
  revenda_id uuid not null references public.revendas(id) on delete cascade,
  criado_em  timestamptz not null default now(),
  primary key (user_id, revenda_id)
);
alter table public.clientes_ocultar_ultimo enable row level security;
-- Sem políticas: só pelas funções abaixo

-- O depósito da última entrega ao cliente deste pedido (nulo se não houver ou se ele pediu para não mostrar)
create or replace function public._ultimo_deposito_do_cliente(p_pedido_id uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select x.revenda_id
    from pedidos p
    join tags t on t.id = p.tag_id and t.user_id is not null
    cross join lateral (
      select pe.revenda_id from pedidos pe join tags tt on tt.id = pe.tag_id
       where tt.user_id = t.user_id and pe.id <> p.id and pe.status = 'entregue' and pe.revenda_id is not null
       order by pe.entregue_em desc nulls last, pe.criado_em desc
       limit 1) x
   where p.id = p_pedido_id
     and not exists (select 1 from clientes_ocultar_ultimo o where o.user_id = t.user_id and o.revenda_id = x.revenda_id)
$$;

create or replace function public._gerar_ofertas(p_pedido_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_lat double precision;
  v_lng double precision;
  v_max_pend int := cfg_num('max_pendentes_revenda', 5)::int;
  v_n int := least(greatest(cfg_num('ofertas_por_vez', 3)::int, 1), 5);
  v_dados jsonb;
  v_barato uuid[];
  v_perto uuid[];
  v_rapido uuid[];
  v_slots uuid[] := '{}';
  v_selos jsonb := '{}'::jsonb;
  v_crit text;
  v_lista uuid[];
  v_id uuid;
  i int;
  c jsonb;
  v_faixa int[];
  v_ultimo uuid;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return 0; end if;
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'aguardando_aceite') then return 0; end if;
  select coalesce(p.lat, t.lat), coalesce(p.lng, t.lng) into v_lat, v_lng from tags t where t.id = p.tag_id;

  -- As opções antigas que ninguém escolheu saem; as novas são calculadas de novo
  delete from ofertas where pedido_id = p.id and status = 'pendente';

  -- O depósito que fez a última entrega a este cliente (se ele não pediu para não mostrar)
  v_ultimo := public._ultimo_deposito_do_cliente(p.id);

  with perto as materialized (
    select r.id, r.regiao, r.precos, r.tipos_botijao, r.horarios, d.km
      from revendas r
      cross join lateral (select public.distancia_km(r.lat, r.lng, v_lat, v_lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and abs(r.lat - v_lat) <= r.raio_km / 111.0
       and d.km <= r.raio_km
       and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.revenda_id = r.id)
     order by (r.id = v_ultimo) desc, d.km
     limit 40
  ), aptos as (
    select a.id, a.km, public._preco_pedido(a.precos, p.itens) as valor,
           public._tempo_previsto(a.id, a.regiao, a.km::numeric) as minutos,
           public._taxa_aceite(a.id) as taxa, random() as sorte
      from perto a
     where public._vende_tudo(a.tipos_botijao, p.itens) and public._no_horario(a.horarios)
       and public._preco_pedido(a.precos, p.itens) is not null
       and public._pendentes_revenda(a.id) < v_max_pend
  )
  select jsonb_object_agg(id, jsonb_build_object('km', round(km::numeric, 1), 'valor', valor, 'minutos', minutos)),
         array_agg(id order by valor, taxa desc, km, sorte),
         array_agg(id order by km, taxa desc, valor, sorte),
         array_agg(id order by minutos, taxa desc, valor, sorte)
    into v_dados, v_barato, v_perto, v_rapido
    from aptos;

  if v_dados is null then return 0; end if;

  -- O melhor de cada critério ganha o selo
  foreach v_crit in array array['mais_barato','mais_perto','mais_rapido'] loop
    v_lista := case v_crit when 'mais_barato' then v_barato when 'mais_perto' then v_perto else v_rapido end;
    v_id := v_lista[1];
    v_selos := jsonb_set(v_selos, array[v_id::text], coalesce(v_selos -> v_id::text, '[]'::jsonb) || to_jsonb(v_crit));
    if not v_id = any (v_slots) and cardinality(v_slots) < v_n then v_slots := v_slots || v_id; end if;
  end loop;
  -- Vagas que sobraram: os próximos de cada critério, alternando
  i := 2;
  while cardinality(v_slots) < v_n and i <= cardinality(v_barato) loop
    foreach v_lista slice 1 in array array[v_barato, v_perto, v_rapido] loop
      if cardinality(v_slots) < v_n and not v_lista[i] = any (v_slots) then v_slots := v_slots || v_lista[i]; end if;
    end loop;
    i := i + 1;
  end loop;

  -- O da última entrega entra sempre que puder atender: com o selo, num cartão a mais se não estiver entre as opções
  if v_ultimo is not null and v_dados ? v_ultimo::text then
    if v_ultimo = any (v_slots) then
      v_selos := jsonb_set(v_selos, array[v_ultimo::text], coalesce(v_selos -> v_ultimo::text, '[]'::jsonb) || '"ultimo_entregou"'::jsonb);
    else
      -- Cartão a mais: só o selo da última entrega (os outros selos ficam com as opções)
      v_selos := jsonb_set(v_selos, array[v_ultimo::text], '["ultimo_entregou"]'::jsonb);
      v_slots := v_slots || v_ultimo;
    end if;
  end if;

  foreach v_id in array v_slots loop
    c := v_dados -> v_id::text;
    v_faixa := public._faixa_tempo((c ->> 'minutos')::numeric);
    insert into ofertas (pedido_id, revenda_id, valor, tempo_estimado_min, tempo_de_min, km, selos)
    values (p.id, v_id, (c ->> 'valor')::numeric, v_faixa[2], v_faixa[1], (c ->> 'km')::numeric,
            array(select jsonb_array_elements_text(coalesce(v_selos -> v_id::text, '[]'::jsonb))));
  end loop;
  return cardinality(v_slots);
end $$;

-- Cliente: opções e situação do pedido (o da última entrega vem primeiro)
create or replace function public.ofertas_do_pedido(p_pedido_id uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare v json;
begin
  if not public._sou_cliente_do_pedido(p_pedido_id) then
    raise exception 'pedido_inexistente';
  end if;

  -- Ordem: o da última entrega, o mais barato, o mais perto, o mais rápido e depois os demais
  select coalesce(json_agg(x order by x.ordem, x.valor), '[]'::json) into v from (
    select o.id, o.valor, o.tempo_estimado_min, o.tempo_de_min, o.status, o.criado_em,
           coalesce(o.selos, '{}') as selos, o.aceite_ate, o.km as distancia_km,
           r.nome as revenda_nome,
           coalesce(e.total_entregas, 0) as total_entregas,
           e.mediana_min, e.pontualidade_pct,
           coalesce(e.total_entregas, 0) < 10 as nova_no_app,
           coalesce((select min(array_position(array['ultimo_entregou','mais_barato','mais_perto','mais_rapido'], s)) from unnest(o.selos) s), 9) as ordem
      from ofertas o
      join revendas r on r.id = o.revenda_id
      left join estatisticas_revenda e on e.revenda_id = o.revenda_id
     where o.pedido_id = p_pedido_id
       and o.status in ('pendente','aguardando_aceite','aceita')
  ) x;
  return v;
end $$;

-- Cliente: "Não mostrar mais" no cartão do depósito da última entrega
create or replace function public.ocultar_ultimo_deposito(p_oferta_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare o ofertas;
begin
  select * into o from ofertas where id = p_oferta_id;
  if not found or not public._sou_cliente_do_pedido(o.pedido_id) then raise exception 'pedido_inexistente'; end if;
  if not ('ultimo_entregou' = any (coalesce(o.selos, '{}'))) then return json_build_object('ok', true); end if;
  insert into clientes_ocultar_ultimo (user_id, revenda_id) values (auth.uid(), o.revenda_id) on conflict do nothing;
  if o.status = 'pendente' then
    if cardinality(array_remove(o.selos, 'ultimo_entregou')) = 0 then
      delete from ofertas where id = o.id;   -- era o cartão a mais: sai da lista
    else
      update ofertas set selos = array_remove(selos, 'ultimo_entregou') where id = o.id;  -- fica, sem o destaque
    end if;
  end if;
  return json_build_object('ok', true);
end $$;

revoke execute on function public._ultimo_deposito_do_cliente(uuid) from public, anon, authenticated;
revoke execute on function public.ocultar_ultimo_deposito(uuid) from public, anon;
grant execute on function public.ocultar_ultimo_deposito(uuid) to authenticated;
