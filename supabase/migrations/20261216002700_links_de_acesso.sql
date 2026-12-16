-- =====================================================================
-- Butigás · 27 · Membros por link de acesso direto
-- O dono cria um link com nome ("Moto do João", "Balcão") para Atendente ou
-- Entregador. Quem abre o link entra direto no painel do depósito, sem número
-- nem código. O link pode ser trocado (o antigo para de funcionar) e o membro
-- desativado, como os de número.
-- Entregas: o entregador aceita a que recebeu ou pega uma sem entregador; o atendente
-- pode trocar o entregador (o anterior perde a entrega na hora).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.revenda_membros alter column telefone drop not null;
alter table public.revenda_membros add column if not exists link_token text;
alter table public.pedidos add column if not exists entregador_aceitou_em timestamptz;
create unique index if not exists revenda_membros_link_idx on public.revenda_membros (link_token) where link_token is not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'revenda_membros_acesso_check') then
    alter table public.revenda_membros add constraint revenda_membros_acesso_check
      check (telefone is not null or link_token is not null);
  end if;
end $$;

-- Conta de login de um link (e-mail interno, nunca usado para enviar nada)
create or replace function public._criar_usuario_link()
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := gen_random_uuid(); v_email text;
begin
  v_email := 'link-' || v_id || '@empresa.butigas.invalid';
  insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change,
                          phone_change, phone_change_token, email_change_token_current, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email, now(),
          '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
          '', '', '', '', '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), 'email', null, now(), now());
  return v_id;
end $$;

