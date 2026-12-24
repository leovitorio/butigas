-- =====================================================================
-- Butigás · Limite de pedidos em aberto acompanha a equipe
-- Pedidos em aberto (aceitos e ainda não entregues) que um depósito pode ter ao mesmo tempo:
-- entregas_por_entregador (3) × entregadores ativos. Sem entregador, quem entrega é o dono
-- (ou um atendente) e conta como 1: limite de 3. Ex.: 2 entregadores = 6; 4 = 12.
-- Substitui o limite fixo de 5 (max_pendentes_revenda), que sai do config.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public._limite_pendentes(p_revenda_id uuid)
returns int language sql stable security definer set search_path = public as $$
  select greatest(cfg_num('entregas_por_entregador', 3)::int, 1)
         * greatest((select count(*)::int from revenda_membros
                      where revenda_id = p_revenda_id and ativo and papel = 'entregador'), 1)
$$;
revoke execute on function public._limite_pendentes(uuid) from public, anon, authenticated;

update public.config set descricao = 'Quantas entregas em andamento cada entregador pode ter ao mesmo tempo. O depósito pode ter este número × entregadores ativos (sem entregador, conta 1) de pedidos em aberto'
 where chave = 'entregas_por_entregador';
delete from public.config where chave = 'max_pendentes_revenda';

