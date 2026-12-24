-- =====================================================================
-- Acesso de suporte
-- O dono do depósito libera o suporte do Butigás por um tempo (1, 4 ou 24 horas).
-- O admin entra no painel do depósito como o membro "Suporte Butigás" (papel de dono),
-- sem senha do dono. O acesso termina sozinho no prazo, ou antes, se o dono encerrar
-- ou o admin sair. Tudo o que o suporte muda fica registrado e o dono vê o registro.
-- O suporte não recebe as notificações do depósito.
-- =====================================================================

create table if not exists public.suporte_autorizacoes (
  id             uuid primary key default gen_random_uuid(),
  revenda_id     uuid not null references public.revendas(id) on delete cascade,
  autorizado_por uuid references auth.users(id) on delete set null,
  criada_em      timestamptz not null default now(),
  expira_em      timestamptz not null,
  encerrada_em   timestamptz,
  usada_em       timestamptz,
  admin_user     uuid references auth.users(id) on delete set null
);
create index if not exists suporte_autorizacoes_revenda_idx on public.suporte_autorizacoes (revenda_id, criada_em desc);

create table if not exists public.suporte_registros (
  id             uuid primary key default gen_random_uuid(),
  autorizacao_id uuid references public.suporte_autorizacoes(id) on delete set null,
  revenda_id     uuid not null references public.revendas(id) on delete cascade,
  admin_user     uuid references auth.users(id) on delete set null,
  acao           text not null,
  tabela         text,
  registro_id    uuid,
  mudancas       jsonb,
  criado_em      timestamptz not null default now()
);
create index if not exists suporte_registros_revenda_idx on public.suporte_registros (revenda_id, criado_em desc);

alter table public.suporte_autorizacoes enable row level security;
alter table public.suporte_registros enable row level security;
revoke all on public.suporte_autorizacoes, public.suporte_registros from anon, authenticated;

-- Membro de suporte: vale até suporte_ate
alter table public.revenda_membros add column if not exists suporte_ate timestamptz;
alter table public.revenda_membros add column if not exists suporte_autorizacao_id uuid;
alter table public.revenda_membros drop constraint if exists revenda_membros_acesso_check;
alter table public.revenda_membros add constraint revenda_membros_acesso_check
  check (telefone is not null or link_token is not null or suporte_ate is not null);

-- O membro de suporte só vale dentro do prazo
create or replace function public._membro_atual()
returns public.revenda_membros language sql stable security definer set search_path = public as $$
  select m.*
    from revenda_membros m
    join revendas r on r.id = m.revenda_id
   where m.user_id = auth.uid() and m.ativo and r.ativa
     and (m.suporte_ate is null or m.suporte_ate > now())
   limit 1
$$;

