-- =====================================================================
-- Butigás · 43 · Celular confirmado por SMS no primeiro pedido
-- No primeiro pedido do aparelho, o cliente informa o celular e digita o código de 4 números
-- que chega por SMS. Assim cada conta fica ligada a um celular de verdade (contra pedido falso)
-- e o depósito escolhido tem um contato para a entrega. Dos próximos pedidos em diante, nada muda.
-- Quem já recebeu uma entrega pelo app não precisa confirmar. Desligar: config
-- verificar_celular_cliente = 'nao'. Pode ser rodada mais de uma vez.
-- =====================================================================
insert into public.config (chave, valor, descricao) values
  ('verificar_celular_cliente', 'sim', 'Primeiro pedido só com o celular confirmado por SMS (sim/nao)'),
  ('max_sms_cliente_dia', '500', 'Teto de SMS de confirmação de cliente por dia (protege o saldo de SMS)')
on conflict (chave) do nothing;

-- Celular confirmado de cada aparelho (conta anônima). Some junto com a conta ("Excluir meus dados").
create table if not exists public.celulares_cliente (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  telefone      text not null,
  verificado_em timestamptz not null default now()
);
create index if not exists celulares_cliente_tel_idx on public.celulares_cliente (telefone);
alter table public.celulares_cliente enable row level security;

-- Códigos enviados (valem 10 minutos, 5 tentativas)
create table if not exists public.codigos_cliente (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  telefone    text not null,
  codigo      text not null check (codigo ~ '^[0-9]{4}$'),
  tentativas  int not null default 0,
  criado_em   timestamptz not null default now(),
  enviado_em  timestamptz
);
create index if not exists codigos_cliente_user_idx on public.codigos_cliente (user_id, criado_em desc);
create index if not exists codigos_cliente_tel_idx on public.codigos_cliente (telefone, criado_em desc);
create index if not exists codigos_cliente_criado_idx on public.codigos_cliente (criado_em);
alter table public.codigos_cliente enable row level security;
revoke all on public.celulares_cliente, public.codigos_cliente from anon, authenticated;

-- Precisa confirmar? Só se a trava estiver ligada, o aparelho ainda não confirmou e nunca recebeu entrega
create or replace function public._precisa_celular(p_uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select cfg_txt('verificar_celular_cliente', 'sim') = 'sim'
     and not exists (select 1 from celulares_cliente where user_id = p_uid)
     and not exists (select 1 from pedidos p join tags t on t.id = p.tag_id
                      where t.user_id = p_uid and p.status = 'entregue')
$$;

create or replace function public.meu_celular()
returns json language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_tel text;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  select telefone into v_tel from celulares_cliente where user_id = v_uid;
  return json_build_object('precisa', public._precisa_celular(v_uid), 'telefone', v_tel);
end $$;

-- Envia o código por SMS. As travas vêm antes de gastar SMS.
create or replace function public.pedir_codigo_cliente(p_telefone text)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_tel text; v_ult timestamptz;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  v_tel := public._normalizar_telefone(p_telefone);
  if substr(v_tel, 5, 1) <> '9' or length(v_tel) <> 13 then raise exception 'celular_invalido'; end if;
  -- Celular de quem foi bloqueado por trote não confirma outra conta
  if exists (select 1 from tags where status = 'bloqueada' and telefone_cliente = v_tel)
     or exists (select 1 from celulares_cliente c join tags t on t.user_id = c.user_id
                 where c.telefone = v_tel and t.status = 'bloqueada') then
    raise exception 'tag_bloqueada';
  end if;

  delete from codigos_cliente where criado_em < now() - interval '1 day';
  select max(criado_em) into v_ult from codigos_cliente where user_id = v_uid;
  if v_ult > now() - interval '30 seconds' then raise exception 'aguarde_reenviar'; end if;
  if (select count(*) from codigos_cliente where user_id = v_uid and criado_em > now() - interval '1 hour') >= 3
     or (select count(*) from codigos_cliente where telefone = v_tel and criado_em > now() - interval '1 hour') >= 3 then
    raise exception 'muitos_codigos';
  end if;
  if (select count(*) from codigos_cliente where criado_em > now() - interval '1 day') >= cfg_num('max_sms_cliente_dia', 500) then
    raise exception 'sistema_ocupado';
  end if;
  perform public._limitar_ip('sms_cliente', 5, interval '1 hour');

  insert into codigos_cliente (user_id, telefone, codigo)
  values (v_uid, v_tel, lpad((floor(random() * 10000))::int::text, 4, '0'));  -- o gatilho manda o SMS
  return json_build_object('ok', true, 'telefone', v_tel);
end $$;

-- Confere o código: certo, o aparelho fica confirmado com esse celular
create or replace function public.confirmar_codigo_cliente(p_codigo text)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); c codigos_cliente;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  select * into c from codigos_cliente where user_id = v_uid order by criado_em desc limit 1 for update;
  if c.id is null or c.criado_em < now() - interval '10 minutes' then raise exception 'codigo_expirado'; end if;
  if c.tentativas >= 5 then raise exception 'codigo_travado'; end if;
  if c.codigo <> regexp_replace(coalesce(p_codigo, ''), '\D', '', 'g') then
    -- Responde sem erro: um erro desfaria a contagem de tentativas
    update codigos_cliente set tentativas = tentativas + 1 where id = c.id;
    return json_build_object('ok', false, 'erro', case when c.tentativas + 1 >= 5 then 'codigo_travado' else 'codigo_invalido' end);
  end if;
  insert into celulares_cliente (user_id, telefone) values (v_uid, c.telefone)
  on conflict (user_id) do update set telefone = excluded.telefone, verificado_em = now();
  delete from codigos_cliente where user_id = v_uid;
  -- O depósito escolhido vê este número (só depois que o cliente aceita a oferta dele)
  update tags set telefone_cliente = c.telefone where user_id = v_uid and status = 'ativa';
  return json_build_object('ok', true, 'telefone', c.telefone);
