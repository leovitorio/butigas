-- =====================================================================
-- Butigás · 29 · Valores das ofertas configurados pelo dono
-- Para cada tipo de botijão: o valor que já vem na oferta e o mínimo. O atendente
-- pode baixar o valor até o mínimo (o banco recusa abaixo dele); o dono não tem limite.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.revendas add column if not exists precos jsonb;

-- Soma do mínimo de cada botijão do pedido; nulo se algum tipo do pedido não tem mínimo
create or replace function public._minimo_oferta(p_precos jsonb, p_itens jsonb, p_quantidade int)
returns numeric language sql immutable as $$
  select case when bool_and(p_precos -> (i ->> 'tipo') ->> 'minimo' is not null)
              then sum((p_precos -> (i ->> 'tipo') ->> 'minimo')::numeric * (i ->> 'quantidade')::int) end
    from jsonb_array_elements(coalesce(p_itens, jsonb_build_array(jsonb_build_object('tipo', 'P13', 'quantidade', p_quantidade)))) i
$$;

-- O dono salva os valores: { "P13": { "valor": 120, "minimo": 110 }, ... }
create or replace function public.definir_precos(p_precos jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; k text; v jsonb; v_valor numeric; v_min numeric; v_ok jsonb := '{}'::jsonb;
begin
  m := public._exigir_membro(array['dono']);
  if jsonb_typeof(p_precos) = 'null' then p_precos := null; end if;
  if p_precos is not null and jsonb_typeof(p_precos) <> 'object' then raise exception 'dados_invalidos'; end if;
  for k, v in select * from jsonb_each(coalesce(p_precos, '{}'::jsonb)) loop
    if k not in ('P5','P8','P13','P45') or jsonb_typeof(v) <> 'object' then raise exception 'dados_invalidos'; end if;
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

create or replace function public.enviar_oferta(p_pedido_id uuid, p_valor numeric, p_tempo_min int)
returns json language plpgsql security definer set search_path = public as $$
declare
  m revenda_membros;
  r revendas;
  p pedidos;
  t tags;
  v_n int;
  v_id uuid;
  v_min numeric;
begin
  m := public._exigir_membro(array['dono','atendente']);
  if p_valor is null or p_valor <= 0 or p_valor > 20000 then raise exception 'valor_invalido'; end if;
  if p_tempo_min is null or p_tempo_min not between 5 and 240 then raise exception 'tempo_invalido'; end if;

  select * into r from revendas where id = m.revenda_id for update;
  if not r.ativa then raise exception 'sem_acesso_empresa'; end if;
  if r.bloqueada_financeiro then raise exception 'bloqueada_financeiro'; end if;
  if not (r.atendendo and public._no_horario(r.horarios)) then raise exception 'revenda_fechada'; end if;
  if public._pendentes_revenda(r.id) >= cfg_num('max_pendentes_revenda', 5) then
    raise exception 'limite_pendentes';
  end if;

  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  if p.status <> 'aguardando_ofertas' then raise exception 'pedido_indisponivel'; end if;
  if now() >= p.ofertas_ate then raise exception 'janela_encerrada'; end if;

  if not public._vende_tudo(r.tipos_botijao, p.itens) then raise exception 'tipo_nao_vendido'; end if;
  -- O atendente pode baixar o valor só até o mínimo que o dono configurou
  if m.papel = 'atendente' then
    v_min := public._minimo_oferta(r.precos, p.itens, p.quantidade);
    if v_min is not null and round(p_valor, 2) < v_min then raise exception 'abaixo_do_minimo'; end if;
  end if;
  select * into t from tags where id = p.tag_id;
  if public.distancia_km(r.lat, r.lng, t.lat, t.lng) > least(r.raio_km, p.raio_km) then raise exception 'fora_do_raio'; end if;

  if exists (select 1 from ofertas where pedido_id = p.id and revenda_id = r.id) then
    raise exception 'ja_ofertou';
  end if;
  select count(*) into v_n from ofertas where pedido_id = p.id and status <> 'expirada';
  if v_n >= cfg_num('max_ofertas_pedido', 3) then raise exception 'ofertas_esgotadas'; end if;

  insert into ofertas (pedido_id, revenda_id, membro_id, valor, tempo_estimado_min)
  values (p.id, r.id, m.id, round(p_valor, 2), p_tempo_min)
  returning id into v_id;

  return json_build_object('ok', true, 'oferta_id', v_id);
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
                                 'atendendo', r.atendendo, 'horarios', r.horarios,
                                 'no_horario', public._no_horario(r.horarios),
                                 'aberta_agora', (r.atendendo and public._no_horario(r.horarios))),
    'pendentes', public._pendentes_revenda(r.id),
    'max_pendentes', cfg_num('max_pendentes_revenda', 5));
end $$;

revoke execute on function public._minimo_oferta(jsonb, jsonb, int), public.definir_precos(jsonb) from public, anon, authenticated;
grant execute on function public.definir_precos(jsonb) to authenticated;
