-- =====================================================================
-- Butigás · Aviso por SMS a depósitos com cadastro ainda não ativado
-- A cada pedido de cliente, os 3 depósitos mais perto que ainda não ativaram o cadastro
-- (cadastro aguardando validação ou dono que nunca entrou no app) recebem um SMS dizendo
-- que há pedidos na região. Limites para controlar o custo:
--   · até 3 por pedido, até 30 por dia, 1 por depósito a cada 7 dias;
--   · só das 8h às 20h (horário de Brasília); fora disso fica na fila para as 8h;
--   · atingido o limite do dia, os pedidos seguintes do dia não disparam nada.
-- O depósito que pedir para parar (SAIR) é marcado pelo admin e não recebe mais.
-- Os valores ficam na tabela config e podem ser ajustados. Pode ser rodada mais de uma vez.
-- =====================================================================

insert into public.config (chave, valor, descricao) values
  ('aviso_sms_por_pedido',      '3',  'Aviso por SMS: depósitos não ativados avisados a cada pedido'),
  ('aviso_sms_max_dia',         '30', 'Aviso por SMS: máximo de SMS por dia'),
  ('aviso_sms_intervalo_dias',  '7',  'Aviso por SMS: dias até o mesmo depósito poder receber outro'),
  ('aviso_sms_hora_inicio',     '8',  'Aviso por SMS: hora em que começa o envio (Brasília)'),
  ('aviso_sms_hora_fim',        '20', 'Aviso por SMS: hora em que para o envio (Brasília)')
on conflict (chave) do nothing;

-- Depósito que pediu para não receber mais
alter table public.revendas add column if not exists aviso_sms_parado_em timestamptz;

create table if not exists public.avisos_sms (
  id            uuid primary key default gen_random_uuid(),
  revenda_id    uuid not null references public.revendas(id) on delete cascade,
  pedido_id     uuid references public.pedidos(id) on delete set null,
  telefone      text not null,
  mensagem      text not null,
  distancia_km  numeric(6,1),
  status        text not null default 'fila' check (status in ('fila','enviando','enviado','erro','cancelado')),
  agendado_para timestamptz not null default now(),
  tentado_em    timestamptz,
  enviado_em    timestamptz,
  criado_em     timestamptz not null default now()
);
create index if not exists avisos_sms_revenda_idx on public.avisos_sms (revenda_id, criado_em desc);
create index if not exists avisos_sms_fila_idx on public.avisos_sms (status, agendado_para);
create index if not exists avisos_sms_dia_idx on public.avisos_sms (agendado_para);
alter table public.avisos_sms enable row level security;
-- Sem políticas: leitura e escrita só pelas funções abaixo

