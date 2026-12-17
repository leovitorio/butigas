-- =====================================================================
-- Butigás · 38 · Busca direto nos depósitos aptos, de 5 em 5 km até 100 km
-- Só entram na busca os depósitos que atendem o pedido inteiro (gás, água ou os dois),
-- abertos agora e com raio de entrega que alcança o cliente.
-- 1) O pedido começa no anel do depósito apto mais próximo (não espera anéis vazios).
-- 2) A cada passo (45 s sem oferta), salta para o anel do próximo depósito apto.
-- 3) Sem nenhum apto adiante, avança de 5 em 5 km até 100 km (pega quem abrir depois).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
insert into public.config (chave, valor, descricao) values
  ('passo_busca_km', '5', 'Tamanho de cada anel da busca (km)'),
  ('raio_maximo_busca_km', '100', 'Até onde a busca chega (km); o maior raio de entrega de um depósito é 100 km')
on conflict (chave) do nothing;

-- Anéis da busca: 5, 10, 15 … até 100 km
create or replace function public._raios_busca()
returns numeric[] language sql stable security definer set search_path = public as $$
  select array_agg(x::numeric order by x)
    from generate_series(greatest(cfg_num('passo_busca_km', 5), 1)::int,
                         least(greatest(cfg_num('raio_maximo_busca_km', 100), 5), 100)::int,
                         greatest(cfg_num('passo_busca_km', 5), 1)::int) x
$$;

-- Anel que contém uma distância (12 km -> 15 km); nulo se passar do máximo
create or replace function public._anel_de(p_km double precision)
returns numeric language sql stable security definer set search_path = public as $$
  select min(x) from unnest(public._raios_busca()) x where p_km is not null and x >= p_km
$$;

