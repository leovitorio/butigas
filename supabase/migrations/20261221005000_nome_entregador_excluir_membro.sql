-- Nome do entregador guardado em cada entrega e exclusão de membros pelo dono
-- O nome fica na entrega como estava quando ela foi feita: renomear ou excluir o link não muda o histórico.

alter table public.pedidos add column if not exists entregador_nome text;
alter table public.revenda_membros add column if not exists excluido_em timestamptz;

-- Guarda o nome ao passar a entrega para alguém e de novo na conclusão (vale o nome da hora da entrega)
create or replace function public._guardar_nome_entregador() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.entregador_membro_id is not null then
    if tg_op = 'INSERT' or new.entregador_membro_id is distinct from old.entregador_membro_id
       or (new.status = 'entregue' and old.status is distinct from 'entregue') then
      select coalesce(nullif(trim(nome), ''), telefone) into new.entregador_nome
        from revenda_membros where id = new.entregador_membro_id;
    end if;
  elsif tg_op = 'UPDATE' and old.entregador_membro_id is not null and new.status in ('oferta_escolhida','em_rota') then
    -- Entrega em andamento ficou sem entregador: o nome sai junto
    new.entregador_nome := null;
  end if;
  return new;
end $$;
revoke execute on function public._guardar_nome_entregador() from public, anon, authenticated;

drop trigger if exists pedidos_nome_entregador on public.pedidos;
create trigger pedidos_nome_entregador
  before insert or update of entregador_membro_id, status on public.pedidos
  for each row execute function public._guardar_nome_entregador();

-- Entregas antigas recebem o nome atual do entregador
update public.pedidos p set entregador_nome = coalesce(nullif(trim(m.nome), ''), m.telefone)
  from public.revenda_membros m
 where m.id = p.entregador_membro_id and p.entregador_nome is null;

-- O dono exclui um membro já desativado. Sem histórico, sai de vez; com entregas feitas, some da lista
-- e não volta mais (o registro fica só para o histórico).
create or replace function public.excluir_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  select * into alvo from revenda_membros
   where id = p_membro_id and revenda_id = m.revenda_id and excluido_em is null for update;
  if not found then raise exception 'membro_inexistente'; end if;
  if alvo.id = m.id then raise exception 'nao_pode_desativar_a_si'; end if;
  if alvo.ativo then raise exception 'membro_ativo'; end if;
  if exists (select 1 from pedidos where entregador_membro_id = alvo.id and status in ('oferta_escolhida','em_rota')) then
    raise exception 'membro_com_entrega';
  end if;
  delete from push_subscriptions where user_id = alvo.user_id;
  if exists (select 1 from pedidos where entregador_membro_id = alvo.id)
     or exists (select 1 from ofertas where membro_id = alvo.id) then
    update revenda_membros set excluido_em = now() where id = alvo.id;
    return json_build_object('ok', true, 'historico', true);
  end if;
  delete from revenda_membros where id = alvo.id;
  return json_build_object('ok', true, 'historico', false);
end $$;
revoke execute on function public.excluir_membro(uuid) from public, anon;
grant execute on function public.excluir_membro(uuid) to authenticated;

drop function if exists public.minhas_entregas(); -- a versão mais nova devolve mais colunas
create or replace function public.minhas_entregas()
returns table (pedido_id uuid, status text, quantidade int, valor numeric, tempo_prometido_min int,
               aceito_em timestamptz, saiu_em timestamptz, prazo_em timestamptz, entregue_em timestamptz,
               endereco text, bairro text, municipio text, lat double precision, lng double precision,
               nome_cliente text, telefone_cliente text, entregador_membro_id uuid, entregador_telefone text,
               entregador_nome text, tentativas_codigo int, travado boolean, cancelado_por text,
               servidor_agora timestamptz, chegou_em timestamptz, token_entregador text, itens jsonb,
               entregador_aceitou_em timestamptz)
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
         p.itens, p.entregador_aceitou_em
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

