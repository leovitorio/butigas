-- =====================================================================
-- Butigás · 09 · Código de acesso da empresa enviado pelo admin
-- Não depende do provedor Phone nem do hook de SMS: o banco gera o código,
-- o admin envia pelo WhatsApp e a empresa digita em /empresa/login.
-- Código de 6 dígitos: o último gerado vale até ser pedido outro e trava em 5 erros seguidos.
--
-- Como vira login: ao acertar o código, a conta recebe uma senha aleatória
-- nova, devolvida uma única vez ao app, que entra com ela na mesma hora.
-- A senha nunca é mostrada nem guardada, e o e-mail é interno (.invalid).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.codigos_empresa (
  telefone   text primary key check (telefone ~ '^55[0-9]{10,11}$'),
  codigo     text not null check (codigo ~ '^[0-9]{6}$'),
  tentativas int not null default 0,
  criado_em  timestamptz not null default now(),
  expira_em  timestamptz not null default 'infinity'
);
-- Antes o código vencia em 24 horas; os que ainda valiam passam a valer até pedirem outro
alter table public.codigos_empresa alter column expira_em set default 'infinity';
update public.codigos_empresa set expira_em = 'infinity' where expira_em > now() and expira_em <> 'infinity';
-- Ninguém lê nem escreve direto: só as funções abaixo
alter table public.codigos_empresa enable row level security;
revoke all on public.codigos_empresa from anon, authenticated;

create or replace function public._email_interno(p_telefone text)
returns text language sql immutable as $$ select p_telefone || '@empresa.butigas.invalid' $$;

-- Celular com e sem o 9 depois do DDD é o mesmo número: "31 9 8888-7777" = "31 8888-7777"
create or replace function public._chave_tel(p text)
returns text language sql immutable as $$
  select regexp_replace(public._tel_curto(p), '^([0-9]{2})9([6-9][0-9]{7})$', '\1\2')
$$;

-- O número como está cadastrado: igual ao digitado ou, se não houver, o mesmo com ou sem o 9
create or replace function public._telefone_cadastrado(p_telefone text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select x.tel from (
       select m.telefone as tel, 0 as ordem from revenda_membros m
       union all
       select '55' || public._tel_curto(coalesce(nullif(p.telefone1, ''), p.telefone2)), case when p.status_prospeccao = 'descartado' then 2 else 1 end
         from prospects p where p.revenda_id is null) x
      where public._chave_tel(x.tel) = public._chave_tel(p_telefone) and x.tel ~ '^55[0-9]{10,11}$'
      order by x.tel <> p_telefone, x.ordem limit 1),
    p_telefone)
$$;

-- Conta que não pode entrar por código: admin ou conta com e-mail de verdade
create or replace function public._conta_protegida(p_telefone text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from auth.users u
                  where u.phone = p_telefone
                    and (coalesce(u.email, '') not in ('', public._email_interno(p_telefone))
                         or exists (select 1 from admins a where a.user_id = u.id)))
$$;