-- O depósito ainda não ativou o cadastro: aguarda validação ou o dono nunca entrou no app
create or replace function public._deposito_nao_ativado(p_revenda uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(r.aguardando_validacao, false)
      or not exists (select 1 from acessos a join revenda_membros d on d.user_id = a.user_id
                      where d.revenda_id = r.id and d.papel = 'dono')
    from revendas r where r.id = p_revenda
$$;

-- Celular do depósito para SMS (55 + DDD + 9 dígitos); fixo não recebe SMS
create or replace function public._celular_deposito(p_revenda uuid)
returns text language sql stable security definer set search_path = public as $$
  select x.f from (
    select case when length(d) in (10, 11) then '55' || d else d end as f, ordem
      from (select regexp_replace(coalesce(r.telefone_principal, ''), '\D', '', 'g') as d, 0 as ordem
              from revendas r where r.id = p_revenda
            union all
            select regexp_replace(coalesce(m.telefone, ''), '\D', '', 'g'), 1
              from revenda_membros m where m.revenda_id = p_revenda and m.papel = 'dono') t
  ) x
  where x.f ~ '^55[1-9][0-9]9[0-9]{8}$'
  order by x.ordem
  limit 1
$$;

-- Hora de envio: agora, se estiver entre as 8h e as 20h de Brasília; senão, às 8h seguintes
create or replace function public._hora_aviso_sms(p_quando timestamptz default now())
returns timestamptz language plpgsql stable security definer set search_path = public as $$
declare
  v_local timestamp := p_quando at time zone 'America/Sao_Paulo';
  v_ini int := cfg_num('aviso_sms_hora_inicio', 8)::int;
  v_fim int := cfg_num('aviso_sms_hora_fim', 20)::int;
  v_h int := extract(hour from v_local)::int;
begin
  if v_h >= v_ini and v_h < v_fim then return p_quando; end if;
  if v_h < v_ini then return (v_local::date + make_time(v_ini, 0, 0)) at time zone 'America/Sao_Paulo'; end if;
  return ((v_local::date + 1) + make_time(v_ini, 0, 0)) at time zone 'America/Sao_Paulo';
end $$;

-- Chama a função enviar-sms com o aviso (o endereço é o mesmo do enviar-push, trocando o nome).
-- Devolve true se a chamada saiu; sem pg_net ou sem Vault (ex.: banco de teste), fica na fila.
create or replace function public._disparar_aviso_sms(p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    return false;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'butigas_push_url'),
                    max(decrypted_secret) filter (where name = 'butigas_push_segredo')
               from vault.decrypted_secrets where name in ('butigas_push_url', 'butigas_push_segredo')$q$
    into v_url, v_seg;
  if v_url is null or v_seg is null then return false; end if;
  update avisos_sms set status = 'enviando', tentado_em = now() where id = p_id and status = 'fila';
  if not found then return false; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 8000)'
    using replace(v_url, '/enviar-push', '/enviar-sms'),
          jsonb_build_object('aviso_sms_id', p_id),
          jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
  return true;
exception when others then
  raise warning 'aviso por SMS falhou: %', sqlerrm;
  return false;
end $$;

