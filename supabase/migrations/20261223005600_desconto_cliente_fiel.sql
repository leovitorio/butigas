-- =====================================================================
-- Butigás · Desconto para cliente que volta (cliente fiel)
-- O dono informa, em cada produto, um desconto em reais para quem já comprou dele.
-- Quando um cliente que já recebeu um pedido entregue por aquele depósito pede de novo,
-- a opção desse depósito já vem com o desconto (valor por unidade × quantidade).
-- O desconto é do depósito: o cliente paga o valor com desconto, e a comissão do Butigás
-- é calculada sobre esse valor. O preço com desconto conta para o selo "mais barato".
-- Pode ser rodada mais de uma vez.
-- =====================================================================

alter table public.ofertas add column if not exists valor_cheio numeric(10,2);
alter table public.ofertas add column if not exists desconto_volta numeric(10,2) not null default 0;
alter table public.pedidos add column if not exists desconto_volta numeric(10,2) not null default 0;

-- ---------------------------------------------------------------------
-- Valores do depósito: agora com o desconto de cliente fiel em cada produto
-- ---------------------------------------------------------------------
create or replace function public.definir_precos(p_precos jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; k text; v jsonb; v_valor numeric; v_min numeric; v_desc numeric; v_ok jsonb := '{}'::jsonb;
begin
  m := public._exigir_membro(array['dono']);
  if jsonb_typeof(p_precos) = 'null' then p_precos := null; end if;
  if p_precos is not null and jsonb_typeof(p_precos) <> 'object' then raise exception 'dados_invalidos'; end if;
  for k, v in select * from jsonb_each(coalesce(p_precos, '{}'::jsonb)) loop
    if k not in ('P5','P8','P13','P45','AGUA20') or jsonb_typeof(v) <> 'object' then raise exception 'dados_invalidos'; end if;
    v_valor := nullif(v ->> 'valor', '')::numeric;
    v_min := nullif(v ->> 'minimo', '')::numeric;
    v_desc := nullif(v ->> 'desconto', '')::numeric;
    if (v_valor is not null and (v_valor <= 0 or v_valor > 5000))
       or (v_min is not null and (v_min <= 0 or v_min > 5000)) then raise exception 'valor_invalido'; end if;
    if v_valor is not null and v_min is not null and v_min > v_valor then raise exception 'minimo_maior_que_valor'; end if;
    if v_desc is not null and v_desc <= 0 then v_desc := null; end if;
    if v_desc is not null and (v_valor is null or v_desc >= v_valor) then raise exception 'desconto_maior_que_valor'; end if;
    if v_valor is not null or v_min is not null then
      v_ok := v_ok || jsonb_build_object(k, jsonb_build_object('valor', round(v_valor, 2), 'minimo', round(v_min, 2))
                                     || case when v_desc is not null then jsonb_build_object('desconto', round(v_desc, 2)) else '{}'::jsonb end);
    end if;
  end loop;
  update revendas set precos = nullif(v_ok, '{}'::jsonb) where id = m.revenda_id;
  return json_build_object('ok', true, 'precos', nullif(v_ok, '{}'::jsonb));
end $$;

-- Desconto de cliente fiel do pedido inteiro (0 se o depósito não dá desconto nos itens)
create or replace function public._desconto_pedido(p_precos jsonb, p_itens jsonb)
returns numeric language sql immutable as $$
  select coalesce(round(sum(coalesce(nullif(p_precos -> (i ->> 'tipo') ->> 'desconto', '')::numeric, 0)
                            * (i ->> 'quantidade')::int), 2), 0)
    from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) i
$$;

-- Depósitos que já entregaram algum pedido ao cliente deste pedido
create or replace function public._depositos_do_cliente(p_pedido_id uuid)
returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct pe.revenda_id), '{}')
    from pedidos p
    join tags t on t.id = p.tag_id and t.user_id is not null
    join tags tt on tt.user_id = t.user_id
    join pedidos pe on pe.tag_id = tt.id and pe.id <> p.id and pe.status = 'entregue' and pe.revenda_id is not null
   where p.id = p_pedido_id
$$;

