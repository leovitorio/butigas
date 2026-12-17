-- =====================================================================
-- Butigás · 37 · Galão de água mineral de 20 L
-- Os depósitos costumam vender água: o galão (AGUA20) entra como mais um item do
-- pedido, junto com os botijões ou sozinho. Mesmas regras: o depósito marca se vende,
-- define valor e mínimo, e só recebe o pedido que atende inteiro.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Texto dos itens: "2 botijões P13 + 1 galão de água 20 L"
create or replace function public._botijoes(p_itens jsonb, p_total int)
returns text language sql immutable as $$
  select coalesce(
    (select string_agg(
       case when i ->> 'tipo' = 'AGUA20'
            then (i ->> 'quantidade') || case when (i ->> 'quantidade')::int = 1 then ' galão' else ' galões' end || ' de água 20 L'
            else (i ->> 'quantidade') || case when (i ->> 'quantidade')::int = 1 then ' botijão ' else ' botijões ' end || (i ->> 'tipo') end,
       ' + ' order by n)
       from jsonb_array_elements(p_itens) with ordinality x(i, n)),
    p_total || case when p_total = 1 then ' botijão' else ' botijões' end)
$$;

-- O pedido é só de água? (o lembrete de recompra fala de água em vez de gás)
create or replace function public._so_agua(p_itens jsonb)
returns boolean language sql immutable as $$
  select coalesce(p_itens is not null and jsonb_array_length(p_itens) > 0
         and not exists (select 1 from jsonb_array_elements(p_itens) i where i ->> 'tipo' <> 'AGUA20'), false)
$$;

create or replace function public._conferir_itens(p_itens jsonb)
returns jsonb language plpgsql immutable as $$
declare i jsonb; v_total int := 0; v_tipos text[] := array['P5','P8','P13','P45','AGUA20']; v_vistos text[] := '{}'; v jsonb;
begin
  if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) not between 1 and 5 then
    raise exception 'tipo_invalido';
  end if;
  for i in select * from jsonb_array_elements(p_itens) loop
    if not coalesce((i ->> 'tipo') = any (v_tipos), false) or (i ->> 'tipo') = any (v_vistos) then raise exception 'tipo_invalido'; end if;
    if coalesce(i ->> 'quantidade', '') !~ '^[1-9][0-9]?$' then raise exception 'quantidade_invalida'; end if;
    v_vistos := v_vistos || (i ->> 'tipo');
    v_total := v_total + (i ->> 'quantidade')::int;
  end loop;
  if v_total > 20 then raise exception 'quantidade_invalida'; end if;
  select jsonb_agg(jsonb_build_object('tipo', x ->> 'tipo', 'quantidade', (x ->> 'quantidade')::int) order by array_position(v_tipos, x ->> 'tipo'))
    into v from jsonb_array_elements(p_itens) x;
  return v;
end $$;

create or replace function public.definir_tipos_botijao(p_tipos text[])
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v text[];
begin
  m := public._exigir_membro(array['dono']);
  select array_agg(x order by n) into v
    from unnest(array['P5','P8','P13','P45','AGUA20']) with ordinality y(x, n) where x = any (p_tipos);
  if v is null or cardinality(v) <> (select count(distinct x) from unnest(p_tipos) x where x is not null) then
    raise exception 'tipo_invalido';
  end if;
  update revendas set tipos_botijao = v where id = m.revenda_id;
  return json_build_object('ok', true, 'tipos_botijao', v);
end $$;

create or replace function public.definir_precos(p_precos jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; k text; v jsonb; v_valor numeric; v_min numeric; v_ok jsonb := '{}'::jsonb;
begin
  m := public._exigir_membro(array['dono']);
  if jsonb_typeof(p_precos) = 'null' then p_precos := null; end if;
  if p_precos is not null and jsonb_typeof(p_precos) <> 'object' then raise exception 'dados_invalidos'; end if;
  for k, v in select * from jsonb_each(coalesce(p_precos, '{}'::jsonb)) loop
    if k not in ('P5','P8','P13','P45','AGUA20') or jsonb_typeof(v) <> 'object' then raise exception 'dados_invalidos'; end if;
    v_valor := nullif(v ->> 'valor', '')::numeric;
    v_min := nullif(v ->> 'minimo', '')::numeric;
    if (v_valor is not null and (v_valor <= 0 or v_valor > 5000))
       or (v_min is not null and (v_min <= 0 or v_min > 5000)) then raise exception 'valor_invalido'; end if;
    if v_valor is not null and v_min is not null and v_min > v_valor then raise exception 'minimo_maior_que_valor'; end if;
    if v_valor is not null or v_min is not null then
      v_ok := v_ok || jsonb_build_object(k, jsonb_build_object('valor', round(v_valor, 2), 'minimo', round(v_min, 2)));
    end if;
  end loop;
  update revendas set precos = nullif(v_ok, '{}'::jsonb) where id = m.revenda_id;
  return json_build_object('ok', true, 'precos', nullif(v_ok, '{}'::jsonb));
end $$;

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
    perform public._notificar(x.user_id, 'recompra',
      case when public._so_agua(x.itens) then 'Sua água deve estar acabando?' else 'Seu gás deve estar acabando?' end,
      'Faz ' || x.passaram || ' dias que chegou o seu ' || public._botijoes(x.itens, x.quantidade)
        || '. Peça de novo com um toque e receba as ofertas dos depósitos perto de você.',
      '/meus-pedidos?pedir=novo');
    update pedidos set lembrete_recompra_em = now() where id = x.id;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public._so_agua(jsonb) from public, anon, authenticated;