create or replace function public._gerar_codigo_empresa(p_telefone text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_cod text; b bytea := extensions.gen_random_bytes(4);
begin
  if public._conta_protegida(p_telefone) then raise exception 'telefone_de_outra_conta'; end if;
  v_cod := lpad(((get_byte(b,0)::bigint * 16777216 + get_byte(b,1) * 65536 + get_byte(b,2) * 256 + get_byte(b,3)) % 1000000)::text, 6, '0');
  delete from codigos_empresa where expira_em < now();
  insert into codigos_empresa (telefone, codigo) values (p_telefone, v_cod)
  on conflict (telefone) do update set codigo = excluded.codigo, tentativas = 0, criado_em = now(), expira_em = excluded.expira_em;
  -- Pedidos anteriores saem da fila do admin: o código deles não vale mais
  update otp_pendentes set tipo = 'empresa_trocado' where telefone = p_telefone and tipo in ('empresa', 'empresa_negado');
  return json_build_object('ok', true, 'telefone', p_telefone, 'codigo', v_cod);
end $$;

-- O admin envia o código que está valendo; só gera outro se não houver ou se travou
create or replace function public._codigo_atual_empresa(p_telefone text)
returns json language plpgsql security definer set search_path = public as $$
declare v_cod text;
begin
  if public._conta_protegida(p_telefone) then raise exception 'telefone_de_outra_conta'; end if;
  select codigo into v_cod from codigos_empresa where telefone = p_telefone and tentativas < 5 and expira_em > now();
  if v_cod is null then return public._gerar_codigo_empresa(p_telefone); end if;
  return json_build_object('ok', true, 'telefone', p_telefone, 'codigo', v_cod);
end $$;

-- Código para um membro que já pode entrar; senão, diz o motivo
create or replace function public._codigo_do_membro(m public.revenda_membros)
returns json language plpgsql security definer set search_path = public as $$
begin
  if m.id is null then raise exception 'membro_inexistente'; end if;
  if not m.ativo then raise exception 'membro_desativado'; end if;
  if not exists (select 1 from revendas where id = m.revenda_id and ativa) then raise exception 'revenda_desativada'; end if;
  return public._codigo_atual_empresa(m.telefone);
end $$;

-- Empresa da prospecção (também vale como convite). Se ela já é revenda, o código é o do
-- membro com este telefone ou, se o telefone mudou, o do dono
create or replace function public.admin_codigo_prospect(p_prospect_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare v json; pr prospects; m revenda_membros; v_tel text;
begin
  perform public._exigir_admin();
  select * into pr from prospects where id = p_prospect_id;
  if pr.id is not null and pr.status_prospeccao <> 'descartado' then
    v_tel := coalesce(nullif(pr.telefone1, ''), pr.telefone2);
    select * into m from revenda_membros x
     where (pr.revenda_id is null or x.revenda_id = pr.revenda_id) and public._chave_tel(x.telefone) = public._chave_tel(v_tel)
     order by x.ativo desc, public._tel_curto(x.telefone) <> public._tel_curto(v_tel) limit 1;
    if pr.revenda_id is not null and (m.id is null or not m.ativo) then
      select * into m from revenda_membros x where x.revenda_id = pr.revenda_id and x.papel = 'dono'
       order by x.ativo desc, x.criado_em limit 1;
    end if;
    if m.id is not null or pr.revenda_id is not null then return public._codigo_do_membro(m); end if;
  end if;
  v := public.admin_convidar_prospect(p_prospect_id);
  return public._codigo_atual_empresa(v ->> 'telefone');
end $$;

-- Membro de revenda já cadastrada (entrou em outro aparelho, saiu da conta...)
create or replace function public.admin_codigo_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  perform public._exigir_admin();
  select * into m from revenda_membros where id = p_membro_id;
  return public._codigo_do_membro(m);
end $$;

-- Botão "Receber código" do login (sem login): gera um código novo, que substitui o anterior.
-- O pedido aparece em /admin/otp e no sininho, e o admin envia pelo WhatsApp. A resposta é
-- sempre igual, para não revelar quais números estão cadastrados; quando o número não pode
-- receber código, quem fica sabendo do motivo é o admin, na mesma lista e no sininho.
create or replace function public.pedir_codigo_empresa(p_telefone text)
returns json language plpgsql security definer set search_path = public as $$
declare v_tel text; v_motivo text; v_fone text; v_cod text; m revenda_membros; v_ativa boolean; v_status text;
begin
  v_tel := public._telefone_cadastrado(public._normalizar_telefone(p_telefone));
  select * into m from revenda_membros where telefone = v_tel;

  if public._conta_protegida(v_tel) then
    v_motivo := 'é o número de uma conta de administrador. Use outro número para a revenda.';
  elsif m.id is not null then
    select ativa into v_ativa from revendas where id = m.revenda_id;
    if not m.ativo then v_motivo := 'é de um membro desativado. Reative em Revendas para liberar o acesso.';
    elsif not v_ativa then v_motivo := 'é de uma revenda desativada. Reative em Revendas para liberar o acesso.'; end if;
  else
    select status_prospeccao into v_status from prospects p
     where p.revenda_id is null
       and public._tel_curto(coalesce(nullif(p.telefone1, ''), p.telefone2)) = public._tel_curto(v_tel)
     order by (p.status_prospeccao = 'descartado') limit 1;
    if v_status is null then v_motivo := 'não está cadastrado. Confira o número ou cadastre a empresa em Prospecção.';
    elsif v_status = 'descartado' then v_motivo := 'é de uma empresa descartada na Prospecção.';
    else
      -- A própria empresa pediu para entrar: vale como convite, mesmo que ele ainda não tenha sido enviado
      update prospects p set convidado_em = now()
       where p.convidado_em is null and p.revenda_id is null and p.status_prospeccao <> 'descartado'
         and public._tel_curto(coalesce(nullif(p.telefone1, ''), p.telefone2)) = public._tel_curto(v_tel);
    end if;
  end if;

  -- Todo pedido aparece em Códigos OTP: com o código ou com o motivo de não ter código
  if v_motivo is null then
    if (select count(*) from otp_pendentes where telefone = v_tel and criado_em > now() - interval '1 hour' and tipo <> 'empresa_negado')
       < cfg_num('max_otp_hora_telefone', 5) then
      update otp_pendentes set tipo = 'empresa_trocado' where telefone = v_tel and tipo = 'empresa_negado';
      perform public.registrar_otp(v_tel, public._gerar_codigo_empresa(v_tel) ->> 'codigo', 'empresa');
    else
      -- Passou do limite por hora: o último código continua valendo e volta para a lista
      select codigo into v_cod from codigos_empresa where telefone = v_tel and tentativas < 5 and expira_em > now();
      if v_cod is null then
        v_motivo := 'pediu código muitas vezes na última hora e o último está travado. Envie outro pelo ícone da chave em Prospecção ou por Revendas > lápis > Enviar código.';
      else
        update otp_pendentes set tipo = 'empresa', codigo = v_cod, motivo = null, enviado_em = null, enviado_por = null, criado_em = now()
         where id = (select id from otp_pendentes where telefone = v_tel order by (tipo = 'empresa') desc nulls last, criado_em desc limit 1);
      end if;
    end if;
  end if;

  if v_motivo is not null then
    v_fone := '(' || substr(v_tel, 3, 2) || ') ' || substr(v_tel, 5);
    update otp_pendentes set tipo = 'empresa_trocado' where telefone = v_tel and tipo = 'empresa';
    update otp_pendentes set motivo = v_motivo, enviado_em = null, enviado_por = null, criado_em = now()
     where id = (select id from otp_pendentes where telefone = v_tel and tipo = 'empresa_negado' order by criado_em desc limit 1);
    -- Número novo: no máximo 20 por hora, para ninguém encher a lista nem o sininho
    if not found and (select count(*) from otp_pendentes where tipo = 'empresa_negado' and criado_em > now() - interval '1 hour') < 20 then
      insert into otp_pendentes (telefone, codigo, tipo, motivo) values (v_tel, '', 'empresa_negado', v_motivo);
      perform public._notificar_admins('codigo_negado', 'Código pedido e não gerado', v_fone || ' ' || v_motivo, '/admin/otp');
    end if;
  end if;
  return json_build_object('ok', true);
end $$;

-- Chamada sem login. Retorna json (e não exception) para a tentativa errada ficar gravada.
create or replace function public.entrar_com_codigo(p_telefone text, p_codigo text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_tel text; c codigos_empresa; v_uid uuid; v_senha text; v_email text;
begin
  v_tel := public._normalizar_telefone(p_telefone);
  if not exists (select 1 from codigos_empresa where telefone = v_tel) then v_tel := public._telefone_cadastrado(v_tel); end if;
  select * into c from codigos_empresa where telefone = v_tel for update;
  -- Número sem código responde igual a código errado, para não revelar quem está cadastrado
  if not found then return json_build_object('ok', false, 'erro', 'codigo_incorreto'); end if;
  if c.tentativas >= 5 or c.expira_em < now() then
    return json_build_object('ok', false, 'erro', 'codigo_vencido');
  end if;
  if regexp_replace(coalesce(p_codigo, ''), '[^0-9]', '', 'g') <> c.codigo then
    update codigos_empresa set tentativas = tentativas + 1 where telefone = v_tel;
    return json_build_object('ok', false, 'erro', case when c.tentativas + 1 >= 5 then 'codigo_vencido' else 'codigo_incorreto' end);
  end if;

  -- O código continua valendo até pedirem outro
  update codigos_empresa set tentativas = 0 where telefone = v_tel;
  if public._conta_protegida(v_tel) then raise exception 'telefone_de_outra_conta'; end if;
  v_uid := public._garantir_usuario_telefone(v_tel);
  v_email := public._email_interno(v_tel);
  v_senha := encode(extensions.gen_random_bytes(24), 'hex');
  update auth.users
     set email = v_email, email_confirmed_at = coalesce(email_confirmed_at, now()),
         encrypted_password = extensions.crypt(v_senha, extensions.gen_salt('bf', 10)), updated_at = now()
   where id = v_uid;
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_uid::text, v_uid, jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true), 'email', null, now(), now())
  on conflict (provider_id, provider) do nothing;
  return json_build_object('ok', true, 'email', v_email, 'senha', v_senha);
end $$;

revoke execute on function
  public._chave_tel(text), public._telefone_cadastrado(text), public._codigo_do_membro(public.revenda_membros),
  public._email_interno(text), public._conta_protegida(text), public._gerar_codigo_empresa(text), public._codigo_atual_empresa(text),
  public.admin_codigo_prospect(uuid), public.admin_codigo_membro(uuid), public.entrar_com_codigo(text, text),
  public.pedir_codigo_empresa(text)
  from public, anon, authenticated;
grant execute on function public.admin_codigo_prospect(uuid), public.admin_codigo_membro(uuid) to authenticated;
grant execute on function public.entrar_com_codigo(text, text), public.pedir_codigo_empresa(text) to anon, authenticated;
