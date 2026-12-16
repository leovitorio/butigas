-- =====================================================================
-- Butigás · 08 · Prospecção manual e confirmação pela própria empresa
-- 1) O admin cadastra nome, endereço e telefone (achados no Google).
-- 2) Envia o convite pelo WhatsApp (admin_convidar_prospect).
-- 3) A empresa entra em /empresa com o telefone e o código recebido no
--    WhatsApp e, só com isso, vira revenda. CNPJ e registro ANP o admin completa depois.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

alter table public.prospects alter column cnpj drop not null;
alter table public.prospects add column if not exists convidado_em timestamptz;
-- Revenda confirmada pelo código pode ainda não ter estes dados
alter table public.revendas alter column cnpj drop not null;
alter table public.revendas alter column registro_anp drop not null;

-- Só dígitos, sem o 55 (DDD + número), para comparar telefones
create or replace function public._tel_curto(p text)
returns text language sql immutable as $$
  select case when d ~ '^55[0-9]{10,11}$' then substr(d, 3) else d end
    from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x
$$;

create or replace function public._cnpj_valido(p text)
returns boolean language plpgsql immutable as $$
declare
  pesos int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
  s int; r int;
begin
  if p !~ '^[0-9]{14}$' or p ~ '^([0-9])\1{13}$' then return false; end if;
  for dv in 0..1 loop
    s := 0;
    for i in 1..(12 + dv) loop
      s := s + substr(p, i, 1)::int * pesos[i + 1 - dv];
    end loop;
    r := s % 11;
    if substr(p, 13 + dv, 1)::int <> (case when r < 2 then 0 else 11 - r end) then return false; end if;
  end loop;
  return true;
end $$;

