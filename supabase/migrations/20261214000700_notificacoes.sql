-- =====================================================================
-- Butigás · 07 · Notificações (sininho) para clientes, revendas e admin
-- Cada aviso vai para um usuário (user_id). Os gatilhos abaixo geram os
-- avisos a partir dos eventos do app; o frontend lê a tabela (RLS: só as
-- próprias) e recebe as novas pelo Realtime.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

create table if not exists public.notificacoes (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null references auth.users(id) on delete cascade,
  tipo      text not null,
  titulo    text not null,
  corpo     text,
  link      text,
  lida_em   timestamptz,
  criado_em timestamptz not null default now()
);
create index if not exists notificacoes_user_idx on public.notificacoes (user_id, criado_em desc);
create index if not exists notificacoes_nao_lidas_idx on public.notificacoes (user_id) where lida_em is null;

alter table public.notificacoes enable row level security;
drop policy if exists notificacoes_proprias on public.notificacoes;
create policy notificacoes_proprias on public.notificacoes for select to authenticated
  using (user_id = auth.uid());

revoke all on public.notificacoes from anon, authenticated;
grant select on public.notificacoes to authenticated;

-- ---------------------------------------------------------------------
-- Auxiliares
-- ---------------------------------------------------------------------
create or replace function public._moeda(v numeric)
returns text language sql immutable as $$
  select 'R$ ' || replace(to_char(coalesce(v, 0), 'FM999G990D00'), '.', ',')
$$;

drop function if exists public._botijoes(int);