-- As notificações do depósito não vão para o suporte
create or replace function public._notificar_revenda(p_revenda uuid, p_papeis text[], p_tipo text,
                                                     p_titulo text, p_corpo text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into notificacoes (user_id, tipo, titulo, corpo, link)
  select m.user_id, p_tipo, p_titulo, p_corpo, p_link
    from revenda_membros m
   where m.revenda_id = p_revenda and m.ativo and m.papel = any (p_papeis) and m.suporte_ate is null
$$;

-- ---------------------------------------------------------------------
-- Dono: liberar, encerrar e ver o registro
-- ---------------------------------------------------------------------
create or replace function public._fechar_suporte(p_revenda_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update suporte_autorizacoes set encerrada_em = now()
   where revenda_id = p_revenda_id and encerrada_em is null and expira_em > now();
  update revenda_membros set ativo = false, excluido_em = now(), suporte_ate = least(suporte_ate, now())
   where revenda_id = p_revenda_id and suporte_ate is not null and excluido_em is null;
end $$;

create or replace function public.permitir_suporte(p_horas int)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_rev text; a suporte_autorizacoes;
begin
  m := public._exigir_membro(array['dono']);
  if m.suporte_ate is not null then raise exception 'sem_permissao'; end if;
  if p_horas is null or p_horas not in (1, 4, 24) then raise exception 'horas_invalidas'; end if;
  perform public._fechar_suporte(m.revenda_id);
  insert into suporte_autorizacoes (revenda_id, autorizado_por, expira_em)
  values (m.revenda_id, m.user_id, now() + make_interval(hours => p_horas))
  returning * into a;
  select nome into v_rev from revendas where id = m.revenda_id;
  perform public._notificar_admins('suporte', 'Suporte liberado: ' || coalesce(v_rev, 'depósito'),
    'O dono liberou o acesso de suporte até ' || to_char(a.expira_em at time zone 'America/Sao_Paulo', 'HH24:MI') || '.', '/admin/suporte');
  return json_build_object('ok', true, 'expira_em', a.expira_em);
end $$;

create or replace function public.encerrar_suporte()
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if m.suporte_ate is not null then raise exception 'sem_permissao'; end if;
  perform public._fechar_suporte(m.revenda_id);
  insert into suporte_registros (revenda_id, acao) values (m.revenda_id, 'encerrado_pelo_dono');
  return json_build_object('ok', true);
end $$;

-- Tela do dono: o acesso liberado agora e o registro dos últimos 30 dias
create or replace function public.suporte_do_deposito()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; a suporte_autorizacoes;
begin
  m := public._exigir_membro(array['dono']);
  select * into a from suporte_autorizacoes
   where revenda_id = m.revenda_id and encerrada_em is null and expira_em > now()
   order by criada_em desc limit 1;
  return json_build_object(
    'eu_sou_suporte', m.suporte_ate is not null,
    'ativo', case when a.id is not null then json_build_object('expira_em', a.expira_em, 'usada_em', a.usada_em) end,
    'registros', coalesce((select json_agg(json_build_object('acao', r.acao, 'tabela', r.tabela, 'mudancas', r.mudancas, 'em', r.criado_em) order by r.criado_em desc)
                             from (select * from suporte_registros where revenda_id = m.revenda_id and criado_em > now() - interval '30 days'
                                    order by criado_em desc limit 50) r), '[]'::json),
    'servidor_agora', now());
end $$;

-- ---------------------------------------------------------------------
-- Admin: ver quem liberou, entrar e sair
-- ---------------------------------------------------------------------
create or replace function public.admin_suporte_liberado()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return coalesce((select json_agg(json_build_object(
      'revenda_id', a.revenda_id, 'revenda_nome', r.nome, 'municipio', r.municipio, 'expira_em', a.expira_em,
      'criada_em', a.criada_em, 'usada_em', a.usada_em,
      'estou_dentro', exists (select 1 from revenda_membros m where m.user_id = auth.uid() and m.revenda_id = a.revenda_id
                                and m.ativo and m.suporte_ate > now()))
      order by a.criada_em desc)
    from suporte_autorizacoes a join revendas r on r.id = a.revenda_id
   where a.encerrada_em is null and a.expira_em > now()), '[]'::json);
end $$;

create or replace function public.admin_entrar_suporte(p_revenda_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); a suporte_autorizacoes; v_ant revenda_membros; v_rev text;
begin
  perform public._exigir_admin();
  select * into a from suporte_autorizacoes
   where revenda_id = p_revenda_id and encerrada_em is null and expira_em > now()
   order by criada_em desc limit 1 for update;
  if not found then raise exception 'suporte_nao_liberado'; end if;
  select * into v_ant from revenda_membros where user_id = v_uid;
  -- A conta do admin não pode ser membro de verdade de um depósito
  if found and v_ant.suporte_ate is null and v_ant.excluido_em is null then raise exception 'admin_e_membro'; end if;
  -- Saindo de outro depósito, o acesso de lá termina
  if found and v_ant.revenda_id <> p_revenda_id and v_ant.ativo and v_ant.suporte_ate > now() then
    insert into suporte_registros (autorizacao_id, revenda_id, admin_user, acao) values (v_ant.suporte_autorizacao_id, v_ant.revenda_id, v_uid, 'saiu');
  end if;
  insert into revenda_membros (revenda_id, user_id, telefone, papel, nome, ativo, suporte_ate, suporte_autorizacao_id)
  values (p_revenda_id, v_uid, null, 'dono', 'Suporte Butigás', true, a.expira_em, a.id)
  on conflict (user_id) do update
     set revenda_id = excluded.revenda_id, telefone = null, link_token = null, papel = 'dono', nome = 'Suporte Butigás',
         ativo = true, excluido_em = null, suporte_ate = excluded.suporte_ate, suporte_autorizacao_id = excluded.suporte_autorizacao_id;
  update suporte_autorizacoes set usada_em = coalesce(usada_em, now()), admin_user = v_uid where id = a.id;
  insert into suporte_registros (autorizacao_id, revenda_id, admin_user, acao) values (a.id, p_revenda_id, v_uid, 'entrou');
  select nome into v_rev from revendas where id = p_revenda_id;
  perform public._notificar_revenda(p_revenda_id, array['dono'], 'suporte', 'O suporte do Butigás entrou no seu painel',
    'O acesso vale até ' || to_char(a.expira_em at time zone 'America/Sao_Paulo', 'HH24:MI') || '. Você vê o que for feito em Membros.', '/empresa/membros');
  return json_build_object('ok', true, 'revenda_nome', v_rev, 'expira_em', a.expira_em);
end $$;

create or replace function public.admin_sair_suporte()
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_m revenda_membros;
begin
  perform public._exigir_admin();
  select * into v_m from revenda_membros where user_id = v_uid and suporte_ate is not null and excluido_em is null;
  if found then
    update revenda_membros set ativo = false, excluido_em = now(), suporte_ate = least(suporte_ate, now()) where id = v_m.id;
    insert into suporte_registros (autorizacao_id, revenda_id, admin_user, acao) values (v_m.suporte_autorizacao_id, v_m.revenda_id, v_uid, 'saiu');
  end if;
  return json_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- Registro do que o suporte muda (depósito, membros, pedidos, opções)
-- ---------------------------------------------------------------------
create or replace function public._registrar_suporte() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_m revenda_membros; v_novo jsonb; v_velho jsonb; v_mud jsonb;
begin
  if auth.uid() is null then return null; end if;
  select * into v_m from revenda_membros where user_id = auth.uid() and ativo and suporte_ate > now();
  if not found then return null; end if;
  v_novo := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  v_velho := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  -- A própria entrada do suporte não conta
  if tg_table_name = 'revenda_membros' and coalesce(v_novo ->> 'id', v_velho ->> 'id') = v_m.id::text then return null; end if;
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, v) into v_mud from jsonb_each(v_novo) e(k, v) where v_velho -> k is distinct from v;
    if v_mud is null then return null; end if;
  else
    v_mud := coalesce(v_novo, v_velho);
  end if;
  insert into suporte_registros (autorizacao_id, revenda_id, admin_user, acao, tabela, registro_id, mudancas)
  values (v_m.suporte_autorizacao_id, v_m.revenda_id, auth.uid(), lower(tg_op), tg_table_name,
          (coalesce(v_novo, v_velho) ->> 'id')::uuid, v_mud);
  return null;
exception when others then
  raise warning 'registro do suporte falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists registrar_suporte on public.revendas;
create trigger registrar_suporte after update on public.revendas for each row execute function public._registrar_suporte();
drop trigger if exists registrar_suporte on public.revenda_membros;
create trigger registrar_suporte after insert or update or delete on public.revenda_membros for each row execute function public._registrar_suporte();
drop trigger if exists registrar_suporte on public.pedidos;
create trigger registrar_suporte after update on public.pedidos for each row execute function public._registrar_suporte();
drop trigger if exists registrar_suporte on public.ofertas;
create trigger registrar_suporte after update on public.ofertas for each row execute function public._registrar_suporte();

-- O perfil do painel diz quando é o suporte que está dentro

-- O suporte não aparece como membro: o dono o vê no cartão "Acesso de suporte" em Membros
create or replace function public.membros_da_revenda()
returns table (id uuid, telefone text, nome text, papel text, ativo boolean, criado_em timestamptz,
               ultimo_acesso timestamptz, sou_eu boolean, por_link boolean, link_token text)
language plpgsql stable security definer set search_path = public as $f$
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
     where mb.revenda_id = m.revenda_id and mb.excluido_em is null and mb.suporte_ate is null
       and (m.papel = 'dono' or mb.ativo)
     order by mb.ativo desc, mb.papel, mb.criado_em;
end $f$;

create or replace function public.meu_perfil_empresa()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas;
begin
  select * into m from public._membro_atual();
  if m.id is null then return null; end if;
  select * into r from revendas where id = m.revenda_id;
  return json_build_object(
    'membro_id', m.id, 'papel', m.papel, 'telefone', m.telefone, 'nome', m.nome,
    'suporte_ate', m.suporte_ate,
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

revoke execute on function public._fechar_suporte(uuid), public._registrar_suporte() from public, anon, authenticated;
revoke execute on function public.permitir_suporte(int), public.encerrar_suporte(), public.suporte_do_deposito(),
  public.admin_suporte_liberado(), public.admin_entrar_suporte(uuid), public.admin_sair_suporte() from public, anon;
grant execute on function public.permitir_suporte(int), public.encerrar_suporte(), public.suporte_do_deposito(),
  public.admin_suporte_liberado(), public.admin_entrar_suporte(uuid), public.admin_sair_suporte() to authenticated;
