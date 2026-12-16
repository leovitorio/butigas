-- =====================================================================
-- Butigás · 26 · O dono cadastra o próprio depósito e cuida dos dados dele
-- 1) "Cadastrar meu depósito" (sem login): nome, WhatsApp e endereço. O depósito
--    nasce aguardando validação, sem receber pedidos, e recebe um código de acesso.
-- 2) O primeiro acesso do dono com esse código valida o WhatsApp e ativa o depósito.
-- 3) Tela "Dados do depósito": o dono muda nome e WhatsApp do depósito.
-- 4) O dono exclui o cadastro (só sem valor a pagar). Sem histórico, tudo sai; com pedidos ou faturas,
--    o depósito é desativado e as pessoas perdem o acesso (o histórico fiscal fica).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.revendas add column if not exists aguardando_validacao boolean not null default false;
alter table public.revendas add column if not exists excluida_em timestamptz;

-- 1) Cadastro pelo próprio dono ----------------------------------------
create or replace function public.cadastrar_deposito(
  p_nome text, p_telefone text, p_endereco text, p_municipio text, p_regiao text,
  p_lat double precision, p_lng double precision)
returns json language plpgsql security definer set search_path = public as $$
declare v_tel text; v_rev uuid; m revenda_membros; v_fone text; v_pendente boolean;
begin
  if coalesce(trim(p_nome), '') = '' or length(trim(p_nome)) > 120
     or coalesce(trim(p_endereco), '') = '' or length(trim(p_endereco)) > 200
     or coalesce(trim(p_municipio), '') = '' or length(trim(p_municipio)) > 80
     or coalesce(p_regiao, '') not in ('BH','Itabira') then
    raise exception 'dados_invalidos';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -34 and 6 or p_lng not between -74 and -34 then
    raise exception 'localizacao_obrigatoria';
  end if;
  v_tel := public._normalizar_telefone(p_telefone);
  if public._conta_protegida(v_tel) then raise exception 'telefone_de_outra_conta'; end if;
  if exists (select 1 from prospects p where p.status_prospeccao = 'descartado'
              and public._chave_tel(v_tel) in (public._chave_tel(p.telefone1), public._chave_tel(p.telefone2))) then
    raise exception 'prospect_descartado';
  end if;

  -- Cadastros nunca validados somem depois de 7 dias
  delete from revendas r where r.aguardando_validacao and r.criado_em < now() - interval '7 days'
     and not exists (select 1 from pedidos p where p.revenda_id = r.id)
     and not exists (select 1 from ofertas o where o.revenda_id = r.id);

  select x.* into m from revenda_membros x where public._chave_tel(x.telefone) = public._chave_tel(v_tel) limit 1;
  if m.id is not null then
    select aguardando_validacao into v_pendente from revendas where id = m.revenda_id;
    -- Já é de um depósito ativo: é só entrar
    if not coalesce(v_pendente, false) or m.papel <> 'dono' then
      return json_build_object('ok', true, 'ja_cadastrada', true);
    end if;
    -- Cadastrou de novo antes de validar: vale o que mandou agora
    update revendas set nome = trim(p_nome), telefone_principal = v_tel, endereco = trim(p_endereco),
                        municipio = trim(p_municipio), regiao = p_regiao, lat = p_lat, lng = p_lng
     where id = m.revenda_id;
    v_rev := m.revenda_id;
  else
    -- Para ninguém encher a lista: no máximo 20 cadastros novos por hora
    if (select count(*) from revendas where aguardando_validacao and criado_em > now() - interval '1 hour') >= 20 then
      raise exception 'muitas_tentativas';
    end if;
    insert into revendas (nome, telefone_principal, endereco, municipio, regiao, lat, lng, raio_km, limite_credito, ativa, aguardando_validacao)
    values (trim(p_nome), v_tel, trim(p_endereco), trim(p_municipio), p_regiao, p_lat, p_lng, 20,
            cfg_num('limite_credito_padrao', 300), false, true)
    returning id into v_rev;
    perform public._adicionar_membro(v_rev, v_tel, 'dono', null);
    update prospects p set status_prospeccao = 'cadastrado', revenda_id = v_rev
     where p.revenda_id is null and p.status_prospeccao <> 'descartado'
       and public._chave_tel(v_tel) in (public._chave_tel(p.telefone1), public._chave_tel(p.telefone2));
    v_fone := '(' || substr(v_tel, 3, 2) || ') ' || substr(v_tel, 5);
    perform public._notificar_admins('cadastro_revenda', 'Depósito novo aguardando o código',
      trim(p_nome) || ' · ' || trim(p_municipio) || ' · ' || v_fone || '. Envie o código de acesso no WhatsApp.', '/admin/otp');
  end if;

  -- Código de acesso: entra na lista de códigos a enviar pelo WhatsApp
  if (select count(*) from otp_pendentes where telefone = v_tel and criado_em > now() - interval '1 hour')
     < cfg_num('max_otp_hora_telefone', 5) then
    update otp_pendentes set tipo = 'empresa_trocado' where telefone = v_tel and tipo in ('empresa', 'empresa_negado');
    perform public.registrar_otp(v_tel, public._gerar_codigo_empresa(v_tel) ->> 'codigo', 'empresa');
  end if;
  return json_build_object('ok', true, 'ja_cadastrada', false);
