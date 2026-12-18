-- =====================================================================
-- Butigás · 45 · Acesso do admin com código por SMS (segunda etapa)
-- Depois do e-mail e da senha, o admin recebe um código de 6 números por SMS no celular
-- cadastrado em admins.telefone. Só com o código confirmado a sessão vale como admin:
-- is_admin() confere no banco, então quem tiver só a senha não vê nem faz nada de admin.
-- Cada sessão (cada aparelho em que entrou) confirma uma vez e vale por 30 dias.
-- Admin sem telefone cadastrado continua entrando só com a senha.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.admins add column if not exists telefone text;
do $$
begin
  alter table public.admins add constraint admins_telefone_check check (telefone ~ '^55[0-9]{10,11}$');
exception when duplicate_object then null;
end $$;

-- Sessões confirmadas com o código (session_id vem do token de acesso)
create table if not exists public.admin_sessoes (
  session_id    uuid primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  verificado_em timestamptz not null default now()
);
create table if not exists public.codigos_admin (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  session_id  uuid not null,
  codigo      text not null check (codigo ~ '^[0-9]{6}$'),
  tentativas  int not null default 0,
  criado_em   timestamptz not null default now(),
  enviado_em  timestamptz
);
create index if not exists codigos_admin_user_idx on public.codigos_admin (user_id, criado_em desc);
alter table public.admin_sessoes enable row level security;
alter table public.codigos_admin enable row level security;
revoke all on public.admin_sessoes, public.codigos_admin from anon, authenticated;

-- Sessão atual (do token); nula fora de uma chamada com login
create or replace function public._sessao_atual() returns uuid
language sql stable as $$
  select case when x ~ '^[0-9a-f-]{36}$' then x::uuid end
    from (select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'session_id' as x) s
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from admins a
     where a.user_id = auth.uid()
       and (a.telefone is null
            or exists (select 1 from admin_sessoes s
                        where s.session_id = public._sessao_atual() and s.user_id = a.user_id
                          and s.verificado_em > now() - interval '30 days')))
$$;

-- Situação do login: é admin? falta o código? (para a tela de entrada)
create or replace function public.admin_status()
returns json language plpgsql stable security definer set search_path = public as $$
declare a admins;
begin
  select * into a from admins where user_id = auth.uid();
  if a.user_id is null then return json_build_object('admin', false); end if;
  return json_build_object('admin', true, 'precisa_codigo', not public.is_admin(),
                           'final', right(a.telefone, 4));
end $$;

create or replace function public.admin_pedir_codigo()
returns json language plpgsql security definer set search_path = public as $$
declare a admins; v_sess uuid := public._sessao_atual(); v_ult timestamptz;
begin
  select * into a from admins where user_id = auth.uid();
  if a.user_id is null then raise exception 'sem_permissao'; end if;
  if a.telefone is null or public.is_admin() then return json_build_object('ok', true, 'dispensado', true); end if;
  if v_sess is null then raise exception 'nao_autenticado'; end if;

  delete from codigos_admin where criado_em < now() - interval '1 day';
  delete from admin_sessoes where verificado_em < now() - interval '30 days';
  select max(criado_em) into v_ult from codigos_admin where user_id = a.user_id;
  if v_ult > now() - interval '30 seconds' then raise exception 'aguarde_reenviar'; end if;
  if (select count(*) from codigos_admin where user_id = a.user_id and criado_em > now() - interval '1 hour') >= 5 then
    raise exception 'muitos_codigos';
  end if;
  insert into codigos_admin (user_id, session_id, codigo)
  values (a.user_id, v_sess, lpad((floor(random() * 1000000))::int::text, 6, '0'));  -- o gatilho manda o SMS
  return json_build_object('ok', true, 'final', right(a.telefone, 4));
end $$;

create or replace function public.admin_confirmar_codigo(p_codigo text)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_sess uuid := public._sessao_atual(); c codigos_admin;
begin
  if not exists (select 1 from admins where user_id = v_uid) then raise exception 'sem_permissao'; end if;
  if v_sess is null then raise exception 'nao_autenticado'; end if;
  select * into c from codigos_admin where user_id = v_uid and session_id = v_sess
   order by criado_em desc limit 1 for update;
  if c.id is null or c.criado_em < now() - interval '10 minutes' then raise exception 'codigo_expirado'; end if;
  if c.tentativas >= 5 then raise exception 'codigo_travado'; end if;
  if c.codigo <> regexp_replace(coalesce(p_codigo, ''), '\D', '', 'g') then
    -- Responde sem erro: um erro desfaria a contagem de tentativas
    update codigos_admin set tentativas = tentativas + 1 where id = c.id;
    return json_build_object('ok', false, 'erro', case when c.tentativas + 1 >= 5 then 'codigo_travado' else 'codigo_invalido' end);
  end if;
  insert into admin_sessoes (session_id, user_id) values (v_sess, v_uid)
  on conflict (session_id) do update set verificado_em = now(), user_id = excluded.user_id;
  delete from codigos_admin where user_id = v_uid;
  -- Todo acesso novo ao painel avisa os admins (se não foi você, troque a senha)
  perform public._notificar_admins('acesso', 'Novo acesso ao painel admin',
    'Alguém entrou no painel admin com e-mail, senha e o código do SMS. Se não foi você, troque a senha agora.', '/admin');
  return json_build_object('ok', true);
end $$;

-- SMS: o banco chama a função enviar-sms só com o id; ela busca telefone e código aqui
create or replace function public._sms_codigo_admin() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    return null;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'butigas_push_url'),
                    max(decrypted_secret) filter (where name = 'butigas_push_segredo')
               from vault.decrypted_secrets where name in ('butigas_push_url', 'butigas_push_segredo')$q$
    into v_url, v_seg;
  if v_url is null or v_seg is null then return null; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 8000)'
    using replace(v_url, '/enviar-push', '/enviar-sms'),
          jsonb_build_object('codigo_admin_id', new.id),
          jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
  return null;
exception when others then
  raise warning 'sms do admin falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists sms_codigo_admin on public.codigos_admin;
create trigger sms_codigo_admin after insert on public.codigos_admin
  for each row execute function public._sms_codigo_admin();

create or replace function public.codigo_admin_para_sms(p_id uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('telefone', a.telefone, 'codigo', c.codigo)
    from codigos_admin c join admins a on a.user_id = c.user_id
   where c.id = p_id and c.enviado_em is null and c.criado_em > now() - interval '10 minutes' and a.telefone is not null
$$;

create or replace function public.marcar_codigo_admin_sms(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update codigos_admin set enviado_em = now() where id = p_id
$$;

revoke execute on function public._sessao_atual(), public.admin_status(), public.admin_pedir_codigo(),
  public.admin_confirmar_codigo(text), public._sms_codigo_admin(), public.codigo_admin_para_sms(uuid),
  public.marcar_codigo_admin_sms(uuid) from public, anon, authenticated;
grant execute on function public.admin_status(), public.admin_pedir_codigo(), public.admin_confirmar_codigo(text) to authenticated;
grant execute on function public.codigo_admin_para_sms(uuid), public.marcar_codigo_admin_sms(uuid) to service_role;