-- ---------------------------------------------------------------------
-- Montar as opções: o preço de cada depósito já sai com o desconto de cliente fiel
-- ---------------------------------------------------------------------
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
  v_fieis uuid[];
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return 0; end if;
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'aguardando_aceite') then return 0; end if;
  select coalesce(p.lat, t.lat), coalesce(p.lng, t.lng) into v_lat, v_lng from tags t where t.id = p.tag_id;

  -- As opções antigas que ninguém escolheu saem; as novas são calculadas de novo
  delete from ofertas where pedido_id = p.id and status = 'pendente';

  -- O depósito que fez a última entrega a este cliente (se ele não pediu para não mostrar)
  v_ultimo := public._ultimo_deposito_do_cliente(p.id);
  -- Depósitos de que o cliente já comprou (para o desconto de cliente fiel)
  v_fieis := public._depositos_do_cliente(p.id);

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
  ), base as (
    select a.id, a.km, public._preco_pedido(a.precos, p.itens) as cheio,
           case when a.id = any (v_fieis) then public._desconto_pedido(a.precos, p.itens) else 0 end as desconto,
           public._tempo_previsto(a.id, a.regiao, a.km::numeric) as minutos,
           public._taxa_aceite(a.id) as taxa, random() as sorte
      from perto a
     where public._vende_tudo(a.tipos_botijao, p.itens) and public._no_horario(a.horarios)
       and public._preco_pedido(a.precos, p.itens) is not null
       and public._pendentes_revenda(a.id) < v_max_pend
  ), aptos as (
    -- O desconto nunca deixa o pedido de graça
    select b.*, least(b.desconto, b.cheio - 0.01) as desc_ok, b.cheio - least(b.desconto, b.cheio - 0.01) as valor from base b
  )
  select jsonb_object_agg(id, jsonb_build_object('km', round(km::numeric, 1), 'valor', valor, 'cheio', cheio,
                                                 'desconto', desc_ok, 'minutos', minutos)),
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
      v_selos := jsonb_set(v_selos, array[v_ultimo::text], '["ultimo_entregou"]'::jsonb);
      v_slots := v_slots || v_ultimo;
    end if;
  end if;

  foreach v_id in array v_slots loop
    c := v_dados -> v_id::text;
    v_faixa := public._faixa_tempo((c ->> 'minutos')::numeric);
    insert into ofertas (pedido_id, revenda_id, valor, valor_cheio, desconto_volta, tempo_estimado_min, tempo_de_min, km, selos)
    values (p.id, v_id, (c ->> 'valor')::numeric, (c ->> 'cheio')::numeric, (c ->> 'desconto')::numeric,
            v_faixa[2], v_faixa[1], (c ->> 'km')::numeric,
            array(select jsonb_array_elements_text(coalesce(v_selos -> v_id::text, '[]'::jsonb))));
  end loop;
  return cardinality(v_slots);
end $$;

-- O pedido guarda o desconto da opção aceita (o valor já vem com desconto da oferta)
create or replace function public._pedido_desconto_da_oferta()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.oferta_id is distinct from old.oferta_id then
    new.desconto_volta := coalesce((select desconto_volta from ofertas where id = new.oferta_id), 0);
  end if;
  return new;
end $$;
drop trigger if exists pedido_desconto_da_oferta on public.pedidos;
create trigger pedido_desconto_da_oferta before update of oferta_id on public.pedidos
  for each row execute function public._pedido_desconto_da_oferta();

