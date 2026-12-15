-- =====================================================================
-- Butigás · 04 · RPCs da empresa (revenda)
-- =====================================================================

-- Exige membro ativo; opcionalmente restringe papéis
create or replace function public._exigir_membro(p_papeis text[] default null)
returns public.revenda_membros language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  select * into m from public._membro_atual();
  if m.id is null then raise exception 'sem_acesso_empresa'; end if;
  if p_papeis is not null and not (m.papel = any (p_papeis)) then
    raise exception 'sem_permissao';
  end if;
  return m;
end $$;

-- ---------------------------------------------------------------------
-- Perfil e acessos
-- ---------------------------------------------------------------------
create or replace function public.meu_perfil_empresa()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas;
begin
  select * into m from public._membro_atual();
  if m.id is null then return null; end if;
  select * into r from revendas where id = m.revenda_id;
  return json_build_object(
    'membro_id', m.id, 'papel', m.papel, 'telefone', m.telefone, 'nome', m.nome,
    'revenda', json_build_object('id', r.id, 'nome', r.nome, 'regiao', r.regiao, 'endereco', r.endereco, 'municipio', r.municipio, 'raio_km', r.raio_km,
                                 'bloqueada_financeiro', r.bloqueada_financeiro,
                                 'tipos_botijao', r.tipos_botijao,
                                 'atendendo', r.atendendo, 'horarios', r.horarios,
                                 'no_horario', public._no_horario(r.horarios),
                                 'aberta_agora', (r.atendendo and public._no_horario(r.horarios))),
    'pendentes', public._pendentes_revenda(r.id),
    'max_pendentes', cfg_num('max_pendentes_revenda', 5));
end $$;

