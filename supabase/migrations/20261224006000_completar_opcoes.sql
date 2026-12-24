-- =====================================================================
-- Nova busca completa as opções do cliente
-- Enquanto o cliente tem menos de 3 opções (e não escolheu nenhuma), o app procura
-- de novo a cada minuto. As opções que ele já vê continuam. Se aparecer depósito
-- novo, ele entra até completar as 3. Se houver mais candidatos que vagas, os novos
-- e os que já estavam disputam as vagas pelo menor preço e, no empate, pela menor
-- distância. O cartão "Entregou da última vez" não entra na conta e não sai.
-- =====================================================================

-- Selos das opções em aberto, recalculados entre as que ficaram
create or replace function public._selos_ofertas(p_pedido_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_barato uuid; v_perto uuid; v_rapido uuid;
begin
  select id into v_barato from ofertas where pedido_id = p_pedido_id and status = 'pendente' order by valor, km nulls last limit 1;
  select id into v_perto from ofertas where pedido_id = p_pedido_id and status = 'pendente' order by km nulls last, valor limit 1;
  select id into v_rapido from ofertas where pedido_id = p_pedido_id and status = 'pendente' order by tempo_estimado_min, valor, km nulls last limit 1;
  update ofertas o
     set selos = array_remove(array[
                   case when 'ultimo_entregou' = any (coalesce(o.selos, '{}')) then 'ultimo_entregou' end,
                   case when o.id = v_barato then 'mais_barato' end,
                   case when o.id = v_perto then 'mais_perto' end,
                   case when o.id = v_rapido then 'mais_rapido' end], null)
   where o.pedido_id = p_pedido_id and o.status = 'pendente';
end $$;

create or replace function public._completar_ofertas(p_pedido_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_lat double precision;
  v_lng double precision;
  v_n int := least(greatest(cfg_num('ofertas_por_vez', 3)::int, 1), 5);
  v_tem int;
  v_fieis uuid[];
  v_top uuid[];
  v_novos int := 0;
  c record;
  v_faixa int[];
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return 0; end if;
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'aguardando_aceite') then return 0; end if;
  select count(*) into v_tem from ofertas
   where pedido_id = p.id and status = 'pendente' and not ('ultimo_entregou' = any (coalesce(selos, '{}')));
  -- Sem nenhuma opção, a busca normal monta tudo; com as vagas cheias, nada muda
  if v_tem = 0 or v_tem >= v_n then return 0; end if;
  select coalesce(p.lat, t.lat), coalesce(p.lng, t.lng) into v_lat, v_lng from tags t where t.id = p.tag_id;
  v_fieis := public._depositos_do_cliente(p.id);

  create temp table if not exists _cand (revenda_id uuid, km numeric, valor numeric, cheio numeric, desconto numeric, minutos numeric, novo boolean) on commit drop;
  truncate _cand;

  -- Depósitos que ainda não apareceram para este pedido (os mesmos critérios da busca normal)
  insert into _cand
  with perto as materialized (
    select r.id, r.regiao, r.precos, r.tipos_botijao, r.horarios, d.km
      from revendas r
      cross join lateral (select public.distancia_km(r.lat, r.lng, v_lat, v_lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and abs(r.lat - v_lat) <= r.raio_km / 111.0
       and d.km <= r.raio_km
       and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.revenda_id = r.id)
     order by d.km
     limit 40
  ), base as (
    select a.id, a.km, public._preco_pedido(a.precos, p.itens) as cheio,
           case when a.id = any (v_fieis) then public._desconto_pedido(a.precos, p.itens) else 0 end as desconto,
           public._tempo_previsto(a.id, a.regiao, a.km::numeric) as minutos
      from perto a
     where public._vende_tudo(a.tipos_botijao, p.itens) and public._no_horario(a.horarios)
       and public._preco_pedido(a.precos, p.itens) is not null
       and public._pendentes_revenda(a.id) < public._limite_pendentes(a.id)
  )
  select b.id, round(b.km::numeric, 1), b.cheio - least(b.desconto, b.cheio - 0.01), b.cheio, least(b.desconto, b.cheio - 0.01), b.minutos, true
    from base b;

  if not exists (select 1 from _cand) then return 0; end if;

  -- As que o cliente já vê disputam junto
  insert into _cand
  select o.revenda_id, o.km, o.valor, o.valor_cheio, o.desconto_volta, null, false
    from ofertas o
   where o.pedido_id = p.id and o.status = 'pendente' and not ('ultimo_entregou' = any (coalesce(o.selos, '{}')));

  select array_agg(revenda_id) into v_top
    from (select revenda_id from _cand order by valor, km nulls last, novo limit v_n) x;

  -- Quem perdeu a vaga sai das opções (só acontece quando há mais candidatos que vagas)
  delete from ofertas
   where pedido_id = p.id and status = 'pendente'
     and not ('ultimo_entregou' = any (coalesce(selos, '{}')))
     and not (revenda_id = any (v_top));

  for c in select * from _cand where novo and revenda_id = any (v_top) loop
    v_faixa := public._faixa_tempo(c.minutos);
    insert into ofertas (pedido_id, revenda_id, valor, valor_cheio, desconto_volta, tempo_estimado_min, tempo_de_min, km, selos)
    values (p.id, c.revenda_id, c.valor, c.cheio, c.desconto, v_faixa[2], v_faixa[1], c.km, '{}')
    on conflict (pedido_id, revenda_id) do nothing;
    v_novos := v_novos + 1;
  end loop;

  perform public._selos_ofertas(p.id);
  return v_novos;
end $$;

-- O cron de minuto em minuto também completa as opções
create or replace function public._expirar_pedidos()
returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  -- Aceites vencidos: o cliente recebe novas opções
  for r in select distinct pedido_id from ofertas where status = 'aguardando_aceite' and aceite_ate < now() loop
    perform public._vencer_aceite(r.pedido_id);
  end loop;
  -- Sem nenhuma opção ainda: tenta de novo (pode ter aberto ou liberado um depósito)
  for r in select p.id from pedidos p
            where p.status = 'aguardando_ofertas' and p.ofertas_ate > now()
              and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.status in ('pendente','aguardando_aceite')) loop
    perform public._gerar_ofertas(r.id);
  end loop;
  -- Com menos opções que as vagas: procura depósitos novos para completar
  for r in select p.id from pedidos p
            where p.status = 'aguardando_ofertas'
              and exists (select 1 from ofertas o where o.pedido_id = p.id and o.status = 'pendente')
              and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.status = 'aguardando_aceite') loop
    perform public._completar_ofertas(r.id);
  end loop;
  for r in select id from pedidos where status = 'aguardando_ofertas' and ofertas_ate < now() loop
    if public._expirar_pedido(r.id) then n := n + 1; end if;
  end loop;
  delete from notificacoes where tipo in ('pedido_novo','pedido_para_aceitar') and criado_em < now() - interval '30 minutes';
  return n;
end $$;

revoke execute on function public._selos_ofertas(uuid), public._completar_ofertas(uuid), public._expirar_pedidos()
  from public, anon, authenticated;