-- Escolhe os depósitos não ativados mais perto do pedido e grava os avisos
create or replace function public._avisar_depositos_nao_ativados(p_pedido uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  p record;
  v_quando timestamptz := public._hora_aviso_sms(now());
  v_dia date := (v_quando at time zone 'America/Sao_Paulo')::date;
  v_max int := cfg_num('aviso_sms_max_dia', 30)::int;
  v_por int := cfg_num('aviso_sms_por_pedido', 3)::int;
  v_dias int := cfg_num('aviso_sms_intervalo_dias', 7)::int;
  v_usados int;
  v_msg text;
  v_n int := 0;
  c record;
  v_id uuid;
begin
  select pe.id, coalesce(pe.lat, t.lat) as lat, coalesce(pe.lng, t.lng) as lng, pe.itens
    into p from pedidos pe left join tags t on t.id = pe.tag_id where pe.id = p_pedido;
  if p.id is null or p.lat is null or p.lng is null then return 0; end if;

  -- Limite do dia (o dia em que o SMS vai sair); um de cada vez para não passar do limite
  perform pg_advisory_xact_lock(hashtext('butigas_avisos_sms'));
  select count(*) into v_usados from avisos_sms
   where status <> 'cancelado' and (agendado_para at time zone 'America/Sao_Paulo')::date = v_dia;
  if v_usados >= v_max then return 0; end if;

  -- Pedido só de água: "agua"; com gás (ou pedido antigo, sem itens): "gas"
  v_msg := 'Butigas: ha pedidos de '
        || case when jsonb_typeof(p.itens) = 'array' and jsonb_array_length(p.itens) > 0
                     and not exists (select 1 from jsonb_array_elements(p.itens) i where i ->> 'tipo' is distinct from 'AGUA20')
                then 'agua' else 'gas' end
        || ' na sua regiao e seu deposito pode comecar a recebe-los. Ative seu cadastro: butigas.com.br SAIR p/ parar';

  for c in
    select r.id, f.fone, public.distancia_km(p.lat, p.lng, r.lat, r.lng) as km
      from revendas r
      cross join lateral (select public._celular_deposito(r.id) as fone) f
     where not r.teste and r.excluida_em is null and r.aviso_sms_parado_em is null
       and r.lat is not null and r.lng is not null
       and public.distancia_km(p.lat, p.lng, r.lat, r.lng) <= r.raio_km
       and public._deposito_nao_ativado(r.id)
       and f.fone is not null
       and not exists (select 1 from avisos_sms a
                        where (a.revenda_id = r.id or a.telefone = f.fone) and a.status <> 'cancelado'
                          and a.criado_em > now() - make_interval(days => v_dias))
     order by public.distancia_km(p.lat, p.lng, r.lat, r.lng), r.criado_em
     limit greatest(0, least(v_por, v_max - v_usados))
  loop
    -- Dois depósitos com o mesmo celular: só um SMS
    continue when exists (select 1 from avisos_sms a where a.pedido_id = p_pedido and a.telefone = c.fone);
    insert into avisos_sms (revenda_id, pedido_id, telefone, mensagem, distancia_km, agendado_para)
    values (c.id, p_pedido, c.fone, v_msg, round(c.km::numeric, 1), v_quando)
    returning id into v_id;
    v_n := v_n + 1;
    if v_quando <= now() then perform public._disparar_aviso_sms(v_id); end if;
  end loop;
  return v_n;
end $$;

create or replace function public._aviso_sms_pedido_novo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._avisar_depositos_nao_ativados(new.id);
  return null;
exception when others then
  raise warning 'avisos por SMS do pedido falharam: %', sqlerrm;  -- o pedido segue normalmente
  return null;
end $$;

drop trigger if exists aviso_sms_pedido_novo on public.pedidos;
create trigger aviso_sms_pedido_novo after insert on public.pedidos
  for each row execute function public._aviso_sms_pedido_novo();

-- A função enviar-sms pede aqui o telefone e o texto. Se o depósito já ativou ou pediu para
-- parar, o aviso é cancelado e nada sai.
create or replace function public.aviso_sms_para_envio(p_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare a record;
begin
  select v.id, v.telefone, v.mensagem, v.revenda_id, r.aviso_sms_parado_em, r.excluida_em
    into a from avisos_sms v join revendas r on r.id = v.revenda_id
   where v.id = p_id and v.status in ('fila', 'enviando') and v.agendado_para <= now() + interval '1 minute';
  if a.id is null then return null; end if;
  if a.aviso_sms_parado_em is not null or a.excluida_em is not null or not public._deposito_nao_ativado(a.revenda_id) then
    update avisos_sms set status = 'cancelado' where id = p_id;
    return null;
  end if;
  return json_build_object('telefone', a.telefone, 'mensagem', a.mensagem);
end $$;

-- A função enviar-sms diz se a Comtele aceitou
create or replace function public.marcar_aviso_sms(p_id uuid, p_ok boolean)
returns void language sql security definer set search_path = public as $$
  update avisos_sms
     set status = case when p_ok then 'enviado' else 'erro' end,
         enviado_em = case when p_ok then now() end
   where id = p_id and status in ('fila', 'enviando')
$$;

-- A cada 5 minutos: manda os que estavam na fila (fora do horário) e dá como erro o que travou
create or replace function public._enviar_avisos_sms_fila()
returns int language plpgsql security definer set search_path = public as $$
declare x record; v_n int := 0;
begin
  update avisos_sms set status = 'erro' where status = 'enviando' and tentado_em < now() - interval '30 minutes';
  update avisos_sms v set status = 'cancelado'
    from revendas r
   where r.id = v.revenda_id and v.status = 'fila'
     and (r.aviso_sms_parado_em is not null or r.excluida_em is not null or not public._deposito_nao_ativado(r.id));
  -- Se a fila passou do horário (ex.: cron parado), não manda à noite: reagenda para o próximo horário
  if public._hora_aviso_sms(now()) > now() then return 0; end if;
  for x in select id from avisos_sms where status = 'fila' and agendado_para <= now() order by agendado_para limit 50 loop
    if public._disparar_aviso_sms(x.id) then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('butigas-avisos-sms', '*/5 * * * *', 'select public._enviar_avisos_sms_fila()');
  end if;
exception when others then
  raise notice 'agendamento dos avisos por SMS falhou: %', sqlerrm;
end $$;

-- Tempo real: a tela do admin atualiza sozinha
create or replace function public._sinal_avisos_sms() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('butigas.silencio', true) = 'on' then return null; end if;
  perform public._sinal('avisos_sms', null, null);
  return null;
exception when others then
  return null;
end $$;
drop trigger if exists sinal_avisos_sms on public.avisos_sms;
create trigger sinal_avisos_sms after insert or update or delete on public.avisos_sms
  for each statement execute function public._sinal_avisos_sms();

-- Admin: avisos enviados, quem ativou depois e quem pediu para parar
create or replace function public.admin_avisos_sms()
returns json language plpgsql stable security definer set search_path = public as $$
declare v json; v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform public._exigir_admin();
  with avisados as (
    select distinct on (a.revenda_id) a.revenda_id, r.nome, r.municipio, r.aviso_sms_parado_em,
           not public._deposito_nao_ativado(r.id) as ativou
      from avisos_sms a join revendas r on r.id = a.revenda_id
     where a.status = 'enviado'
  )
  select json_build_object(
    'hoje', (select count(*) from avisos_sms where status <> 'cancelado'
              and (agendado_para at time zone 'America/Sao_Paulo')::date = v_hoje),
    'max_dia', cfg_num('aviso_sms_max_dia', 30),
    'por_pedido', cfg_num('aviso_sms_por_pedido', 3),
    'intervalo_dias', cfg_num('aviso_sms_intervalo_dias', 7),
    'hora_inicio', cfg_num('aviso_sms_hora_inicio', 8),
    'hora_fim', cfg_num('aviso_sms_hora_fim', 20),
    'enviados', (select count(*) from avisos_sms where status = 'enviado'),
    'na_fila', (select count(*) from avisos_sms where status in ('fila', 'enviando')),
    'depositos_avisados', (select count(*) from avisados),
    'ativaram', (select count(*) from avisados where ativou),
    'itens', coalesce((
      select json_agg(json_build_object(
               'id', a.id, 'revenda_id', a.revenda_id, 'deposito', r.nome, 'municipio', r.municipio,
               'telefone', a.telefone, 'distancia_km', a.distancia_km, 'status', a.status,
               'agendado_para', a.agendado_para, 'enviado_em', a.enviado_em, 'criado_em', a.criado_em,
               'ativou', not public._deposito_nao_ativado(r.id), 'parado', r.aviso_sms_parado_em is not null)
             order by a.criado_em desc)
        from (select * from avisos_sms order by criado_em desc limit 300) a
        join revendas r on r.id = a.revenda_id), '[]'::json)
  ) into v;
  return v;
end $$;

-- Admin: o depósito pediu para parar (respondeu SAIR) ou voltou a aceitar
create or replace function public.admin_parar_avisos_sms(p_revenda_id uuid, p_parar boolean)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  update revendas set aviso_sms_parado_em = case when p_parar then coalesce(aviso_sms_parado_em, now()) end
   where id = p_revenda_id;
  if not found then raise exception 'revenda_inexistente'; end if;
  if p_parar then
    update avisos_sms set status = 'cancelado' where revenda_id = p_revenda_id and status = 'fila';
  end if;
  perform public._sinal('avisos_sms', null, null);
  return json_build_object('ok', true, 'parado', p_parar);
end $$;

revoke execute on function public._deposito_nao_ativado(uuid), public._celular_deposito(uuid),
  public._hora_aviso_sms(timestamptz), public._disparar_aviso_sms(uuid),
  public._avisar_depositos_nao_ativados(uuid), public._aviso_sms_pedido_novo(),
  public.aviso_sms_para_envio(uuid), public.marcar_aviso_sms(uuid, boolean),
  public._enviar_avisos_sms_fila(), public._sinal_avisos_sms(),
  public.admin_avisos_sms(), public.admin_parar_avisos_sms(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.aviso_sms_para_envio(uuid), public.marcar_aviso_sms(uuid, boolean) to service_role;
grant execute on function public.admin_avisos_sms(), public.admin_parar_avisos_sms(uuid, boolean) to authenticated;