-- ---------------------------------------------------------------------
-- Admin: cadastrar e convidar
-- ---------------------------------------------------------------------
create or replace function public.admin_adicionar_prospect(
  p_nome text, p_endereco text, p_telefone text, p_municipio text, p_regiao text,
  p_bairro text default null, p_cep text default null,
  p_lat double precision default null, p_lng double precision default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_tel text; v_status text; v_id uuid;
begin
  perform public._exigir_admin();
  if coalesce(trim(p_nome), '') = '' or coalesce(trim(p_endereco), '') = ''
     or coalesce(trim(p_municipio), '') = '' or coalesce(p_regiao, '') not in ('BH','Itabira') then
    raise exception 'dados_invalidos';
  end if;
  v_tel := public._tel_curto(public._normalizar_telefone(p_telefone));

  -- Quem pediu para não ser contatado não volta para a lista
  select status_prospeccao into v_status from prospects
   where v_tel in (public._tel_curto(telefone1), public._tel_curto(telefone2))
   order by (status_prospeccao = 'descartado') desc limit 1;
  if v_status = 'descartado' then raise exception 'prospect_descartado'; end if;
  if v_status is not null then raise exception 'prospect_duplicado'; end if;
  if exists (select 1 from revenda_membros where telefone = '55' || v_tel) then
    raise exception 'telefone_em_outra_revenda';
  end if;

  insert into prospects (nome_fantasia, endereco, telefone1, municipio, regiao, bairro, cep, lat, lng, geocodificado_em)
  values (trim(p_nome), trim(p_endereco), v_tel, trim(p_municipio), p_regiao, nullif(trim(coalesce(p_bairro, '')), ''),
          nullif(regexp_replace(coalesce(p_cep, ''), '[^0-9]', '', 'g'), ''),
          p_lat, p_lng, case when p_lat is not null then now() end)
  returning id into v_id;
  return json_build_object('ok', true, 'prospect_id', v_id);
end $$;

-- Libera o telefone para entrar em /empresa (o login só aceita números conhecidos)
create or replace function public.admin_convidar_prospect(p_prospect_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare pr prospects; v_tel text;
begin
  perform public._exigir_admin();
  select * into pr from prospects where id = p_prospect_id for update;
  if not found then raise exception 'prospect_inexistente'; end if;
  if pr.status_prospeccao = 'descartado' then raise exception 'prospect_descartado'; end if;
  if pr.revenda_id is not null then raise exception 'prospect_ja_convertido'; end if;
  v_tel := public._normalizar_telefone(coalesce(nullif(pr.telefone1, ''), pr.telefone2));
  if exists (select 1 from revenda_membros where telefone = v_tel) then raise exception 'telefone_em_outra_revenda'; end if;
  perform public._garantir_usuario_telefone(v_tel);
  update prospects set convidado_em = now() where id = pr.id;
  return json_build_object('ok', true, 'telefone', v_tel);
end $$;

-- ---------------------------------------------------------------------
-- Empresa: ver o convite e confirmar o cadastro
-- ---------------------------------------------------------------------
-- Convite do usuário atual, pelo telefone que ele provou ter (código do WhatsApp)
create or replace function public._meu_convite()
returns public.prospects language sql stable security definer set search_path = public as $$
  select p.*
    from prospects p
    join auth.users u on u.id = auth.uid() and u.phone_confirmed_at is not null and coalesce(u.phone, '') <> ''
   where p.convidado_em is not null and p.revenda_id is null and p.status_prospeccao <> 'descartado'
     and public._tel_curto(coalesce(nullif(p.telefone1, ''), p.telefone2)) = public._tel_curto(u.phone)
     and not exists (select 1 from revenda_membros m where m.user_id = u.id)
   order by p.convidado_em desc limit 1
$$;

create or replace function public.meu_convite()
returns json language plpgsql stable security definer set search_path = public as $$
declare pr prospects;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  select * into pr from public._meu_convite();
  if pr.id is null then return null; end if;
  return json_build_object('nome', coalesce(pr.nome_fantasia, pr.razao_social), 'endereco', pr.endereco,
                           'bairro', pr.bairro, 'municipio', pr.municipio,
                           'cep', pr.cep, 'tem_posicao', pr.lat is not null and pr.lng is not null,
                           'telefone', coalesce(nullif(pr.telefone1, ''), pr.telefone2));
end $$;

-- Entrar com o código já confirma a empresa: o app chama esta função logo depois do login.
-- A posição só é pedida quando a prospecção ainda não tem uma. CNPJ e registro ANP ficam
-- para o admin completar em Revendas.
drop function if exists public.confirmar_cadastro_empresa(text, text, text, text, double precision, double precision, text);
create or replace function public.aceitar_convite(
  p_lat double precision default null, p_lng double precision default null,
  p_endereco text default null, p_bairro text default null)
returns json language plpgsql security definer set search_path = public as $$
declare pr prospects; v_cnpj text; v_rev uuid; v_tel text; v_lat double precision; v_lng double precision; v_nome text;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  select * into pr from public._meu_convite();
  if pr.id is null then raise exception 'convite_inexistente'; end if;
  perform 1 from prospects where id = pr.id and revenda_id is null for update;
  if not found then raise exception 'convite_inexistente'; end if;

  if p_lat is not null and p_lng is not null then v_lat := p_lat; v_lng := p_lng;
  else v_lat := pr.lat; v_lng := pr.lng; end if;
  if v_lat is null or v_lng is null or v_lat not between -34 and 6 or v_lng not between -74 and -34 then
    raise exception 'localizacao_obrigatoria';
  end if;
  if coalesce(trim(p_endereco), '') <> '' then
    pr.endereco := trim(p_endereco); pr.bairro := nullif(trim(coalesce(p_bairro, '')), '');
  end if;
  v_nome := coalesce(pr.nome_fantasia, pr.razao_social, 'Revenda');
  v_cnpj := case when public._cnpj_valido(pr.cnpj) and not exists (select 1 from revendas where cnpj = pr.cnpj) then pr.cnpj end;
  v_tel := public._normalizar_telefone(coalesce(nullif(pr.telefone1, ''), pr.telefone2));

  insert into revendas (nome, cnpj, registro_anp, telefone_principal, endereco, municipio, regiao,
                        lat, lng, raio_km, limite_credito, prospect_id)
  values (v_nome, v_cnpj, nullif(trim(coalesce(pr.registro_anp, '')), ''), v_tel,
          nullif(concat_ws(' - ', pr.endereco, pr.bairro), ''), pr.municipio, pr.regiao,
          v_lat, v_lng, 20, cfg_num('limite_credito_padrao', 300), pr.id)
  returning id into v_rev;
  perform public._adicionar_membro(v_rev, v_tel, 'dono', null);

  update prospects set status_prospeccao = 'cadastrado', revenda_id = v_rev,
                       endereco = pr.endereco, bairro = pr.bairro, lat = v_lat, lng = v_lng
   where id = pr.id;

  perform public._notificar_admins('cadastro', 'Novo depósito confirmado',
    v_nome || ' (' || pr.municipio || ') entrou com o código e já recebe pedidos.'
      || case when v_cnpj is null or coalesce(trim(pr.registro_anp), '') = ''
              then ' Complete o CNPJ e o registro ANP.' else '' end, '/admin/revendas');
  return json_build_object('ok', true, 'revenda_id', v_rev);
end $$;

-- ---------------------------------------------------------------------
-- Send SMS Hook em Postgres: o código pedido no login aparece em /admin/otp
-- para você enviar pelo WhatsApp. Ligue em Authentication > Hooks >
-- Send SMS hook > Postgres > public.hook_enviar_sms.
-- (Para envio automático pela WhatsApp Cloud API, use a Edge Function enviar-otp.)
-- ---------------------------------------------------------------------
create or replace function public.hook_enviar_sms(event jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_tel text; v_cod text; r json;
begin
  v_tel := coalesce(nullif(event #>> '{sms,phone}', ''), nullif(event #>> '{user,new_phone}', ''), event #>> '{user,phone}');
  v_cod := event #>> '{sms,otp}';
  if coalesce(v_tel, '') = '' or coalesce(v_cod, '') = '' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'Telefone ou código ausente'));
  end if;
  r := public.registrar_otp(v_tel, v_cod, event #>> '{sms,sms_type}');
  if not (r ->> 'ok')::boolean then
    return jsonb_build_object('error', jsonb_build_object('http_code', 429, 'message', 'too many requests'));
  end if;
  return '{}'::jsonb;
end $$;

revoke execute on function
  public._tel_curto(text), public._cnpj_valido(text), public._meu_convite(), public.meu_convite(),
  public.admin_adicionar_prospect(text, text, text, text, text, text, text, double precision, double precision),
  public.admin_convidar_prospect(uuid),
  public.aceitar_convite(double precision, double precision, text, text),
  public.hook_enviar_sms(jsonb)
  from public, anon, authenticated;
grant execute on function
  public.meu_convite(),
  public.admin_adicionar_prospect(text, text, text, text, text, text, text, double precision, double precision),
  public.admin_convidar_prospect(uuid),
  public.aceitar_convite(double precision, double precision, text, text)
  to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant execute on function public.hook_enviar_sms(jsonb) to supabase_auth_admin;
  end if;
end $$;