-- ---------------------------------------------------------------------
-- Cliente: opções com o valor cheio e o desconto
-- ---------------------------------------------------------------------
create or replace function public.ofertas_do_pedido(p_pedido_id uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare v json;
begin
  if not public._sou_cliente_do_pedido(p_pedido_id) then
    raise exception 'pedido_inexistente';
  end if;

  -- Ordem: o da última entrega, o mais barato, o mais perto, o mais rápido e depois os demais
  select coalesce(json_agg(x order by x.ordem, x.valor), '[]'::json) into v from (
    select o.id, o.valor, o.valor_cheio, o.desconto_volta, o.tempo_estimado_min, o.tempo_de_min, o.status, o.criado_em,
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

-- ---------------------------------------------------------------------
-- Depósito: o desconto aparece no pedido, para o entregador cobrar o valor certo
-- ---------------------------------------------------------------------
drop function if exists public.pedidos_para_aceitar();
create function public.pedidos_para_aceitar()
returns table (pedido_id uuid, oferta_id uuid, bairro text, municipio text, distancia_km numeric, quantidade int, itens jsonb,
               valor numeric, tempo_de_min int, tempo_ate_min int, aceite_ate timestamptz, segundos_restantes int,
               servidor_agora timestamptz, pode_aceitar boolean, motivo text, desconto_volta numeric)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros; x record; v_ocupado boolean;
begin
  m := public._exigir_membro();
  v_ocupado := m.papel = 'entregador' and public._entregador_ocupado(m.id);
  for x in select o.pedido_id from ofertas o
            where o.revenda_id = m.revenda_id and o.status = 'aguardando_aceite' and o.aceite_ate + interval '5 seconds' < now() loop
    perform public._vencer_aceite(x.pedido_id);
  end loop;
  return query
  select p.id, o.id, p.bairro, p.municipio, o.km, p.quantidade, p.itens, o.valor, o.tempo_de_min, o.tempo_estimado_min,
         o.aceite_ate, greatest(0, extract(epoch from (o.aceite_ate - now())))::int, now(),
         not v_ocupado, case when v_ocupado then 'entrega_em_andamento' end, o.desconto_volta
    from ofertas o
    join pedidos p on p.id = o.pedido_id
   where o.revenda_id = m.revenda_id and o.status = 'aguardando_aceite' and p.status = 'aguardando_ofertas'
   order by o.aceite_ate;
end $$;

drop function if exists public.minhas_entregas();
create function public.minhas_entregas()
returns table (pedido_id uuid, status text, quantidade int, valor numeric, tempo_prometido_min int,
               aceito_em timestamptz, saiu_em timestamptz, prazo_em timestamptz, entregue_em timestamptz,
               endereco text, bairro text, municipio text, lat double precision, lng double precision,
               nome_cliente text, telefone_cliente text, entregador_membro_id uuid, entregador_telefone text,
               entregador_nome text, tentativas_codigo int, travado boolean, cancelado_por text,
               servidor_agora timestamptz, chegou_em timestamptz, token_entregador text, itens jsonb,
               entregador_aceitou_em timestamptz, desconto_volta numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro();
  -- Terminado o pedido, os dados do cliente saem daqui: ele pode já ter outro endereço
  return query
  select p.id, p.status, p.quantidade, p.valor, p.tempo_prometido_min,
         p.aceito_em, p.saiu_em, p.aceito_em + make_interval(mins => p.tempo_prometido_min), p.entregue_em,
         case when a.aberto then t.endereco_completo end, coalesce(p.bairro, t.bairro), coalesce(p.municipio, t.municipio),
         case when a.aberto then t.lat end, case when a.aberto then t.lng end,
         case when a.aberto then t.nome_cliente end, case when a.aberto then t.telefone_cliente end, p.entregador_membro_id, e.telefone, coalesce(p.entregador_nome, e.nome),
         p.tentativas_codigo, p.travado_em is not null, p.cancelado_por, now(), p.chegou_em,
         case when p.status in ('oferta_escolhida','em_rota') and m.papel <> 'entregador' then p.token_entregador end,
         p.itens, p.entregador_aceitou_em, p.desconto_volta
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select p.status in ('oferta_escolhida','em_rota') as aberto) a
    left join revenda_membros e on e.id = p.entregador_membro_id
   where p.revenda_id = m.revenda_id
     and (p.status in ('oferta_escolhida','em_rota')
          or (p.status in ('entregue','cancelado')
              and coalesce(p.entregue_em, p.cancelado_em) > now() - interval '24 hours'))
     -- Entregador: as dele e as ainda sem entregador (pode pegar)
     and (m.papel <> 'entregador' or p.entregador_membro_id = m.id
          or (p.entregador_membro_id is null and p.status in ('oferta_escolhida','em_rota')))
   order by case when p.status in ('oferta_escolhida','em_rota') then 0 else 1 end, p.aceito_em;
end $$;

-- Link do entregador: também mostra o desconto
create or replace function public.entrega_por_link(p_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare p pedidos; t tags; v_rev text;
begin
  select * into p from pedidos where id = public._pedido_do_link(p_token);
  if not found then return null; end if;
  select nome into v_rev from revendas where id = p.revenda_id;
  if p.status not in ('oferta_escolhida','em_rota') then
    return json_build_object('status', p.status, 'revenda_nome', v_rev);
  end if;
  select * into t from tags where id = p.tag_id;
  return json_build_object(
    'status', p.status, 'revenda_nome', v_rev, 'quantidade', p.quantidade, 'itens', p.itens, 'valor', p.valor,
    'desconto_volta', p.desconto_volta,
    'nome_cliente', t.nome_cliente, 'telefone_cliente', t.telefone_cliente,
    'endereco', t.endereco_completo, 'lat', t.lat, 'lng', t.lng,
    'prazo_em', p.aceito_em + make_interval(mins => p.tempo_prometido_min),
    'saiu_em', p.saiu_em, 'chegou_em', p.chegou_em, 'travado', p.travado_em is not null,
    'servidor_agora', now());
end $$;

revoke execute on function public._desconto_pedido(jsonb, jsonb), public._depositos_do_cliente(uuid),
  public._pedido_desconto_da_oferta() from public, anon, authenticated;
revoke execute on function public.pedidos_para_aceitar(), public.minhas_entregas() from public, anon;
grant execute on function public.pedidos_para_aceitar(), public.minhas_entregas() to authenticated;