-- Distância do depósito apto mais próximo além de p_acima km: aberto agora, sem bloqueio,
-- com os documentos (atendendo), que vende tudo do pedido e cujo raio de entrega alcança o cliente.
-- Só a conta de distância (barata) para todos; horário e itens só para os que estão no alcance.
create or replace function public._apto_mais_proximo(p_lat double precision, p_lng double precision, p_itens jsonb, p_acima numeric)
returns double precision language sql stable security definer set search_path = public as $$
  with perto as materialized (
    select d.km, r.tipos_botijao, r.horarios
      from revendas r
      cross join lateral (select public.distancia_km(r.lat, r.lng, p_lat, p_lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and abs(r.lat - p_lat) <= r.raio_km / 111.0
       and d.km > coalesce(p_acima, 0) and d.km <= r.raio_km)
  select km from perto
   where public._vende_tudo(perto.tipos_botijao, p_itens) and public._no_horario(perto.horarios)
   order by km limit 1
$$;

-- Próximo anel: o do próximo depósito apto; sem nenhum adiante, o anel seguinte (de 5 em 5)
create or replace function public._proximo_raio(p public.pedidos)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(
    public._anel_de(public._apto_mais_proximo(t.lat, t.lng, p.itens, p.raio_km)),
    (select min(x) from unnest(public._raios_busca()) x where x > p.raio_km))
    from tags t where t.id = p.tag_id
$$;

create or replace function public.criar_pedido(p_tag_codigo text, p_itens jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  t tags;
  r record;
  v_qtd_hora int;
  v_id uuid;
  v_ate timestamptz;
  v_raio numeric;
  v_itens jsonb;
  v_total int;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  v_itens := public._conferir_itens(p_itens);
  select sum((i ->> 'quantidade')::int) into v_total from jsonb_array_elements(v_itens) i;

  -- Lock na tag: serializa pedidos simultâneos da mesma casa
  select * into t from tags where codigo = upper(trim(p_tag_codigo)) for update;
  if not found then raise exception 'tag_inexistente'; end if;
  if t.status = 'bloqueada' then raise exception 'tag_bloqueada'; end if;
  if t.status <> 'ativa' then raise exception 'tag_nao_ativada'; end if;
  if t.user_id is distinct from v_uid then raise exception 'aparelho_nao_verificado'; end if;

  -- Fecha pedidos parados desta tag antes de checar o "em aberto"
  for r in select id from pedidos where tag_id = t.id and status = 'aguardando_ofertas' loop
    perform public._expirar_pedido(r.id);
  end loop;

  if exists (select 1 from pedidos where tag_id = t.id
              and status in ('aguardando_ofertas','oferta_escolhida','em_rota')) then
    raise exception 'pedido_em_aberto';
  end if;

  select count(*) into v_qtd_hora from pedidos
   where tag_id = t.id and criado_em > now() - interval '1 hour';
  if v_qtd_hora >= cfg_num('max_pedidos_hora_tag', 4) then
    raise exception 'muitos_pedidos';
  end if;

  v_ate := now() + make_interval(mins => cfg_num('janela_ofertas_min', 3)::int);
  -- Começa no anel do depósito apto mais próximo (sem esperar anéis vazios); sem nenhum, no primeiro anel
  v_raio := coalesce(public._anel_de(public._apto_mais_proximo(t.lat, t.lng, v_itens, 0)), (public._raios_busca())[1]);
  insert into pedidos (tag_id, quantidade, itens, bairro, municipio, lat, lng, ofertas_ate, raio_km, raio_atualizado_em)
  values (t.id, v_total, v_itens, t.bairro, t.municipio, t.lat, t.lng, v_ate, v_raio, now())
  returning id into v_id;

  -- Primeiro anel: as revendas mais próximas, até o primeiro raio
  insert into pedidos_feed (pedido_id, raio_de, raio_ate) values (v_id, 0, v_raio);

  return json_build_object('pedido_id', v_id, 'ofertas_ate', v_ate, 'raio_km', v_raio);
end $$;

create or replace function public.pedido_do_cliente(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_nome text;
  v_aberto boolean;
  v_prazo timestamptz;
  v_tol interval := make_interval(mins => cfg_num('tolerancia_atraso_min', 15)::int);
  v_pode_cancelar boolean;
  v_prox numeric;
begin
  if not public._sou_cliente_do_pedido(p_pedido_id) then
    raise exception 'pedido_inexistente';
  end if;

  perform public._expirar_pedido(p_pedido_id);
  select * into p from pedidos where id = p_pedido_id;
  select nome into v_nome from revendas where id = p.revenda_id;

  if p.status = 'aguardando_ofertas' then v_prox := public._proximo_raio(p); end if;
  v_aberto := p.status in ('oferta_escolhida','em_rota');
  v_prazo  := p.aceito_em + make_interval(mins => coalesce(p.tempo_prometido_min, 0));
  v_pode_cancelar := p.status in ('aguardando_ofertas','oferta_escolhida')
                     or (p.status = 'em_rota' and now() > v_prazo + v_tol);

  return json_build_object(
    'id', p.id,
    'status', p.status,
    'quantidade', p.quantidade,
    'itens', p.itens,
    'criado_em', p.criado_em,
    'ofertas_ate', p.ofertas_ate,
    'escolha_ate', p.ofertas_ate + make_interval(mins => cfg_num('escolha_ofertas_min', 10)::int),
    'servidor_agora', now(),
    'revenda_nome', v_nome,
    'valor', p.valor,
    'tempo_prometido_min', p.tempo_prometido_min,
    'aceito_em', p.aceito_em,
    'saiu_em', p.saiu_em,
    'chegou_em', p.chegou_em,
    'entregue_em', p.entregue_em,
    'prazo_em', v_prazo,
    'cancelavel_em', case when p.status = 'em_rota' then v_prazo + v_tol end,
    'codigo_entrega', case when v_aberto then p.codigo_entrega end,
    'token_acompanhamento', p.token_acompanhamento,
    'pode_cancelar', v_pode_cancelar,
    'motivo_cancelamento', p.motivo_cancelamento,
    'raio_km', p.raio_km,
    -- Anéis mostrados ao cliente: até 3 já percorridos (o atual incluído) e o próximo
    'raios', (select array_agg(x order by x) from (
                (select x from unnest(public._raios_busca()) x where x <= p.raio_km order by x desc limit 3)
                union select v_prox where v_prox is not null) a),
    'proximo_raio_em', case when v_prox is not null
                            then p.raio_atualizado_em + make_interval(secs => greatest(cfg_num('passo_raio_seg', 45)::int, 10)) end);
end $$;

revoke execute on function public._anel_de(double precision), public._apto_mais_proximo(double precision, double precision, jsonb, numeric)
  from public, anon, authenticated;