create or replace function public._notificar(p_user uuid, p_tipo text, p_titulo text, p_corpo text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into notificacoes (user_id, tipo, titulo, corpo, link)
  select p_user, p_tipo, p_titulo, p_corpo, p_link where p_user is not null
$$;

create or replace function public._notificar_revenda(p_revenda uuid, p_papeis text[], p_tipo text,
                                                     p_titulo text, p_corpo text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into notificacoes (user_id, tipo, titulo, corpo, link)
  select m.user_id, p_tipo, p_titulo, p_corpo, p_link
    from revenda_membros m
   where m.revenda_id = p_revenda and m.ativo and m.papel = any (p_papeis)
$$;

create or replace function public._notificar_admins(p_tipo text, p_titulo text, p_corpo text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into notificacoes (user_id, tipo, titulo, corpo, link)
  select a.user_id, p_tipo, p_titulo, p_corpo, p_link from admins a
$$;

-- ---------------------------------------------------------------------
-- Gatilhos. Um erro aqui nunca derruba o pedido: vira só um aviso no log.
-- ---------------------------------------------------------------------

-- Pedido novo ou raio ampliado (sinal em pedidos_feed) -> donos e atendentes das
-- revendas atendendo no anel que acabou de abrir (as de dentro já foram avisadas)
create or replace function public._notif_pedido_novo() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in
    select rv.id as revenda_id, t.bairro, p.quantidade, p.itens,
           round(public.distancia_km(rv.lat, rv.lng, t.lat, t.lng)::numeric, 1) as km
      from pedidos p
      join tags t on t.id = p.tag_id
      join revendas rv on rv.ativa and not rv.bloqueada_financeiro
                      and rv.atendendo and public._no_horario(rv.horarios)
                      and public._vende_tudo(rv.tipos_botijao, p.itens)
                      and (new.raio_de = 0 or public.distancia_km(rv.lat, rv.lng, t.lat, t.lng) > new.raio_de)
                      and public.distancia_km(rv.lat, rv.lng, t.lat, t.lng) <= least(rv.raio_km, coalesce(new.raio_ate, p.raio_km))
     where p.id = new.pedido_id
  loop
    perform public._notificar_revenda(r.revenda_id, array['dono','atendente'], 'pedido_novo',
      'Novo pedido perto de você',
      public._botijoes(r.itens, r.quantidade) || ' em ' || coalesce(r.bairro, 'bairro não informado') || ' · '
        || replace(r.km::text, '.', ',') || ' km. Envie sua oferta em até '
        || cfg_num('janela_ofertas_min', 3)::int || ' min.',
      '/empresa');
  end loop;
  return null;
exception when others then
  raise warning 'notificação de pedido novo falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_pedido_novo on public.pedidos_feed;
create trigger notif_pedido_novo after insert on public.pedidos_feed
  for each row execute function public._notif_pedido_novo();

-- Oferta nova -> cliente; oferta recusada (cliente escolheu outra) -> revenda
create or replace function public._notif_ofertas() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_user uuid; v_cod text; v_rev text; v_bairro text;
begin
  if tg_op = 'INSERT' then
    select t.user_id, t.codigo into v_user, v_cod
      from pedidos p join tags t on t.id = p.tag_id where p.id = new.pedido_id;
    select nome into v_rev from revendas where id = new.revenda_id;
    perform public._notificar(v_user, 'oferta_nova', 'Nova oferta para o seu pedido',
      coalesce(v_rev, 'Um depósito') || ' oferece ' || public._moeda(new.valor)
        || ' e chega em até ' || new.tempo_estimado_min || ' min.',
      '/t/' || v_cod);
  elsif new.status = 'recusada' and old.status = 'pendente' then
    select t.bairro into v_bairro from pedidos p join tags t on t.id = p.tag_id where p.id = new.pedido_id;
    perform public._notificar_revenda(new.revenda_id, array['dono','atendente'], 'oferta_recusada',
      'O cliente escolheu outra oferta',
      'Pedido em ' || coalesce(v_bairro, 'bairro não informado') || '. Sua oferta de '
        || public._moeda(new.valor) || ' não foi a escolhida.',
      '/empresa');
  end if;
  return null;
exception when others then
  raise warning 'notificação de oferta falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_ofertas on public.ofertas;
create trigger notif_ofertas after insert or update of status on public.ofertas
  for each row execute function public._notif_ofertas();

-- Mudanças do pedido -> cliente, revenda, entregador e admin
create or replace function public._notif_pedido() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  t tags;
  v_rev text;
  v_ent uuid;
  v_link_cli text;
begin
  select * into t from tags where id = new.tag_id;
  select nome into v_rev from revendas where id = new.revenda_id;
  v_link_cli := '/t/' || t.codigo;

  if new.status is distinct from old.status then
    if new.status = 'oferta_escolhida' then
      perform public._notificar(t.user_id, 'aceito', 'Pedido confirmado',
        coalesce(v_rev, 'O depósito') || ' vai levar o seu gás em até ' || new.tempo_prometido_min || ' min. Tenha o código de entrega em mãos.', v_link_cli);
      perform public._notificar_revenda(new.revenda_id, array['dono','atendente'], 'oferta_aceita',
        'Sua oferta foi aceita!',
        public._botijoes(new.itens, new.quantidade) || ' em ' || coalesce(t.bairro, 'bairro não informado')
          || ' por ' || public._moeda(new.valor) || '. Prazo: ' || new.tempo_prometido_min || ' min.',
        '/empresa/entregas');

    elsif new.status = 'em_rota' then
      perform public._notificar(t.user_id, 'em_rota', 'Seu gás saiu para entrega',
        coalesce(v_rev, 'O depósito') || ' está a caminho. Tenha o código de entrega em mãos.', v_link_cli);

    elsif new.status = 'entregue' then
      perform public._notificar(t.user_id, 'entregue', 'Gás entregue',
        'Entrega de ' || coalesce(v_rev, 'seu depósito') || ' confirmada. Obrigado por usar o Butigás!', v_link_cli);

    elsif new.status = 'cancelado' then
      if new.cancelado_por = 'cliente' and new.revenda_id is not null then
        perform public._notificar_revenda(new.revenda_id, array['dono','atendente'], 'cancelado',
          'Pedido cancelado pelo cliente',
          public._botijoes(new.itens, new.quantidade) || ' em ' || coalesce(t.bairro, 'bairro não informado') || '. Não precisa mais entregar.',
          '/empresa/entregas');
        if new.entregador_membro_id is not null then
          select user_id into v_ent from revenda_membros
           where id = new.entregador_membro_id and papel = 'entregador';
          perform public._notificar(v_ent, 'cancelado', 'Entrega cancelada pelo cliente',
            'Pedido em ' || coalesce(t.bairro, 'bairro não informado') || '. Não precisa mais entregar.',
            '/empresa/entregas');
        end if;
      elsif new.cancelado_por = 'revenda_trote' then
        perform public._notificar(t.user_id, 'cancelado', 'Pedido cancelado pelo depósito',
          'O depósito informou que não reconheceu o pedido. Se foi engano, fale com o suporte do Butigás.', v_link_cli);
      elsif new.cancelado_por = 'admin' then
        perform public._notificar(t.user_id, 'cancelado', 'Pedido cancelado pelo suporte',
          'O suporte do Butigás cancelou o seu pedido. Você pode pedir de novo quando quiser.', v_link_cli);
        if new.revenda_id is not null then
          perform public._notificar_revenda(new.revenda_id, array['dono','atendente'], 'cancelado',
            'Pedido cancelado pelo suporte',
            public._botijoes(new.itens, new.quantidade) || ' em ' || coalesce(t.bairro, 'bairro não informado') || '. Não precisa mais entregar.',
            '/empresa/entregas');
        end if;
      end if;

    elsif new.status = 'expirado' then
      if exists (select 1 from ofertas where pedido_id = new.id) then
        perform public._notificar(t.user_id, 'expirado', 'O tempo para escolher acabou',
          'Nenhuma oferta foi escolhida a tempo. Peça de novo para receber ofertas novas.', v_link_cli);
      else
        perform public._notificar(t.user_id, 'expirado', 'Nenhum depósito respondeu',
          'Não chegaram ofertas para o seu pedido. Tente de novo em alguns minutos.', v_link_cli);
      end if;
    end if;
  end if;

  -- Entregador na porta
  if old.chegou_em is null and new.chegou_em is not null and new.status = 'em_rota' then
    perform public._notificar(t.user_id, 'chegou', 'O entregador chegou!',
      'O gás está na sua porta. Informe o código de entrega ao entregador.', v_link_cli);
  end if;

  -- Entrega travada por código errado
  if old.travado_em is null and new.travado_em is not null then
    perform public._notificar_admins('travado', 'Entrega travada',
      'Código errado ' || new.tentativas_codigo || ' vezes no pedido de ' || coalesce(v_rev, 'um depósito')
        || ' em ' || coalesce(t.bairro, 'bairro não informado') || '. Resolva na visão geral.',
      '/admin');
  end if;

  -- Entregador atribuído
  if new.entregador_membro_id is not null
     and new.entregador_membro_id is distinct from old.entregador_membro_id
     and new.status in ('oferta_escolhida','em_rota') then
    select user_id into v_ent from revenda_membros where id = new.entregador_membro_id and papel = 'entregador';
    perform public._notificar(v_ent, 'entregador', 'Nova entrega para você',
      public._botijoes(new.itens, new.quantidade) || ' em ' || coalesce(t.bairro, 'bairro não informado') || '.',
      '/empresa/entregas');
  end if;

  return null;
exception when others then
  raise warning 'notificação de pedido falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_pedido on public.pedidos;
create trigger notif_pedido after update on public.pedidos
  for each row execute function public._notif_pedido();

-- Faturas -> dono (fechada, vencida, paga) e admin (vencida)
create or replace function public._notif_fatura() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_rev text;
begin
  select nome into v_rev from revendas where id = new.revenda_id;
  if tg_op = 'INSERT' then
    perform public._notificar_revenda(new.revenda_id, array['dono'], 'fatura', 'Fatura da semana fechada',
      public._moeda(new.valor_total) || ' · vence em ' || to_char(new.vencimento, 'DD/MM') || '. Pague pelo Pix no Financeiro.',
      '/empresa/financeiro');
  elsif new.status is distinct from old.status then
    if new.status = 'vencida' then
      perform public._notificar_revenda(new.revenda_id, array['dono'], 'fatura_vencida', 'Fatura vencida',
        public._moeda(new.valor_total) || ' venceu em ' || to_char(new.vencimento, 'DD/MM')
          || '. Pague para não ter o depósito bloqueado.',
        '/empresa/financeiro');
      perform public._notificar_admins('fatura_vencida', 'Fatura vencida',
        coalesce(v_rev, 'Depósito') || ' · ' || public._moeda(new.valor_total)
          || ' · venceu em ' || to_char(new.vencimento, 'DD/MM') || '.',
        '/admin/faturas');
    elsif new.status = 'paga' then
      perform public._notificar_revenda(new.revenda_id, array['dono'], 'fatura_paga', 'Pagamento confirmado',
        'Recebemos ' || public._moeda(new.valor_total) || '. Obrigado!', '/empresa/financeiro');
    end if;
  end if;
  return null;
exception when others then
  raise warning 'notificação de fatura falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_fatura on public.faturas;
create trigger notif_fatura after insert or update of status on public.faturas
  for each row execute function public._notif_fatura();

-- Bloqueio financeiro -> dono e admin
create or replace function public._notif_bloqueio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.bloqueada_financeiro and not old.bloqueada_financeiro then
    perform public._notificar_revenda(new.id, array['dono','atendente'], 'bloqueio', 'Depósito bloqueado',
      'Há pendência financeira: vocês não recebem pedidos novos até o pagamento.', '/empresa/financeiro');
    perform public._notificar_admins('bloqueio', 'Depósito bloqueado',
      new.nome || ' foi bloqueado por pendência financeira.', '/admin/revendas');
  elsif old.bloqueada_financeiro and not new.bloqueada_financeiro then
    perform public._notificar_revenda(new.id, array['dono','atendente'], 'desbloqueio', 'Depósito liberado',
      'A pendência foi resolvida: vocês voltam a receber pedidos.', '/empresa');
  end if;
  return null;
exception when others then
  raise warning 'notificação de bloqueio falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_bloqueio on public.revendas;
create trigger notif_bloqueio after update of bloqueada_financeiro on public.revendas
  for each row execute function public._notif_bloqueio();

-- Código OTP aguardando envio manual -> admin
create or replace function public._notif_otp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo = 'empresa_negado' then return null; end if; -- tem aviso próprio, com o motivo
  perform public._notificar_admins('otp', 'Código aguardando envio',
    'Celular final ' || right(new.telefone, 4) || ' está esperando o código de verificação.', '/admin/otp');
  return null;
exception when others then
  raise warning 'notificação de OTP falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_otp on public.otp_pendentes;
create trigger notif_otp after insert on public.otp_pendentes
  for each row execute function public._notif_otp();

-- Ímã bloqueado por trotes -> admin
create or replace function public._notif_tag() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'bloqueada' and old.status <> 'bloqueada' and new.trotes > old.trotes then
    perform public._notificar_admins('tag_bloqueada', 'Cliente bloqueado por trotes',
      coalesce(nullif(new.nome_cliente, ''), 'Um cliente') || ' (' || coalesce(new.bairro, 'sem bairro') || ') chegou a '
        || new.trotes || ' trotes e foi bloqueado.', '/admin');
  end if;
  return null;
exception when others then
  raise warning 'notificação de ímã falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_tag on public.tags;
create trigger notif_tag after update of status on public.tags
  for each row execute function public._notif_tag();

-- ---------------------------------------------------------------------
-- RPC: marcar como lidas (todas quando p_ids é nulo)
-- ---------------------------------------------------------------------
create or replace function public.marcar_notificacoes_lidas(p_ids uuid[] default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  update notificacoes set lida_em = now()
   where user_id = auth.uid() and lida_em is null and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end $$;

-- Limpeza: lidas há mais de 30 dias e qualquer uma com mais de 90 dias
create or replace function public._limpar_notificacoes()
returns void language sql security definer set search_path = public as $$
  delete from notificacoes
   where (lida_em is not null and lida_em < now() - interval '30 days')
      or criado_em < now() - interval '90 days';
$$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('butigas-limpar-notificacoes', '15 7 * * *', 'select public._limpar_notificacoes()');
  end if;
end $$;

-- Realtime: o sininho recebe as novas na hora
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notificacoes') then
    alter publication supabase_realtime add table public.notificacoes;
  end if;
end $$;

-- Grants: as auxiliares e os gatilhos ficam fechados; só o "marcar como lidas" é público para logados
revoke execute on function
  public._moeda(numeric),
  public._botijoes(jsonb, int),
  public._notificar(uuid, text, text, text, text),
  public._notificar_revenda(uuid, text[], text, text, text, text),
  public._notificar_admins(text, text, text, text),
  public._notif_pedido_novo(),
  public._notif_ofertas(),
  public._notif_pedido(),
  public._notif_fatura(),
  public._notif_bloqueio(),
  public._notif_otp(),
  public._notif_tag(),
  public._limpar_notificacoes(),
  public.marcar_notificacoes_lidas(uuid[])
  from public, anon, authenticated;
grant execute on function public.marcar_notificacoes_lidas(uuid[]) to authenticated;
