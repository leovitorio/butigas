-- =====================================================================
-- Butigás · 63 · Suporte sem depender da liberação do dono
-- O admin entra no painel de qualquer depósito ativo, por 1 hora de cada vez. O dono é avisado
-- em cada entrada, vê tudo o que foi feito e pode encerrar o acesso.
-- O dono ainda pode chamar o suporte (permitir_suporte), e o admin recebe o aviso.
-- =====================================================================

alter table public.suporte_autorizacoes add column if not exists pedido_pelo_dono boolean not null default true;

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
  perform public._notificar_admins('suporte', 'Pedido de ajuda: ' || coalesce(v_rev, 'depósito'),
    'O dono chamou o suporte. Entre no painel dele para ajudar.', '/admin/suporte');
  return json_build_object('ok', true, 'expira_em', a.expira_em);
end $$;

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
    'ativo', case when a.id is not null then json_build_object('expira_em', a.expira_em, 'usada_em', a.usada_em, 'pedi_ajuda', a.pedido_pelo_dono) end,
    'registros', coalesce((select json_agg(json_build_object('acao', r.acao, 'tabela', r.tabela, 'mudancas', r.mudancas, 'em', r.criado_em) order by r.criado_em desc)
                             from (select * from suporte_registros where revenda_id = m.revenda_id and criado_em > now() - interval '30 days'
                                    order by criado_em desc limit 50) r), '[]'::json),
    'servidor_agora', now());
end $$;

-- Todos os depósitos ativos: primeiro quem pediu ajuda
create or replace function public.admin_suporte_liberado()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return coalesce((select json_agg(json_build_object(
      'revenda_id', r.id, 'revenda_nome', r.nome, 'municipio', r.municipio, 'expira_em', a.expira_em,
      'criada_em', a.criada_em, 'usada_em', a.usada_em, 'pediu_ajuda', coalesce(a.pedido_pelo_dono, false),
      'estou_dentro', exists (select 1 from revenda_membros m where m.user_id = auth.uid() and m.revenda_id = r.id
                                and m.ativo and m.suporte_ate > now()))
      order by coalesce(a.pedido_pelo_dono, false) desc, r.nome)
    from revendas r
    left join lateral (select * from suporte_autorizacoes x
                        where x.revenda_id = r.id and x.encerrada_em is null and x.expira_em > now()
                        order by x.criada_em desc limit 1) a on true
   where r.ativa and r.excluida_em is null), '[]'::json);
end $$;

create or replace function public.admin_entrar_suporte(p_revenda_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); a suporte_autorizacoes; v_ant revenda_membros; v_rev text;
begin
  perform public._exigir_admin();
  select * into a from suporte_autorizacoes
   where revenda_id = p_revenda_id and encerrada_em is null and expira_em > now()
   order by criada_em desc limit 1 for update;
  if not found then
    if not exists (select 1 from revendas where id = p_revenda_id and ativa and excluida_em is null) then raise exception 'suporte_deposito_inativo'; end if;
    insert into suporte_autorizacoes (revenda_id, expira_em, pedido_pelo_dono) values (p_revenda_id, now() + interval '1 hour', false) returning * into a;
  end if;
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
    'O acesso vale até ' || to_char(a.expira_em at time zone 'America/Sao_Paulo', 'HH24:MI') || '. Você vê o que for feito no menu Suporte e pode encerrar o acesso.', '/empresa/suporte');
  return json_build_object('ok', true, 'revenda_nome', v_rev, 'expira_em', a.expira_em);
end $$;