end $$;

-- 2) Pedir código e entrar: o depósito aguardando validação também recebe código,
--    e o primeiro acesso do dono ativa o depósito
create or replace function public.pedir_codigo_empresa(p_telefone text)
returns json language plpgsql security definer set search_path = public as $$
declare v_tel text; v_motivo text; v_fone text; v_cod text; m revenda_membros; v_ativa boolean; v_status text;
begin
  v_tel := public._telefone_cadastrado(public._normalizar_telefone(p_telefone));
  select * into m from revenda_membros where telefone = v_tel;

  if public._conta_protegida(v_tel) then
    v_motivo := 'é o número de uma conta de administrador. Use outro número para o depósito.';
  elsif m.id is not null then
    select ativa into v_ativa from revendas where id = m.revenda_id;
    if not m.ativo then v_motivo := 'é de um membro desativado. Reative em Depósitos para liberar o acesso.';
    elsif not v_ativa and not coalesce((select aguardando_validacao from revendas where id = m.revenda_id), false) then v_motivo := 'é de um depósito desativado. Reative em Depósitos para liberar o acesso.'; end if;
  else
    select status_prospeccao into v_status from prospects p
     where p.revenda_id is null
       and public._tel_curto(coalesce(nullif(p.telefone1, ''), p.telefone2)) = public._tel_curto(v_tel)
     order by (p.status_prospeccao = 'descartado') limit 1;
    if v_status is null then v_motivo := 'não está cadastrado. Confira o número ou cadastre o depósito em Depósitos > Novo depósito.';
    elsif v_status = 'descartado' then v_motivo := 'é de uma empresa descartada: pediu para não ser contatada.';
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
        v_motivo := 'pediu código muitas vezes na última hora e o último está travado. Envie outro pelo ícone da chave em Depósitos.';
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

create or replace function public.entrar_com_codigo(p_telefone text, p_codigo text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_nome text; v_tel text; c codigos_empresa; v_uid uuid; v_senha text; v_email text;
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
  -- Depósito que se cadastrou sozinho: o primeiro acesso do dono com o código valida o WhatsApp e ativa
  update revendas r set ativa = true, aguardando_validacao = false
   where r.aguardando_validacao
     and r.id in (select x.revenda_id from revenda_membros x where x.telefone = v_tel and x.papel = 'dono' and x.ativo)
  returning r.nome into v_nome;
  if v_nome is not null then
    perform public._notificar_admins('cadastro_revenda', 'Depósito validado', v_nome || ' entrou com o código e já está ativo.', '/admin/revendas');
  end if;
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

-- 3) Dados do depósito --------------------------------------------------
create or replace function public.meu_perfil_empresa()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas;
begin
  select * into m from public._membro_atual();
  if m.id is null then return null; end if;
  select * into r from revendas where id = m.revenda_id;
  return json_build_object(
    'membro_id', m.id, 'papel', m.papel, 'telefone', m.telefone, 'nome', m.nome,
    'revenda', json_build_object('id', r.id, 'nome', r.nome, 'telefone_principal', r.telefone_principal, 'regiao', r.regiao, 'endereco', r.endereco, 'municipio', r.municipio, 'raio_km', r.raio_km, 'lat', r.lat, 'lng', r.lng,
                                 'bloqueada_financeiro', r.bloqueada_financeiro,
                                 'tipos_botijao', r.tipos_botijao,
                                 'atendendo', r.atendendo, 'horarios', r.horarios,
                                 'no_horario', public._no_horario(r.horarios),
                                 'aberta_agora', (r.atendendo and public._no_horario(r.horarios))),
    'pendentes', public._pendentes_revenda(r.id),
    'max_pendentes', cfg_num('max_pendentes_revenda', 5));