end $$;

-- SMS: o banco chama a função enviar-sms só com o id; ela busca telefone e código aqui
create or replace function public._sms_codigo_cliente() returns trigger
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
          jsonb_build_object('codigo_cliente_id', new.id),
          jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
  return null;
exception when others then
  raise warning 'sms do cliente falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists sms_codigo_cliente on public.codigos_cliente;
create trigger sms_codigo_cliente after insert on public.codigos_cliente
  for each row execute function public._sms_codigo_cliente();

create or replace function public.codigo_cliente_para_sms(p_id uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('telefone', telefone, 'codigo', codigo)
    from codigos_cliente where id = p_id and enviado_em is null and criado_em > now() - interval '10 minutes'
$$;

create or replace function public.marcar_codigo_cliente_sms(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update codigos_cliente set enviado_em = now() where id = p_id
$$;

-- criar_pedido: igual ao da 41, mais a trava do celular e o número no endereço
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
  v_cel text;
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
  -- Primeiro pedido: o celular precisa estar confirmado por SMS
  if public._precisa_celular(v_uid) then raise exception 'celular_nao_verificado'; end if;
  select telefone into v_cel from celulares_cliente where user_id = v_uid;
  if v_cel is not null and t.telefone_cliente is distinct from v_cel then
    update tags set telefone_cliente = v_cel where id = t.id;
  end if;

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
  -- Travas contra robôs: botão de emergência, disjuntor geral e limite por IP
  if cfg_txt('pedidos_pausados', 'nao') = 'sim' then raise exception 'pedidos_pausados'; end if;
  if (select count(*) from pedidos where criado_em > now() - interval '1 minute') >= cfg_num('max_pedidos_minuto', 120) then
    raise exception 'sistema_ocupado';
  end if;
  perform public._limitar_ip('pedido', cfg_num('max_pedidos_hora_ip', 10)::int, interval '1 hour');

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

-- Limpeza diária: celular de quem não pede há 12 meses (como o nome e o endereço) e códigos velhos
create or replace function public._limpar_celulares() returns json
language plpgsql security definer set search_path = public as $$
declare v_cel int; v_cod int;
begin
  delete from celulares_cliente c
   where c.verificado_em < now() - interval '12 months'
     and not exists (select 1 from pedidos p join tags t on t.id = p.tag_id
                      where t.user_id = c.user_id and p.criado_em > now() - interval '12 months');
  get diagnostics v_cel = row_count;
  delete from codigos_cliente where criado_em < now() - interval '1 day';
  get diagnostics v_cod = row_count;
  return json_build_object('celulares', v_cel, 'codigos', v_cod);
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('butigas-limpar-celulares', '30 6 * * *', 'select public._limpar_celulares()'); -- 3h30 em Brasília
  end if;
exception when others then
  raise notice 'agendamento da limpeza de celulares: %', sqlerrm;
end $$;

revoke execute on function public._limpar_celulares() from public, anon, authenticated;
revoke execute on function public._precisa_celular(uuid), public.meu_celular(), public.pedir_codigo_cliente(text),
  public.confirmar_codigo_cliente(text), public._sms_codigo_cliente(), public.codigo_cliente_para_sms(uuid),
  public.marcar_codigo_cliente_sms(uuid) from public, anon, authenticated;
grant execute on function public.meu_celular(), public.pedir_codigo_cliente(text), public.confirmar_codigo_cliente(text) to authenticated;
grant execute on function public.codigo_cliente_para_sms(uuid), public.marcar_codigo_cliente_sms(uuid) to service_role;