-- Registra o aparelho; retorna true quando é um aparelho novo
create or replace function public.registrar_acesso(p_aparelho_id text, p_user_agent text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_novo boolean;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  if coalesce(length(p_aparelho_id), 0) not between 8 and 100 then raise exception 'aparelho_invalido'; end if;
  insert into acessos (user_id, revenda_id, aparelho_id, user_agent)
  values (auth.uid(), public._minha_revenda_id(), p_aparelho_id, left(p_user_agent, 300))
  on conflict (user_id, aparelho_id) do update set ultimo_acesso_em = now()
  returning (xmax = 0) into v_novo;
  return v_novo;
end $$;

create or replace function public.acessos_da_revenda()
returns table (telefone text, nome text, papel text, user_agent text, primeiro_acesso timestamptz, ultimo_acesso timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  return query
    select mb.telefone, mb.nome, mb.papel, a.user_agent, a.criado_em, a.ultimo_acesso_em
      from acessos a join revenda_membros mb on mb.user_id = a.user_id
     where mb.revenda_id = m.revenda_id
     order by a.criado_em desc
     limit 100;
end $$;

-- ---------------------------------------------------------------------
-- Painel de pedidos
-- ---------------------------------------------------------------------
drop function if exists public.pedidos_disponiveis();
create or replace function public.pedidos_disponiveis()
returns table (pedido_id uuid, bairro text, municipio text, distancia_km numeric, quantidade int,
               criado_em timestamptz, ofertas_ate timestamptz, segundos_restantes int, total_ofertas int,
               minha_oferta_valor numeric, minha_oferta_tempo int, minha_oferta_status text,
               pode_ofertar boolean, motivo text, itens jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  m revenda_membros;
  r revendas;
  v_pend int;
  v_max_pend int := cfg_num('max_pendentes_revenda', 5)::int;
  v_max_of int := cfg_num('max_ofertas_pedido', 3)::int;
begin
  m := public._exigir_membro();
  select * into r from revendas where id = m.revenda_id;
  v_pend := public._pendentes_revenda(r.id);

  return query
  select p.id, t.bairro, t.municipio, round(d.km::numeric, 1), p.quantidade,
         p.criado_em, p.ofertas_ate,
         greatest(0, extract(epoch from (p.ofertas_ate - now())))::int,
         oc.n, mo.valor, mo.tempo_estimado_min, mo.status,
         mt.motivo is null, mt.motivo, p.itens
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select public.distancia_km(r.lat, r.lng, t.lat, t.lng) as km) d
    cross join lateral (select count(*)::int as n from ofertas o
                         where o.pedido_id = p.id and o.status <> 'expirada') oc
    left join ofertas mo on mo.pedido_id = p.id and mo.revenda_id = r.id
    cross join lateral (select case
        when r.bloqueada_financeiro then 'bloqueada_financeiro'
        when m.papel = 'entregador' then 'papel'
        when mo.id is null and not (r.atendendo and public._no_horario(r.horarios)) then 'fechada'
        when mo.id is not null then 'ja_ofertou'
        when p.ofertas_ate <= now() then 'janela_encerrada'
        when v_pend >= v_max_pend then 'limite_pendentes'
        when oc.n >= v_max_of then 'ofertas_esgotadas'
        else null end as motivo) mt
   where p.status = 'aguardando_ofertas'
     and d.km <= least(r.raio_km, p.raio_km)
     and (public._vende_tudo(r.tipos_botijao, p.itens) or mo.id is not null)
     and (p.ofertas_ate > now() or (mo.id is not null and mo.status = 'pendente'))
   order by p.criado_em;
end $$;

-- ---------------------------------------------------------------------
-- Atendimento: dias e horários
-- ---------------------------------------------------------------------
drop function if exists public.definir_atendendo(boolean);

-- p_horarios: nulo (sem horário, atende a qualquer hora) ou
-- 7 itens de domingo a sábado: {"aberto": bool, "inicio": "HH:MM", "fim": "HH:MM"}
create or replace function public.definir_horarios(p_horarios jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; r revendas; d jsonb; v jsonb := '[]'::jsonb;
begin
  m := public._exigir_membro(array['dono']);
  if p_horarios is not null then
    if jsonb_typeof(p_horarios) <> 'array' or jsonb_array_length(p_horarios) <> 7 then
      raise exception 'horario_invalido';
    end if;
    for d in select * from jsonb_array_elements(p_horarios) loop
      if jsonb_typeof(d -> 'aberto') <> 'boolean'
         or coalesce(d ->> 'inicio', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
         or coalesce(d ->> 'fim', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        raise exception 'horario_invalido';
      end if;
      v := v || jsonb_build_array(jsonb_build_object('aberto', (d ->> 'aberto')::boolean,
                                                     'inicio', d ->> 'inicio', 'fim', d ->> 'fim'));
    end loop;
  end if;
  update revendas set horarios = case when p_horarios is null then null else v end
   where id = m.revenda_id returning * into r;
  return json_build_object('ok', true, 'horarios', r.horarios, 'aberta_agora', (r.atendendo and public._no_horario(r.horarios)));
end $$;

-- Tipos de botijão que a revenda vende: só chegam pedidos que ela atende inteiros
create or replace function public.definir_tipos_botijao(p_tipos text[])
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v text[];
begin
  m := public._exigir_membro(array['dono']);
  select array_agg(x order by n) into v
    from unnest(array['P5','P8','P13','P45']) with ordinality y(x, n) where x = any (p_tipos);
  if v is null or cardinality(v) <> (select count(distinct x) from unnest(p_tipos) x where x is not null) then
    raise exception 'tipo_invalido';
  end if;
  update revendas set tipos_botijao = v where id = m.revenda_id;
  return json_build_object('ok', true, 'tipos_botijao', v);
end $$;

-- ---------------------------------------------------------------------
-- enviar_oferta — locks: revenda -> pedido
-- ---------------------------------------------------------------------
create or replace function public.enviar_oferta(p_pedido_id uuid, p_valor numeric, p_tempo_min int)
returns json language plpgsql security definer set search_path = public as $$
declare
  m revenda_membros;
  r revendas;
  p pedidos;
  t tags;
  v_n int;
  v_id uuid;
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

-- ---------------------------------------------------------------------
-- Minhas entregas
-- ---------------------------------------------------------------------
drop function if exists public.minhas_entregas();
create or replace function public.minhas_entregas()
returns table (pedido_id uuid, status text, quantidade int, valor numeric, tempo_prometido_min int,
               aceito_em timestamptz, saiu_em timestamptz, prazo_em timestamptz, entregue_em timestamptz,
               endereco text, bairro text, municipio text, lat double precision, lng double precision,
               nome_cliente text, telefone_cliente text, entregador_membro_id uuid, entregador_telefone text,
               entregador_nome text, tentativas_codigo int, travado boolean, cancelado_por text,
               servidor_agora timestamptz, chegou_em timestamptz, token_entregador text, itens jsonb)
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
         case when a.aberto then t.nome_cliente end, case when a.aberto then t.telefone_cliente end, p.entregador_membro_id, e.telefone, e.nome,
         p.tentativas_codigo, p.travado_em is not null, p.cancelado_por, now(), p.chegou_em,
         case when p.status in ('oferta_escolhida','em_rota') and m.papel <> 'entregador' then p.token_entregador end,
         p.itens
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select p.status in ('oferta_escolhida','em_rota') as aberto) a
    left join revenda_membros e on e.id = p.entregador_membro_id
   where p.revenda_id = m.revenda_id
     and (p.status in ('oferta_escolhida','em_rota')
          or (p.status in ('entregue','cancelado')
              and coalesce(p.entregue_em, p.cancelado_em) > now() - interval '24 hours'))
     and (m.papel <> 'entregador' or p.entregador_membro_id = m.id)
   order by case when p.status in ('oferta_escolhida','em_rota') then 0 else 1 end, p.aceito_em;
end $$;

create or replace function public.atribuir_entregador(p_pedido_id uuid, p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro(array['dono','atendente']);
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.revenda_id is distinct from m.revenda_id then raise exception 'pedido_inexistente'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
  if p_membro_id is not null and not exists (
       select 1 from revenda_membros where id = p_membro_id and revenda_id = m.revenda_id and ativo) then
    raise exception 'membro_inexistente';
  end if;
  -- Trocar o entregador cancela o link que o anterior recebeu
  update pedidos set entregador_membro_id = p_membro_id,
                     token_entregador = case when p.entregador_membro_id is not null and p.entregador_membro_id is distinct from p_membro_id
                                             then public._token_hex() else token_entregador end
   where id = p.id;
  return json_build_object('ok', true);
end $$;

-- Avança a entrega. Usada pelo app (p_membro_id) e pelo link do entregador (nulo).
-- Repetir a etapa já feita não dá erro nem muda o horário.
create or replace function public._avancar_entrega(p_pedido_id uuid, p_etapa text, p_membro_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p pedidos;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
  if p_etapa = 'saiu' then
    update pedidos set status = 'em_rota', saiu_em = now(),
                       entregador_membro_id = coalesce(entregador_membro_id, p_membro_id)
     where id = p.id and status = 'oferta_escolhida';
  elsif p_etapa = 'chegou' then
    if p.status <> 'em_rota' then raise exception 'pedido_nao_editavel'; end if;
    update pedidos set chegou_em = now() where id = p.id and chegou_em is null;
  else
    raise exception 'acao_invalida';
  end if;
end $$;

create or replace function public._avancar_como_membro(p_pedido_id uuid, p_etapa text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro();
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.revenda_id is distinct from m.revenda_id then raise exception 'pedido_inexistente'; end if;
  if m.papel = 'entregador' and p.entregador_membro_id is distinct from m.id then raise exception 'sem_permissao'; end if;
  perform public._avancar_entrega(p.id, p_etapa, case when m.papel = 'entregador' then m.id end);
  return json_build_object('ok', true);
end $$;

create or replace function public.marcar_em_rota(p_pedido_id uuid)
returns json language sql security definer set search_path = public as $$
  select public._avancar_como_membro(p_pedido_id, 'saiu')
$$;

create or replace function public.marcar_chegada(p_pedido_id uuid)
returns json language sql security definer set search_path = public as $$
  select public._avancar_como_membro(p_pedido_id, 'chegou')
$$;

-- ---------------------------------------------------------------------
-- Lançamento de comissão (1 por pedido) e bloqueio por crédito
-- (definidas aqui porque confirmar_entrega depende delas; regras de
-- fatura ficam na migration de faturamento)
-- ---------------------------------------------------------------------
create or replace function public._recalcular_bloqueio(p_revenda_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_limite numeric;
  v_devedor numeric;
  v_atraso boolean;
  v_bloq boolean;
begin
  select limite_credito into v_limite from revendas where id = p_revenda_id;
  if not found then return false; end if;

  select coalesce(sum(valor), 0) into v_devedor from lancamentos
   where revenda_id = p_revenda_id and fatura_id is null;
  v_devedor := v_devedor + coalesce((select sum(valor_total) from faturas
                                      where revenda_id = p_revenda_id and status in ('aberta','vencida')), 0);

  v_atraso := exists (select 1 from faturas
                       where revenda_id = p_revenda_id and status in ('aberta','vencida')
                         and vencimento + cfg_num('carencia_dias', 2)::int < public._hoje_brt());

  v_bloq := v_atraso or v_devedor > v_limite;
  update revendas set bloqueada_financeiro = v_bloq
   where id = p_revenda_id and bloqueada_financeiro is distinct from v_bloq;
  return v_bloq;
end $$;

create or replace function public._criar_lancamento(p_pedido_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p pedidos;
begin
  select * into p from pedidos where id = p_pedido_id;
  insert into lancamentos (revenda_id, pedido_id, quantidade, valor)
  values (p.revenda_id, p.id, p.quantidade, case
    when p.itens is null then p.quantidade * public._comissao_do_tipo('P13')  -- pedido antigo, sem tipo
    else (select sum((i ->> 'quantidade')::int * public._comissao_do_tipo(i ->> 'tipo')) from jsonb_array_elements(p.itens) i) end)
  on conflict (pedido_id) do nothing;
  perform public._recalcular_bloqueio(p.revenda_id);
end $$;

-- ---------------------------------------------------------------------
-- confirmar_entrega: retorna json em vez de exception quando o código
-- está errado, para que tentativas_codigo não seja desfeito por rollback.
-- ---------------------------------------------------------------------
-- _confirmar_entrega é a regra; quem chama já conferiu a permissão (membro ou link).
create or replace function public._confirmar_entrega(p_pedido_id uuid, p_codigo text, p_lat double precision,
                                                     p_lng double precision, p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_max int := cfg_num('max_tentativas_codigo', 5)::int;
  v_tent int;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found then
    return json_build_object('ok', false, 'erro', 'pedido_inexistente');
  end if;
  if p.status = 'entregue' then
    return json_build_object('ok', false, 'erro', 'ja_entregue');
  end if;
  if p.status not in ('oferta_escolhida','em_rota') then
    return json_build_object('ok', false, 'erro', 'pedido_nao_editavel');
  end if;
  if p.travado_em is not null or p.tentativas_codigo >= v_max then
    return json_build_object('ok', false, 'erro', 'travado', 'restantes', 0);
  end if;

  if coalesce(regexp_replace(p_codigo, '[^0-9]', '', 'g'), '') <> p.codigo_entrega then
    v_tent := p.tentativas_codigo + 1;
    update pedidos set tentativas_codigo = v_tent,
                       travado_em = case when v_tent >= v_max then now() end
     where id = p.id;
    return json_build_object('ok', false,
                             'erro', case when v_tent >= v_max then 'travado' else 'codigo_incorreto' end,
                             'restantes', greatest(0, v_max - v_tent));
  end if;

  update pedidos set
    status = 'entregue',
    saiu_em = coalesce(saiu_em, now()),
    entregue_em = now(),
    entregue_por = case when p_membro_id is not null then auth.uid() end,
    entrega_lat = p_lat,
    entrega_lng = p_lng,
    entregador_membro_id = coalesce(entregador_membro_id, p_membro_id)
  where id = p.id;

  perform public._criar_lancamento(p.id);
  return json_build_object('ok', true);
end $$;

create or replace function public.confirmar_entrega(p_pedido_id uuid, p_codigo text,
                                                    p_lat double precision default null,
                                                    p_lng double precision default null)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro();
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.revenda_id is distinct from m.revenda_id then
    return json_build_object('ok', false, 'erro', 'pedido_inexistente');
  end if;
  if m.papel = 'entregador' and p.entregador_membro_id is distinct from m.id then
    return json_build_object('ok', false, 'erro', 'sem_permissao');
  end if;
  return public._confirmar_entrega(p.id, p_codigo, p_lat, p_lng, m.id);
end $$;

-- ---------------------------------------------------------------------
-- Desempenho (somente dono)
-- ---------------------------------------------------------------------
create or replace function public.desempenho_revenda()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; v json;
begin
  m := public._exigir_membro(array['dono']);

  with e as (
    select p.entregue_por, p.entregador_membro_id, p.tempo_prometido_min,
           extract(epoch from (p.entregue_em - p.aceito_em)) / 60.0 as real_min,
           row_number() over (order by p.entregue_em desc) as rn
      from pedidos p
     where p.revenda_id = m.revenda_id and p.status = 'entregue'
       and p.aceito_em is not null and p.entregue_em is not null
  ),
  blocos as (
    select case when rn <= 50 then 'atual' else 'anterior' end as bloco, *
      from e where rn <= 100
  ),
  resumo as (
    select bloco,
           count(*)::int as entregas,
           round((percentile_cont(0.5) within group (order by real_min))::numeric, 0) as mediana_min,
           round(100.0 * avg(case when real_min <= tempo_prometido_min then 1 else 0 end), 0) as pontualidade_pct,
           round((avg(real_min - tempo_prometido_min) filter (where real_min > tempo_prometido_min))::numeric, 0) as atraso_medio_min,
           round(avg(tempo_prometido_min)::numeric, 0) as prometido_medio_min
      from blocos group by bloco
  ),
  por_entregador as (
    select coalesce(mb.nome, mb.telefone, 'Sem registro') as entregador, mb.telefone,
           count(*)::int as entregas,
           round((percentile_cont(0.5) within group (order by b.real_min))::numeric, 0) as mediana_min,
           round(100.0 * avg(case when b.real_min <= b.tempo_prometido_min then 1 else 0 end), 0) as pontualidade_pct
      from blocos b
      left join revenda_membros mb on mb.id = b.entregador_membro_id
     where b.bloco = 'atual'
     group by mb.nome, mb.telefone
  )
  select json_build_object(
    'total_entregas', (select count(*) from e),
    'atual',    (select row_to_json(x) from resumo x where bloco = 'atual'),
    'anterior', (select row_to_json(x) from resumo x where bloco = 'anterior'),
    'por_entregador', coalesce((select json_agg(x order by x.entregas desc) from por_entregador x), '[]'::json),
    'cancelados_cliente_30d', (select count(*) from pedidos
                                where revenda_id = m.revenda_id and cancelado_por = 'cliente'
                                  and cancelado_em > now() - interval '30 days'),
    'trotes_30d', (select count(*) from pedidos
                    where revenda_id = m.revenda_id and cancelado_por = 'revenda_trote'
                      and cancelado_em > now() - interval '30 days'),
    'pendentes', public._pendentes_revenda(m.revenda_id)
  ) into v;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- Membros
-- ---------------------------------------------------------------------
-- Garante um usuário de Auth com este telefone (confirmado), para que o
-- login por OTP com shouldCreateUser:false funcione.
create or replace function public._garantir_usuario_telefone(p_telefone text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_tel text := public._normalizar_telefone(p_telefone); v_id uuid;
begin
  select id into v_id from auth.users where phone = v_tel;
  if v_id is not null then
    update auth.users set phone_confirmed_at = coalesce(phone_confirmed_at, now()) where id = v_id;
    return v_id;
  end if;

  v_id := gen_random_uuid();
  insert into auth.users (instance_id, id, aud, role, phone, phone_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change,
                          phone_change, phone_change_token, email_change_token_current, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_tel, now(),
          '{"provider":"phone","providers":["phone"]}'::jsonb, '{}'::jsonb, now(), now(),
          '', '', '', '', '', '', '', '');

  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'phone', v_tel), 'phone', null, now(), now());

  return v_id;
end $$;

create or replace function public._adicionar_membro(p_revenda_id uuid, p_telefone text, p_papel text, p_nome text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_tel text := public._normalizar_telefone(p_telefone);
  v_uid uuid;
  v_exist revenda_membros;
  v_id uuid;
begin
  if p_papel not in ('dono','atendente','entregador') then raise exception 'papel_invalido'; end if;

  select * into v_exist from revenda_membros where telefone = v_tel;
  if v_exist.id is not null then
    if v_exist.revenda_id <> p_revenda_id then raise exception 'telefone_em_outra_revenda'; end if;
    update revenda_membros set ativo = true, papel = p_papel, nome = coalesce(nullif(trim(p_nome), ''), nome)
     where id = v_exist.id;
    return v_exist.id;
  end if;

  v_uid := public._garantir_usuario_telefone(v_tel);
  if exists (select 1 from revenda_membros where user_id = v_uid) then
    raise exception 'telefone_em_outra_revenda';
  end if;

  insert into revenda_membros (revenda_id, user_id, telefone, papel, nome)
  values (p_revenda_id, v_uid, v_tel, p_papel, nullif(trim(p_nome), ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.membros_da_revenda()
returns table (id uuid, telefone text, nome text, papel text, ativo boolean, criado_em timestamptz,
               ultimo_acesso timestamptz, sou_eu boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono','atendente']);
  return query
    select mb.id, mb.telefone, mb.nome, mb.papel, mb.ativo, mb.criado_em,
           (select max(a.ultimo_acesso_em) from acessos a where a.user_id = mb.user_id),
           mb.id = m.id
      from revenda_membros mb
     where mb.revenda_id = m.revenda_id
       and (m.papel = 'dono' or mb.ativo)
     order by mb.ativo desc, mb.papel, mb.criado_em;
end $$;

create or replace function public.adicionar_membro(p_telefone text, p_papel text, p_nome text default null)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_id uuid;
begin
  m := public._exigir_membro(array['dono']);
  v_id := public._adicionar_membro(m.revenda_id, p_telefone, p_papel, p_nome);
  return json_build_object('ok', true, 'membro_id', v_id);
end $$;

create or replace function public.alterar_papel_membro(p_membro_id uuid, p_papel text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if p_papel not in ('dono','atendente','entregador') then raise exception 'papel_invalido'; end if;
  select * into alvo from revenda_membros where id = p_membro_id and revenda_id = m.revenda_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;
  if alvo.papel = 'dono' and p_papel <> 'dono'
     and (select count(*) from revenda_membros where revenda_id = m.revenda_id and papel = 'dono' and ativo) <= 1 then
    raise exception 'ultimo_dono';
  end if;
  update revenda_membros set papel = p_papel where id = alvo.id;
  return json_build_object('ok', true);
end $$;

-- Desativa o membro e devolve o user_id (a Edge Function encerra as sessões).
-- Pode ser chamada pelo dono da revenda ou pelo admin.
create or replace function public.desativar_membro(p_membro_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  select * into alvo from revenda_membros where id = p_membro_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;

  if not public.is_admin() then
    m := public._exigir_membro(array['dono']);
    if alvo.revenda_id <> m.revenda_id then raise exception 'membro_inexistente'; end if;
    if alvo.id = m.id then raise exception 'nao_pode_desativar_a_si'; end if;
  end if;

  if alvo.papel = 'dono' and alvo.ativo
     and (select count(*) from revenda_membros where revenda_id = alvo.revenda_id and papel = 'dono' and ativo) <= 1 then
    raise exception 'ultimo_dono';
  end if;

  update revenda_membros set ativo = false where id = alvo.id;
  delete from push_subscriptions where user_id = alvo.user_id;
  update pedidos set entregador_membro_id = null
   where entregador_membro_id = alvo.id and status in ('oferta_escolhida','em_rota');
  return alvo.user_id;
end $$;

create or replace function public.reativar_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  if public.is_admin() then
    update revenda_membros set ativo = true where id = p_membro_id;
  else
    m := public._exigir_membro(array['dono']);
    update revenda_membros set ativo = true where id = p_membro_id and revenda_id = m.revenda_id;
  end if;
  if not found then raise exception 'membro_inexistente'; end if;
  return json_build_object('ok', true);
end $$;

-- Apaga sessões e refresh tokens (só service_role, via Edge Function)
create or replace function public._encerrar_sessoes(p_user_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from auth.refresh_tokens where user_id = p_user_id::text;
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- Push
-- ---------------------------------------------------------------------
create or replace function public.salvar_push(p_endpoint text, p_p256dh text, p_auth text)
returns json language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' then raise exception 'push_invalido'; end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
  return json_build_object('ok', true);
end $$;

-- Destinatários do push de um pedido novo (só service_role)
drop function if exists public.push_destinatarios(uuid);
create or replace function public.push_destinatarios(p_pedido_id uuid)
returns table (endpoint text, p256dh text, auth text, bairro text, quantidade int, distancia_km numeric, descricao text)
language sql stable security definer set search_path = public as $$
  select s.endpoint, s.p256dh, s.auth, t.bairro, p.quantidade,
         round(public.distancia_km(r.lat, r.lng, t.lat, t.lng)::numeric, 1), public._botijoes(p.itens, p.quantidade)
    from pedidos p
    join tags t on t.id = p.tag_id
    join revendas r on r.ativa and not r.bloqueada_financeiro
                   and r.atendendo and public._no_horario(r.horarios)
                   and public._vende_tudo(r.tipos_botijao, p.itens)
                   and public.distancia_km(r.lat, r.lng, t.lat, t.lng) <= least(r.raio_km, p.raio_km)
    join revenda_membros mb on mb.revenda_id = r.id and mb.ativo and mb.papel in ('dono','atendente')
    join push_subscriptions s on s.user_id = mb.user_id
   where p.id = p_pedido_id and p.status = 'aguardando_ofertas'
$$;
