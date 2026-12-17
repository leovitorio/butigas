-- =====================================================================
-- Butigás · 34 · Pré-cadastro dos depósitos da prospecção
-- Os depósitos importados da lista entram "aguardando 1º acesso": aparecem para o
-- admin (com o convite pelo WhatsApp), mas não recebem pedidos. O dono ativa ao entrar
-- com o código. Não somem na limpeza de 7 dias dos cadastros não validados.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.revendas add column if not exists origem text;

-- Um depósito da lista (só pelo banco, no script de importação). Devolve o motivo quando não cadastra.
create or replace function public._importar_deposito(
  p_nome text, p_telefone text, p_endereco text, p_municipio text, p_regiao text,
  p_lat double precision, p_lng double precision)
returns text language plpgsql security definer set search_path = public as $$
declare v_tel text; v_rev uuid;
begin
  if coalesce(trim(p_nome), '') = '' or coalesce(p_regiao, '') not in ('BH','Itabira') then return 'dados_invalidos'; end if;
  if p_lat is null or p_lng is null or p_lat not between -34 and 6 or p_lng not between -74 and -34 then return 'sem_localizacao'; end if;
  begin v_tel := public._normalizar_telefone(p_telefone); exception when others then return 'telefone_invalido'; end;
  if exists (select 1 from prospects p where p.status_prospeccao = 'descartado'
              and public._chave_tel(v_tel) in (public._chave_tel(p.telefone1), public._chave_tel(p.telefone2))) then
    return 'pediu_para_nao_ser_contatado';
  end if;
  if exists (select 1 from revenda_membros m where public._chave_tel(m.telefone) = public._chave_tel(v_tel)) then
    return 'ja_cadastrado';
  end if;
  insert into revendas (nome, telefone_principal, endereco, municipio, regiao, lat, lng, raio_km, limite_credito,
                        ativa, aguardando_validacao, origem)
  values (left(trim(p_nome), 120), v_tel, nullif(left(trim(coalesce(p_endereco, '')), 200), ''), trim(p_municipio), p_regiao,
          p_lat, p_lng, 20, cfg_num('limite_credito_padrao', 300), false, true, 'importado')
  returning id into v_rev;
  perform public._adicionar_membro(v_rev, v_tel, 'dono', null);
  return 'ok';
end $$;
revoke execute on function public._importar_deposito(text, text, text, text, text, double precision, double precision) from public, anon, authenticated;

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
     and r.origem is distinct from 'importado'  -- pré-cadastro da prospecção espera o convite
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

-- Jãozin: o depósito pré-cadastrado aparece como "aguardando ativação"
create or replace function public.verificar_revenda(p_telefone text)
returns json language plpgsql stable security definer set search_path = public as $$
declare v_tel text := public._normalizar_telefone(p_telefone); r record;
begin
  select rv.nome, rv.municipio, (rv.ativa and m.ativo) as ativa, rv.aguardando_validacao as aguardando into r
    from revenda_membros m join revendas rv on rv.id = m.revenda_id
   where public._chave_tel(m.telefone) = public._chave_tel(v_tel)
   limit 1;
  if not found then return json_build_object('encontrada', false); end if;
  return json_build_object('encontrada', true, 'nome', r.nome, 'municipio', r.municipio, 'ativa', r.ativa, 'aguardando', r.aguardando);
end $$;