-- O dono cria o link com nome e perfil
create or replace function public.criar_link_membro(p_nome text, p_papel text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_id uuid; v_tok text := public._token_hex();
begin
  m := public._exigir_membro(array['dono']);
  if p_papel not in ('atendente','entregador') then raise exception 'papel_invalido'; end if;
  if coalesce(length(trim(p_nome)), 0) not between 2 and 60 then raise exception 'dados_invalidos'; end if;
  if (select count(*) from revenda_membros where revenda_id = m.revenda_id and ativo) >= 50 then
    raise exception 'muitos_membros';
  end if;
  insert into revenda_membros (revenda_id, user_id, telefone, papel, nome, link_token)
  values (m.revenda_id, public._criar_usuario_link(), null, p_papel, trim(p_nome), v_tok)
  returning id into v_id;
  return json_build_object('ok', true, 'membro_id', v_id, 'token', v_tok);
end $$;

-- Troca o link (o anterior para de funcionar para novas entradas)
create or replace function public.novo_link_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_tok text := public._token_hex();
begin
  m := public._exigir_membro(array['dono']);
  update revenda_membros set link_token = v_tok
   where id = p_membro_id and revenda_id = m.revenda_id and link_token is not null;
  if not found then raise exception 'membro_inexistente'; end if;
  return json_build_object('ok', true, 'token', v_tok);
end $$;

create or replace function public.renomear_membro(p_membro_id uuid, p_nome text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if coalesce(length(trim(p_nome)), 0) not between 2 and 60 then raise exception 'dados_invalidos'; end if;
  update revenda_membros set nome = trim(p_nome) where id = p_membro_id and revenda_id = m.revenda_id;
  if not found then raise exception 'membro_inexistente'; end if;
  return json_build_object('ok', true);
end $$;

-- Quem abre o link (sem login): devolve uma senha de uso único para entrar.
-- Link desconhecido, membro desativado ou depósito inativo respondem igual.
create or replace function public.entrar_com_link(p_token text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare mb revenda_membros; v_email text; v_senha text;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{32}$' then return json_build_object('ok', false, 'erro', 'link_invalido'); end if;
  select x.* into mb from revenda_membros x join revendas r on r.id = x.revenda_id
   where x.link_token = p_token and x.ativo and r.ativa;
  if mb.id is null then return json_build_object('ok', false, 'erro', 'link_invalido'); end if;
  select email into v_email from auth.users where id = mb.user_id;
  v_senha := encode(extensions.gen_random_bytes(24), 'hex');
  update auth.users set encrypted_password = extensions.crypt(v_senha, extensions.gen_salt('bf', 10)), updated_at = now()
   where id = mb.user_id;
  return json_build_object('ok', true, 'email', v_email, 'senha', v_senha, 'papel', mb.papel);
end $$;

-- Lista de membros: o dono também recebe o link de cada um
drop function if exists public.membros_da_revenda();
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
     where mb.revenda_id = m.revenda_id
       and (m.papel = 'dono' or mb.ativo)
     order by mb.ativo desc, mb.papel, mb.criado_em;
end $$;

-- Membro de link não vira dono (o dono entra sempre com o próprio WhatsApp)
create or replace function public.alterar_papel_membro(p_membro_id uuid, p_papel text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if p_papel not in ('dono','atendente','entregador') then raise exception 'papel_invalido'; end if;
  select * into alvo from revenda_membros where id = p_membro_id and revenda_id = m.revenda_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;
  if p_papel = 'dono' and alvo.telefone is null then raise exception 'papel_invalido'; end if;
  if alvo.papel = 'dono' and p_papel <> 'dono'
     and (select count(*) from revenda_membros where revenda_id = m.revenda_id and papel = 'dono' and ativo) <= 1 then
    raise exception 'ultimo_dono';
  end if;
  update revenda_membros set papel = p_papel where id = alvo.id;
  return json_build_object('ok', true);
end $$;

-- A entrega só vai para quem é entregador. Trocar o entregador (ex.: o anterior demorou para
-- aceitar) tira a entrega da tela dele na hora, zera o aceite e avisa os dois.
create or replace function public.atribuir_entregador(p_pedido_id uuid, p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos; v_ant uuid;
begin
  m := public._exigir_membro(array['dono','atendente']);
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.revenda_id is distinct from m.revenda_id then raise exception 'pedido_inexistente'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
  if p_membro_id is not null and not exists (
       select 1 from revenda_membros where id = p_membro_id and revenda_id = m.revenda_id and ativo and papel = 'entregador') then
    raise exception 'membro_inexistente';
  end if;
  if p_membro_id is not distinct from p.entregador_membro_id then return json_build_object('ok', true); end if;
  -- O link de entrega que o anterior recebeu deixa de valer
  update pedidos set entregador_membro_id = p_membro_id, entregador_aceitou_em = null,
                     token_entregador = case when p.entregador_membro_id is not null then public._token_hex() else token_entregador end
   where id = p.id;
  if p.entregador_membro_id is not null then
    select user_id into v_ant from revenda_membros where id = p.entregador_membro_id;
    perform public._notificar(v_ant, 'entregador', 'Entrega passada para outro entregador',
      'A entrega em ' || coalesce(p.bairro, 'bairro não informado') || ' não está mais com você.', '/empresa/entregas');
  end if;
  return json_build_object('ok', true);
end $$;

-- O entregador aceita a entrega que recebeu, ou pega uma que ainda não tem entregador
create or replace function public.aceitar_entrega(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro(array['entregador']);
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.revenda_id is distinct from m.revenda_id then raise exception 'pedido_inexistente'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
  if p.entregador_membro_id is not null and p.entregador_membro_id <> m.id then raise exception 'entrega_de_outro'; end if;
  update pedidos set entregador_membro_id = m.id, entregador_aceitou_em = coalesce(entregador_aceitou_em, now())
   where id = p.id;
  return json_build_object('ok', true);
end $$;

-- Entrega aceita pelo cliente e ainda sem entregador: os entregadores são avisados para pegar
create or replace function public._notif_entrega_livre() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'oferta_escolhida' and old.status is distinct from 'oferta_escolhida' and new.entregador_membro_id is null then
    perform public._notificar_revenda(new.revenda_id, array['entregador'], 'entregador', 'Entrega disponível',
      public._botijoes(new.itens, new.quantidade) || ' em ' || coalesce(new.bairro, 'bairro não informado') || '. Toque para pegar.',
      '/empresa/entregas');
  end if;
  return null;
exception when others then
  raise warning 'aviso de entrega livre falhou: %', sqlerrm;
  return null;
end $$;
drop trigger if exists notif_entrega_livre on public.pedidos;
create trigger notif_entrega_livre after update of status on public.pedidos
  for each row execute function public._notif_entrega_livre();

drop function if exists public.minhas_entregas();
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
         case when a.aberto then t.nome_cliente end, case when a.aberto then t.telefone_cliente end, p.entregador_membro_id, e.telefone, e.nome,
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

create or replace function public._avancar_entrega(p_pedido_id uuid, p_etapa text, p_membro_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p pedidos;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
  if p_etapa = 'saiu' then
    update pedidos set status = 'em_rota', saiu_em = now(),
                       entregador_membro_id = coalesce(entregador_membro_id, p_membro_id),
                       entregador_aceitou_em = coalesce(entregador_aceitou_em, case when p_membro_id is not null then now() end)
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
  -- Entregador: só a dele, ou a que ainda não tem entregador (sair para entregar já é pegar)
  if m.papel = 'entregador' and p.entregador_membro_id is not null and p.entregador_membro_id <> m.id then raise exception 'sem_permissao'; end if;
  perform public._avancar_entrega(p.id, p_etapa, case when m.papel = 'entregador' then m.id end);
  return json_build_object('ok', true);
end $$;

revoke execute on function public._criar_usuario_link(), public.criar_link_membro(text, text), public.novo_link_membro(uuid),
  public.renomear_membro(uuid, text), public.entrar_com_link(text), public.membros_da_revenda(),
  public.alterar_papel_membro(uuid, text), public.atribuir_entregador(uuid, uuid), public.aceitar_entrega(uuid),
  public.minhas_entregas(), public._avancar_entrega(uuid, text, uuid), public._avancar_como_membro(uuid, text), public._notif_entrega_livre()
  from public, anon, authenticated;
grant execute on function public.criar_link_membro(text, text), public.novo_link_membro(uuid), public.renomear_membro(uuid, text),
  public.membros_da_revenda(), public.alterar_papel_membro(uuid, text), public.atribuir_entregador(uuid, uuid),
  public.aceitar_entrega(uuid), public.minhas_entregas() to authenticated;
grant execute on function public.entrar_com_link(text) to anon, authenticated;