create or replace function public.desempenho_revenda()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; v json;
begin
  m := public._exigir_membro(array['dono']);

  with e as (
    select p.entregue_por, p.entregador_membro_id, p.entregador_nome, p.tempo_prometido_min,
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
    select coalesce(b.entregador_nome, mb.nome, mb.telefone, 'Sem registro') as entregador, mb.telefone,
           count(*)::int as entregas,
           round((percentile_cont(0.5) within group (order by b.real_min))::numeric, 0) as mediana_min,
           round(100.0 * avg(case when b.real_min <= b.tempo_prometido_min then 1 else 0 end), 0) as pontualidade_pct
      from blocos b
      left join revenda_membros mb on mb.id = b.entregador_membro_id
     where b.bloco = 'atual'
     group by coalesce(b.entregador_nome, mb.nome, mb.telefone, 'Sem registro'), mb.telefone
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

create or replace function public.membros_da_revenda()
returns table (id uuid, telefone text, nome text, papel text, ativo boolean, criado_em timestamptz,
               ultimo_acesso timestamptz, sou_eu boolean, por_link boolean, link_token text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono','atendente']);
  return query
    select mb.id, mb.telefone, mb.nome, mb.papel, mb.ativo, mb.criado_em,
           (select max(a.ultimo_acesso_em) from acessos a where a.user_id = mb.user_id),
           mb.id = m.id, mb.link_token is not null,
           case when m.papel = 'dono' then mb.link_token end
      from revenda_membros mb
     where mb.revenda_id = m.revenda_id and mb.excluido_em is null
       and (m.papel = 'dono' or mb.ativo)
     order by mb.ativo desc, mb.papel, mb.criado_em;
end $$;

create or replace function public.reativar_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  if public.is_admin() then
    update revenda_membros set ativo = true where id = p_membro_id and excluido_em is null;
  else
    m := public._exigir_membro(array['dono']);
    update revenda_membros set ativo = true where id = p_membro_id and revenda_id = m.revenda_id and excluido_em is null;
  end if;
  if not found then raise exception 'membro_inexistente'; end if;
  return json_build_object('ok', true);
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
    update revenda_membros set ativo = true, excluido_em = null, papel = p_papel, nome = coalesce(nullif(trim(p_nome), ''), nome)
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

-- O perfil de quem entra por link é escolhido na criação e não muda depois
create or replace function public.alterar_papel_membro(p_membro_id uuid, p_papel text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if p_papel not in ('dono','atendente','entregador') then raise exception 'papel_invalido'; end if;
  select * into alvo from revenda_membros where id = p_membro_id and revenda_id = m.revenda_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;
  if alvo.link_token is not null and p_papel <> alvo.papel then raise exception 'papel_link_fixo'; end if;
  if p_papel = 'dono' and alvo.telefone is null then raise exception 'papel_invalido'; end if;
  if alvo.papel = 'dono' and p_papel <> 'dono'
     and (select count(*) from revenda_membros where revenda_id = m.revenda_id and papel = 'dono' and ativo) <= 1 then
    raise exception 'ultimo_dono';
  end if;
  update revenda_membros set papel = p_papel where id = alvo.id;
  return json_build_object('ok', true);
end $$;

-- Desativar direto pelo banco: desativa e encerra as sessões de todos os aparelhos na mesma chamada
-- (não depende da função encerrar-sessoes-membro estar publicada)
create or replace function public.desativar_membro_e_sair(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare v_user uuid; v_n int;
begin
  v_user := public.desativar_membro(p_membro_id);   -- confere dono/admin, último dono e a si mesmo
  v_n := public._encerrar_sessoes(v_user);
  return json_build_object('ok', true, 'sessoes_encerradas', v_n);
end $$;
revoke execute on function public.desativar_membro_e_sair(uuid) from public, anon;
grant execute on function public.desativar_membro_e_sair(uuid) to authenticated;

-- Excluir: se ainda estiver ativo, desativa e desconecta antes
create or replace function public.excluir_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  select * into alvo from revenda_membros
   where id = p_membro_id and revenda_id = m.revenda_id and excluido_em is null for update;
  if not found then raise exception 'membro_inexistente'; end if;
  if alvo.id = m.id then raise exception 'nao_pode_desativar_a_si'; end if;
  if alvo.ativo then
    perform public.desativar_membro(alvo.id);   -- tira também das entregas em andamento
  end if;
  perform public._encerrar_sessoes(alvo.user_id);
  delete from push_subscriptions where user_id = alvo.user_id;
  if exists (select 1 from pedidos where entregador_membro_id = alvo.id)
     or exists (select 1 from ofertas where membro_id = alvo.id) then
    update revenda_membros set ativo = false, excluido_em = now() where id = alvo.id;
    return json_build_object('ok', true, 'historico', true);
  end if;
  delete from revenda_membros where id = alvo.id;
  return json_build_object('ok', true, 'historico', false);
end $$;