end $$;

create or replace function public.definir_dados_revenda(p_nome text, p_telefone text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_tel text;
begin
  m := public._exigir_membro(array['dono']);
  if coalesce(length(trim(p_nome)), 0) not between 2 and 120 then raise exception 'dados_invalidos'; end if;
  v_tel := case when coalesce(trim(p_telefone), '') = '' then null else public._normalizar_telefone(p_telefone) end;
  update revendas set nome = trim(p_nome), telefone_principal = v_tel where id = m.revenda_id;
  return json_build_object('ok', true);
end $$;

-- 4) Excluir o cadastro ---------------------------------------------------
create or replace function public.excluir_meu_deposito()
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; r revendas; v_hist boolean;
begin
  m := public._exigir_membro(array['dono']);
  select * into r from revendas where id = m.revenda_id for update;
  if exists (select 1 from pedidos where revenda_id = r.id and status in ('oferta_escolhida','em_rota')) then
    raise exception 'deposito_com_entregas';
  end if;
  -- Só bloqueia o que tem valor a pagar: fatura em aberto zerada não impede
  if coalesce((select sum(valor) from lancamentos where revenda_id = r.id and fatura_id is null), 0) > 0
     or coalesce((select sum(valor_total) from faturas where revenda_id = r.id and status in ('aberta','vencida')), 0) > 0 then
    raise exception 'deposito_com_pendencia';
  end if;
  -- Fatura em aberto sem valor: nada a pagar, fica como quitada
  update faturas set status = 'paga', paga_em = now()
   where revenda_id = r.id and status in ('aberta','vencida') and valor_total <= 0;

  update ofertas set status = 'expirada' where revenda_id = r.id and status = 'pendente';
  v_hist := exists (select 1 from pedidos where revenda_id = r.id)
         or exists (select 1 from lancamentos where revenda_id = r.id)
         or exists (select 1 from faturas where revenda_id = r.id);
  if v_hist then
    -- Pedidos e faturas ficam guardados (obrigação fiscal); ninguém entra mais
    update revendas set ativa = false, atendendo = false, excluida_em = now() where id = r.id;
    delete from revenda_membros where revenda_id = r.id;
  else
    delete from ofertas where revenda_id = r.id;
    update prospects set revenda_id = null where revenda_id = r.id;
    delete from revendas where id = r.id;  -- membros e acessos saem junto
  end if;
  perform public._notificar_admins('cadastro_revenda', 'Depósito excluiu o cadastro',
    r.nome || coalesce(' · ' || r.municipio, '') || case when v_hist then '. O histórico de pedidos e faturas ficou guardado.' else '.' end,
    '/admin/revendas');
  return json_build_object('ok', true, 'historico', v_hist);
end $$;

revoke execute on function
  public.cadastrar_deposito(text, text, text, text, text, double precision, double precision),
  public.definir_dados_revenda(text, text), public.excluir_meu_deposito(),
  public.pedir_codigo_empresa(text), public.entrar_com_codigo(text, text)
  from public, anon, authenticated;
grant execute on function public.cadastrar_deposito(text, text, text, text, text, double precision, double precision),
  public.pedir_codigo_empresa(text), public.entrar_com_codigo(text, text) to anon, authenticated;
grant execute on function public.definir_dados_revenda(text, text), public.excluir_meu_deposito() to authenticated;