create or replace function public._gerar_ofertas(p_pedido_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_lat double precision;
  v_lng double precision;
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
       and public._pendentes_revenda(a.id) < public._limite_pendentes(a.id)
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

create or replace function public.aceitar_oferta(p_oferta_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_rev_id uuid;
  v_ped_id uuid;
  r revendas;
  p pedidos;
  o ofertas;
  v_dono uuid;
  v_escolha interval := make_interval(mins => cfg_num('escolha_ofertas_min', 10)::int);
  v_ate timestamptz;
  v_erro text;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;

  select revenda_id, pedido_id into v_rev_id, v_ped_id from ofertas where id = p_oferta_id;
  if v_rev_id is null then raise exception 'oferta_inexistente'; end if;
  select t.user_id into v_dono from pedidos pp join tags t on t.id = pp.tag_id where pp.id = v_ped_id;
  if v_dono is distinct from v_uid then raise exception 'oferta_inexistente'; end if;

  select * into r from revendas where id = v_rev_id;
  select * into p from pedidos  where id = v_ped_id for update;
  select * into o from ofertas  where id = p_oferta_id for update;

  perform public._vencer_aceite(p.id);
  select * into p from pedidos where id = v_ped_id;
  if p.status <> 'aguardando_ofertas' or now() > p.ofertas_ate + v_escolha then
    return json_build_object('ok', false, 'erro', 'pedido_indisponivel');
  end if;
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'aguardando_aceite') then
    return json_build_object('ok', false, 'erro', 'aguardando_aceite');
  end if;
  select * into o from ofertas where id = p_oferta_id;
  if o.status <> 'pendente' then return json_build_object('ok', false, 'erro', 'oferta_indisponivel'); end if;

  -- O depósito ainda pode atender? Se não, sai das opções (e, sem nenhuma, o app monta outras)
  v_erro := case
    when not r.ativa or r.bloqueada_financeiro or not r.atendendo or not public._no_horario(r.horarios) then 'revenda_indisponivel'
    when public._pendentes_revenda(r.id) >= public._limite_pendentes(r.id) then 'revenda_lotada' end;
  if v_erro is not null then
    update ofertas set status = 'nao_aceita', motivo = v_erro where id = o.id;
    if not exists (select 1 from ofertas where pedido_id = p.id and status = 'pendente') then
      perform public._gerar_ofertas(p.id);
    end if;
    return json_build_object('ok', false, 'erro', v_erro);
  end if;

  v_ate := now() + make_interval(secs => greatest(cfg_num('prazo_aceite_seg', 60)::int, 15));
  update ofertas set status = 'aguardando_aceite', escolhida_em = now(), aceite_ate = v_ate where id = o.id;

  perform public._avisar_escolha(r.id, 'Novo pedido para você! Aceite em até ' || greatest(round(cfg_num('prazo_aceite_seg', 60) / 60.0), 1)::int || ' min',
    public._botijoes(p.itens, p.quantidade) || ' em ' || coalesce(p.bairro, 'bairro não informado') || ' · '
      || replace(coalesce(o.km, 0)::text, '.', ',') || ' km · ' || public._moeda(o.valor) || '.');

  return json_build_object('ok', true, 'pedido_id', p.id, 'aceite_ate', v_ate, 'servidor_agora', now());
end $$;

create or replace function public.aceitar_pedido(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  m revenda_membros;
  r revendas;
  p pedidos;
  o ofertas;
  v_codigo text;
  v_token text;
begin
  m := public._exigir_membro();
  -- O depósito primeiro: dois aceites dele ao mesmo tempo (pedidos diferentes) passam um de cada vez
  -- (no key update: não bloqueia as opções novas que outras rotinas criam para este depósito)
  select * into r from revendas where id = m.revenda_id for no key update;
  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;

  select * into o from ofertas
   where pedido_id = p.id and revenda_id = r.id and status = 'aguardando_aceite' for update;
  if not found then
    if p.revenda_id = r.id and p.status in ('oferta_escolhida','em_rota','entregue') then
      return json_build_object('ok', false, 'erro', 'ja_aceito');
    end if;
    return json_build_object('ok', false, 'erro', 'pedido_indisponivel');
  end if;
  -- 5 segundos de tolerância para o toque que saiu no último instante
  if now() > o.aceite_ate + interval '5 seconds' then
    perform public._vencer_aceite(p.id);
    return json_build_object('ok', false, 'erro', 'prazo_aceite_encerrado');
  end if;
  -- Entregador com entrega em andamento só aceita outra depois de finalizar (o pedido continua esperando os outros)
  if m.papel = 'entregador' and public._entregador_ocupado(m.id) then
    return json_build_object('ok', false, 'erro', 'entrega_em_andamento');
  end if;
  if r.bloqueada_financeiro or not r.ativa then
    update ofertas set status = 'nao_aceita', motivo = 'revenda_indisponivel' where id = o.id;
    perform public._nova_rodada(p.id, r.nome);
    return json_build_object('ok', false, 'erro', 'bloqueada_financeiro');
  end if;
  if public._pendentes_revenda(r.id) >= public._limite_pendentes(r.id) then
    update ofertas set status = 'nao_aceita', motivo = 'revenda_lotada' where id = o.id;
    perform public._nova_rodada(p.id, r.nome);
    return json_build_object('ok', false, 'erro', 'limite_pendentes');
  end if;

  v_codigo := public._codigo_4_digitos();
  v_token  := public._token_hex();
  update pedidos set
    status = 'oferta_escolhida',
    revenda_id = r.id,
    oferta_id = o.id,
    valor = o.valor,
    tempo_prometido_min = o.tempo_estimado_min,
    distancia_km = o.km,
    codigo_entrega = v_codigo,
    token_acompanhamento = v_token,
    token_entregador = public._token_hex(),
    aceito_em = now(),
    -- Quem aceitou sendo entregador já fica com a entrega
    entregador_membro_id = case when m.papel = 'entregador' then m.id end,
    entregador_aceitou_em = case when m.papel = 'entregador' then now() end
  where id = p.id;

  update ofertas set status = 'aceita' where id = o.id;
  update ofertas set status = 'recusada' where pedido_id = p.id and id <> o.id and status = 'pendente';

  return json_build_object('ok', true, 'pedido_id', p.id);
end $$;

create or replace function public.meu_perfil_empresa()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas;
begin
  select * into m from public._membro_atual();
  if m.id is null then return null; end if;
  select * into r from revendas where id = m.revenda_id;
  return json_build_object(
    'membro_id', m.id, 'papel', m.papel, 'telefone', m.telefone, 'nome', m.nome,
    'revenda', json_build_object('id', r.id, 'nome', r.nome, 'telefone_principal', r.telefone_principal, 'regiao', r.regiao, 'endereco', r.endereco, 'municipio', r.municipio, 'raio_km', r.raio_km, 'lat', r.lat, 'lng', r.lng,
                                 'bloqueada_financeiro', r.bloqueada_financeiro,
                                 'tipos_botijao', r.tipos_botijao, 'precos', r.precos,
                                 'cnpj', r.cnpj, 'registro_anp', r.registro_anp,
                                 'documentos_ok', public._documentos_completos(r.cnpj, r.registro_anp, r.tipos_botijao),
                                 'anp_obrigatorio', not public._so_agua_tipos(r.tipos_botijao),
                                 'documentos_ate', r.documentos_ate,
                                 'atendendo', r.atendendo, 'horarios', r.horarios,
                                 'no_horario', public._no_horario(r.horarios),
                                 'aberta_agora', (r.atendendo and public._no_horario(r.horarios))),
    'pendentes', public._pendentes_revenda(r.id),
    'max_pendentes', public._limite_pendentes(r.id));
end $$;
