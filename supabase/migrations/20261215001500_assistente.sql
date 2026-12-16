-- =====================================================================
-- Butigás · 15 · Assistente da apresentação (Buti)
-- Qualquer visitante pode: ver se uma revenda já está no Butigás pelo
-- WhatsApp dela e pedir o cadastro, que chega ao admin no sininho.
-- Só devolve o nome e a cidade da revenda (dados que o cliente já vê nas ofertas).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public.verificar_revenda(p_telefone text)
returns json language plpgsql stable security definer set search_path = public as $$
declare v_tel text := public._normalizar_telefone(p_telefone); r record;
begin
  select rv.nome, rv.municipio, (rv.ativa and m.ativo) as ativa into r
    from revenda_membros m join revendas rv on rv.id = m.revenda_id
   where public._chave_tel(m.telefone) = public._chave_tel(v_tel)
   limit 1;
  if not found then return json_build_object('encontrada', false); end if;
  return json_build_object('encontrada', true, 'nome', r.nome, 'municipio', r.municipio, 'ativa', r.ativa);
end $$;

create or replace function public.solicitar_cadastro_revenda(p_nome text, p_telefone text, p_cidade text)
returns json language plpgsql security definer set search_path = public as $$
declare v_tel text := public._normalizar_telefone(p_telefone); v_fone text;
begin
  if coalesce(trim(p_nome), '') = '' or length(trim(p_nome)) > 120
     or coalesce(trim(p_cidade), '') = '' or length(trim(p_cidade)) > 80 then
    raise exception 'dados_invalidos';
  end if;
  if exists (select 1 from revenda_membros m where public._chave_tel(m.telefone) = public._chave_tel(v_tel)) then
    return json_build_object('ok', true, 'ja_cadastrada', true);
  end if;
  v_fone := '(' || substr(v_tel, 3, 2) || ') ' || substr(v_tel, 5);
  -- O mesmo número no mesmo dia vale uma vez; no total, até 20 pedidos por hora
  if exists (select 1 from notificacoes where tipo = 'cadastro_revenda' and corpo like '%' || v_fone || '%'
              and criado_em > now() - interval '1 day') then
    return json_build_object('ok', true);
  end if;
  if (select count(distinct corpo) from notificacoes where tipo = 'cadastro_revenda' and criado_em > now() - interval '1 hour') >= 20 then
    raise exception 'muitas_tentativas';
  end if;
  perform public._notificar_admins('cadastro_revenda', 'Depósito quer se cadastrar',
    trim(p_nome) || ' · ' || trim(p_cidade) || ' · WhatsApp ' || v_fone || '. Cadastre em Depósitos > Novo depósito.', '/admin/revendas');
  return json_build_object('ok', true);
end $$;

revoke execute on function public.verificar_revenda(text), public.solicitar_cadastro_revenda(text, text, text) from public;
grant execute on function public.verificar_revenda(text), public.solicitar_cadastro_revenda(text, text, text) to anon, authenticated;
