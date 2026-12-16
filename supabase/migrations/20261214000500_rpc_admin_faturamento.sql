-- =====================================================================
-- Butigás · 05 · Admin, faturamento, pg_cron, Realtime e grants
-- =====================================================================

create or replace function public._exigir_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'sem_permissao'; end if;
end $$;

create or replace function public.sou_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin()
$$;

-- ---------------------------------------------------------------------
-- Faturamento
-- ---------------------------------------------------------------------
-- Fecha a semana anterior (segunda a domingo, horário de Brasília)
create or replace function public._fechar_semana()
returns int language plpgsql security definer set search_path = public as $$
declare
  v_fim date := date_trunc('week', now() at time zone 'America/Sao_Paulo')::date;  -- segunda atual
  v_ini date := v_fim - 7;
  v_venc date := public._hoje_brt() + cfg_num('vencimento_dias', 3)::int;
  r record;
  v_fat uuid;
  n int := 0;
begin
  for r in
    select revenda_id, sum(valor) as total
      from lancamentos
     where fatura_id is null and (criado_em at time zone 'America/Sao_Paulo')::date < v_fim
     group by revenda_id
  loop
    insert into faturas (revenda_id, periodo_inicio, periodo_fim, valor_total, vencimento)
    values (r.revenda_id, v_ini, v_fim - 1, r.total, v_venc)
    on conflict (revenda_id, periodo_inicio)
      do update set valor_total = faturas.valor_total + excluded.valor_total
    returning id into v_fat;

    update lancamentos set fatura_id = v_fat
     where revenda_id = r.revenda_id and fatura_id is null
       and (criado_em at time zone 'America/Sao_Paulo')::date < v_fim;

    perform public._recalcular_bloqueio(r.revenda_id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Marca vencidas e recalcula bloqueios (diário)
create or replace function public._atualizar_vencimentos()
returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  update faturas set status = 'vencida' where status = 'aberta' and vencimento < public._hoje_brt();
  for r in select id from revendas loop
    if public._recalcular_bloqueio(r.id) then n := n + 1; end if;
  end loop;
  return n;  -- revendas bloqueadas
end $$;

create or replace function public.financeiro_revenda()
returns json language plpgsql stable security definer set search_path = public as $$
declare
  m revenda_membros;
  r revendas;
  v_ini date := date_trunc('week', now() at time zone 'America/Sao_Paulo')::date;
  v json;
begin
  m := public._exigir_membro(array['dono']);
  select * into r from revendas where id = m.revenda_id;

  select json_build_object(
    'semana_inicio', v_ini,
    'semana_botijoes', coalesce((select sum(quantidade) from lancamentos
                                  where revenda_id = r.id and fatura_id is null
                                    and (criado_em at time zone 'America/Sao_Paulo')::date >= v_ini), 0),
    'semana_valor', coalesce((select sum(valor) from lancamentos
                               where revenda_id = r.id and fatura_id is null
                                 and (criado_em at time zone 'America/Sao_Paulo')::date >= v_ini), 0),
    'nao_faturado', coalesce((select sum(valor) from lancamentos where revenda_id = r.id and fatura_id is null), 0),
    'em_aberto', coalesce((select sum(valor_total) from faturas
                            where revenda_id = r.id and status in ('aberta','vencida')), 0),
    'limite_credito', r.limite_credito,
    'bloqueada_financeiro', r.bloqueada_financeiro,
    'comissao_percentual', cfg_num('comissao_percentual', 1),
    'carencia_dias', cfg_num('carencia_dias', 2),
    'chave_pix', cfg_txt('chave_pix'),
    'nome_recebedor_pix', cfg_txt('nome_recebedor_pix', 'Butigás'),
    'faturas', coalesce((select json_agg(f order by f.periodo_inicio desc) from (
                  select id, periodo_inicio, periodo_fim, valor_total, vencimento, status, paga_em,
                         pix_id is not null and pix_expira_em > now() as pix_ativo
                    from faturas where revenda_id = r.id order by periodo_inicio desc limit 26) f), '[]'::json)
  ) into v;
  return v;
end $$;

create or replace function public.admin_marcar_fatura_paga(p_fatura_id uuid, p_gateway_id text default null)
returns json language plpgsql security definer set search_path = public as $$
declare f faturas; v_bloq boolean;
begin
  perform public._exigir_admin();
  update faturas set status = 'paga', paga_em = now(),
                     cobranca_gateway_id = coalesce(p_gateway_id, cobranca_gateway_id)
   where id = p_fatura_id and status <> 'paga'
  returning * into f;
  if f.id is null then raise exception 'fatura_inexistente'; end if;
  v_bloq := public._recalcular_bloqueio(f.revenda_id);
  return json_build_object('ok', true, 'bloqueada_financeiro', v_bloq);
end $$;

create or replace function public.admin_fechar_semana()
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return json_build_object('faturas', public._fechar_semana(), 'bloqueadas', public._atualizar_vencimentos());
end $$;

create or replace function public.admin_recalcular_bloqueio(p_revenda_id uuid)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return json_build_object('bloqueada_financeiro', public._recalcular_bloqueio(p_revenda_id));
end $$;

create or replace function public.admin_faturas()
returns table (id uuid, revenda_id uuid, revenda_nome text, periodo_inicio date, periodo_fim date,
               valor_total numeric, vencimento date, status text, paga_em timestamptz,
               cobranca_gateway_id text, bloqueada_financeiro boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public._exigir_admin();
  return query
    select f.id, f.revenda_id, r.nome, f.periodo_inicio, f.periodo_fim, f.valor_total, f.vencimento,
           f.status, f.paga_em, f.cobranca_gateway_id, r.bloqueada_financeiro
      from faturas f join revendas r on r.id = f.revenda_id
     order by case f.status when 'vencida' then 0 when 'aberta' then 1 else 2 end, f.vencimento desc
     limit 500;
end $$;

-- ---------------------------------------------------------------------
-- Visão geral, revendas, pedidos travados
-- ---------------------------------------------------------------------
create or replace function public.admin_visao_geral()
returns json language plpgsql stable security definer set search_path = public as $$
declare v json;
begin
  perform public._exigir_admin();
  select json_build_object(
    'hoje', (select json_build_object(
               'pedidos', count(*),
               'entregues', count(*) filter (where status = 'entregue'),
               'cancelados', count(*) filter (where status = 'cancelado'),
               'expirados', count(*) filter (where status = 'expirado'))
             from pedidos where (criado_em at time zone 'America/Sao_Paulo')::date = public._hoje_brt()),
    'revendas_ativas', (select count(*) from revendas where ativa),
    'revendas_bloqueadas', (select count(*) from revendas where bloqueada_financeiro),
    'tags_ativas', (select count(*) from tags where status = 'ativa'),
    'tags_livres', (select count(*) from tags where status = 'livre'),
    'otp_pendentes', (select count(*) from otp_pendentes where enviado_em is null and tipo is distinct from 'empresa_trocado'
                        and criado_em > now() - case when tipo in ('empresa', 'empresa_negado') then interval '2 days' else interval '10 minutes' end),
    'em_andamento', coalesce((select json_agg(x order by x.criado_em) from (
        select p.id, p.status, p.quantidade, p.itens, p.valor, p.criado_em, p.ofertas_ate, p.aceito_em, p.saiu_em,
               p.tempo_prometido_min, p.tentativas_codigo, p.travado_em is not null as travado, p.raio_km,
               t.bairro, t.municipio, r.nome as revenda_nome,
               (select count(*) from ofertas o where o.pedido_id = p.id) as ofertas
          from pedidos p join tags t on t.id = p.tag_id left join revendas r on r.id = p.revenda_id
         where p.status in ('aguardando_ofertas','oferta_escolhida','em_rota')
         order by p.criado_em limit 200) x), '[]'::json)
  ) into v;
  return v;
end $$;

-- p_acao: 'liberar_codigo' (zera tentativas) | 'confirmar_entrega' | 'cancelar'
create or replace function public.admin_resolver_pedido(p_pedido_id uuid, p_acao text, p_motivo text default null)
returns json language plpgsql security definer set search_path = public as $$
declare p pedidos;
begin
  perform public._exigir_admin();
  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;

  if p_acao = 'liberar_codigo' then
    update pedidos set tentativas_codigo = 0, travado_em = null where id = p.id;
  elsif p_acao = 'confirmar_entrega' then
    if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
    update pedidos set status = 'entregue', saiu_em = coalesce(saiu_em, now()), entregue_em = now(),
                       entregue_por = auth.uid(), travado_em = null
     where id = p.id;
    perform public._criar_lancamento(p.id);
  elsif p_acao = 'cancelar' then
    if p.status not in ('aguardando_ofertas','oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
    update pedidos set status = 'cancelado', cancelado_em = now(), cancelado_por = 'admin',
                       motivo_cancelamento = coalesce(nullif(trim(p_motivo), ''), 'admin')
     where id = p.id;
    update ofertas set status = 'expirada' where pedido_id = p.id and status = 'pendente';
  else
    raise exception 'acao_invalida';
  end if;
  return json_build_object('ok', true);
end $$;

-- (o drop permite acrescentar colunas ao retorno em bancos já instalados)
drop function if exists public.admin_revendas();
create or replace function public.admin_revendas()
returns table (id uuid, nome text, cnpj text, registro_anp text, telefone_principal text, endereco text,
               municipio text, regiao text, lat double precision, lng double precision, raio_km numeric,
               ativa boolean, bloqueada_financeiro boolean, limite_credito numeric, criado_em timestamptz,
               pendentes int, total_entregas int, mediana_min numeric, pontualidade_pct numeric,
               nao_faturado numeric, em_aberto numeric, membros json, teste boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public._exigir_admin();
  return query
    select r.id, r.nome, r.cnpj, r.registro_anp, r.telefone_principal, r.endereco, r.municipio, r.regiao,
           r.lat, r.lng, r.raio_km, r.ativa, r.bloqueada_financeiro, r.limite_credito, r.criado_em,
           public._pendentes_revenda(r.id),
           coalesce(e.total_entregas, 0), e.mediana_min, e.pontualidade_pct,
           coalesce((select sum(valor) from lancamentos l where l.revenda_id = r.id and l.fatura_id is null), 0),
           coalesce((select sum(valor_total) from faturas f where f.revenda_id = r.id and f.status in ('aberta','vencida')), 0),
           coalesce((select json_agg(json_build_object('id', mb.id, 'telefone', mb.telefone, 'nome', mb.nome,
                                                       'papel', mb.papel, 'ativo', mb.ativo) order by mb.papel)
                       from revenda_membros mb where mb.revenda_id = r.id), '[]'::json),
           r.teste
      from revendas r
      left join estatisticas_revenda e on e.revenda_id = r.id
     order by r.regiao, r.nome;
end $$;

create or replace function public.admin_adicionar_membro(p_revenda_id uuid, p_telefone text, p_papel text, p_nome text default null)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  if not exists (select 1 from revendas where id = p_revenda_id) then raise exception 'revenda_inexistente'; end if;
  return json_build_object('ok', true, 'membro_id', public._adicionar_membro(p_revenda_id, p_telefone, p_papel, p_nome));
end $$;

-- Revenda de teste: não precisa de prospect nem de CNPJ real (gera um CNPJ 00000000xxxxxx)
create or replace function public.admin_criar_revenda_teste(
  p_nome text, p_telefone_dono text, p_endereco text, p_municipio text, p_regiao text,
  p_lat double precision, p_lng double precision, p_raio_km numeric default 20)
returns json language plpgsql security definer set search_path = public as $$
declare v_cnpj text; v_rev uuid; v_tel text;
begin
  perform public._exigir_admin();
  if coalesce(trim(p_nome), '') = '' or coalesce(trim(p_municipio), '') = ''
     or coalesce(p_regiao, '') not in ('BH','Itabira')
     or p_raio_km is null or p_raio_km <= 0 or p_raio_km > 100 then
    raise exception 'dados_invalidos';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -34 and 6 or p_lng not between -74 and -34 then
    raise exception 'localizacao_obrigatoria';
  end if;
  v_tel := public._normalizar_telefone(p_telefone_dono);

  loop
    v_cnpj := '00000000' || lpad(floor(random() * 1000000)::int::text, 6, '0');
    exit when not exists (select 1 from revendas where cnpj = v_cnpj);
  end loop;

  insert into revendas (nome, cnpj, registro_anp, telefone_principal, endereco, municipio, regiao,
                        lat, lng, raio_km, limite_credito, teste)
  values (trim(p_nome), v_cnpj, 'TESTE', v_tel, nullif(trim(coalesce(p_endereco, '')), ''), trim(p_municipio), p_regiao,
          p_lat, p_lng, p_raio_km, cfg_num('limite_credito_padrao', 300), true)
  returning id into v_rev;
  perform public._adicionar_membro(v_rev, v_tel, 'dono', 'Dono (teste)');
  return json_build_object('ok', true, 'revenda_id', v_rev);
end $$;

-- Excluir revenda. De teste: apaga junto pedidos, ofertas, comissões e faturas dela.
-- Real: só se nunca teve pedido nem cobrança (senão perderia o histórico: desative).
create or replace function public.admin_excluir_revenda(p_revenda_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare r revendas;
begin
  perform public._exigir_admin();
  select * into r from revendas where id = p_revenda_id for update;
  if not found then raise exception 'revenda_inexistente'; end if;

  if r.teste then
    delete from lancamentos where revenda_id = r.id;
    delete from pedidos where revenda_id = r.id;
    delete from faturas where revenda_id = r.id;
  elsif exists (select 1 from pedidos where revenda_id = r.id)
     or exists (select 1 from lancamentos where revenda_id = r.id)
     or exists (select 1 from faturas where revenda_id = r.id) then
    raise exception 'revenda_com_historico';
  end if;

  delete from ofertas where revenda_id = r.id;
  -- O prospect de origem volta para a lista como "interessado" e sem convite: senão a
  -- empresa, ainda conectada, viraria revenda de novo sozinha ao abrir o app
  update prospects set status_prospeccao = 'interessado', revenda_id = null, convidado_em = null
   where revenda_id = r.id and status_prospeccao = 'cadastrado';
  delete from revendas where id = r.id;  -- membros e acessos saem junto
  return json_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- Prospecção
-- ---------------------------------------------------------------------
create or replace function public.converter_prospect(
  p_prospect_id uuid, p_registro_anp text, p_telefone_dono text, p_raio_km numeric default 20,
  p_nome text default null, p_endereco text default null,
  p_lat double precision default null, p_lng double precision default null,
  p_nome_dono text default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  pr prospects;
  v_rev uuid;
  v_lat double precision;
  v_lng double precision;
begin
  perform public._exigir_admin();
  select * into pr from prospects where id = p_prospect_id for update;
  if not found then raise exception 'prospect_inexistente'; end if;
  if pr.revenda_id is not null then raise exception 'prospect_ja_convertido'; end if;
  if coalesce(trim(p_registro_anp), '') = '' then raise exception 'registro_anp_obrigatorio'; end if;
  if coalesce(trim(p_telefone_dono), '') = '' then raise exception 'telefone_dono_obrigatorio'; end if;

  v_lat := coalesce(p_lat, pr.lat);
  v_lng := coalesce(p_lng, pr.lng);
  if v_lat is null or v_lng is null then raise exception 'localizacao_obrigatoria'; end if;

  insert into revendas (nome, cnpj, registro_anp, telefone_principal, endereco, municipio, regiao,
                        lat, lng, raio_km, limite_credito, prospect_id)
  values (coalesce(nullif(trim(p_nome), ''), pr.nome_fantasia, pr.razao_social),
          pr.cnpj, trim(p_registro_anp), public._normalizar_telefone(p_telefone_dono),
          coalesce(nullif(trim(p_endereco), ''), pr.endereco), pr.municipio, pr.regiao,
          v_lat, v_lng, coalesce(p_raio_km, 20), cfg_num('limite_credito_padrao', 300), pr.id)
  returning id into v_rev;

  perform public._adicionar_membro(v_rev, p_telefone_dono, 'dono', p_nome_dono);

  update prospects set status_prospeccao = 'cadastrado', revenda_id = v_rev,
                       registro_anp = trim(p_registro_anp), anp_verificado = true,
                       lat = v_lat, lng = v_lng
   where id = pr.id;

  return json_build_object('ok', true, 'revenda_id', v_rev);
end $$;

create or replace function public.indicadores_prospeccao()
returns json language plpgsql stable security definer set search_path = public as $$
declare v json;
begin
  perform public._exigir_admin();
  select json_build_object(
    'por_regiao', coalesce((select json_agg(x order by x.regiao) from (
        select regiao,
               count(*) filter (where ativo_receita) as total,
               count(*) filter (where status_prospeccao in ('visitado','interessado','recusou','cadastrado')) as visitados,
               count(*) filter (where status_prospeccao = 'cadastrado') as cadastrados,
               count(*) filter (where status_prospeccao = 'descartado') as descartados
          from prospects group by regiao) x), '[]'::json),
    'cobertura_bairros', coalesce((select json_agg(x order by x.cadastradas desc, x.bairro) from (
        select regiao, municipio, coalesce(nullif(bairro, ''), '(sem bairro)') as bairro,
               count(*) as prospects,
               count(*) filter (where status_prospeccao = 'cadastrado') as cadastradas,
               count(*) filter (where status_prospeccao = 'cadastrado') >= 3 as apto_imas
          from prospects where ativo_receita
         group by regiao, municipio, coalesce(nullif(bairro, ''), '(sem bairro)')) x), '[]'::json)
  ) into v;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- Tags
-- ---------------------------------------------------------------------
create or replace function public._codigo_tag()
returns text language plpgsql volatile as $$
declare
  alfabeto text := 'ACDEFHJKMNPRTUVWXY34679';
  b bytea := decode(md5(gen_random_uuid()::text || clock_timestamp()::text), 'hex');
  v text := '';
begin
  for i in 0..7 loop
    v := v || substr(alfabeto, (get_byte(b, i) % length(alfabeto)) + 1, 1);
  end loop;
  return v;
end $$;

create or replace function public.gerar_tags(p_quantidade int, p_lote text default null)
returns table (codigo text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_lote text := coalesce(nullif(trim(p_lote), ''), to_char(now() at time zone 'America/Sao_Paulo', 'YYYYMMDD-HH24MI'));
        v text; n int := 0;
begin
  perform public._exigir_admin();
  if p_quantidade is null or p_quantidade not between 1 and 5000 then raise exception 'quantidade_invalida'; end if;
  while n < p_quantidade loop
    v := public._codigo_tag();
    begin
      insert into tags (codigo, lote) values (v, v_lote);
      n := n + 1;
      codigo := v;
      return next;
    exception when unique_violation then
      -- colisão rara: tenta outro código
    end;
  end loop;
end $$;

create or replace function public.admin_tag_acao(p_tag_id uuid, p_acao text)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  if exists (select 1 from pedidos where tag_id = p_tag_id and status in ('aguardando_ofertas','oferta_escolhida','em_rota'))
     and p_acao in ('resetar','bloquear') then
    raise exception 'pedido_em_aberto';
  end if;
  if p_acao = 'bloquear' then
    update tags set status = 'bloqueada' where id = p_tag_id;
  elsif p_acao = 'desbloquear' then
    update tags set status = case when user_id is null then 'livre' else 'ativa' end, trotes = 0 where id = p_tag_id;
  elsif p_acao = 'resetar' then
    update tags set status = 'livre', user_id = null, endereco_completo = null, cep = null, logradouro = null,
                    numero = null, complemento = null, bairro = null, municipio = null, lat = null, lng = null,
                    nome_cliente = null, telefone_cliente = null, ativada_em = null, trotes = 0
     where id = p_tag_id;
    update pedidos set lat = null, lng = null where tag_id = p_tag_id;
  else
    raise exception 'acao_invalida';
  end if;
  if not found then raise exception 'tag_inexistente'; end if;
  return json_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- OTP manual
-- ---------------------------------------------------------------------
create or replace function public.marcar_otp_enviado(p_id uuid)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  update otp_pendentes set enviado_em = now(), enviado_por = auth.uid() where id = p_id;
  return json_build_object('ok', true);
end $$;

-- Usada pela Edge Function enviar-otp (service_role): grava o código e aplica rate limit
create or replace function public.registrar_otp(p_telefone text, p_codigo text, p_tipo text default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_tel text := regexp_replace(coalesce(p_telefone, ''), '[^0-9]', '', 'g'); v_n int;
begin
  select count(*) into v_n from otp_pendentes where telefone = v_tel and criado_em > now() - interval '1 hour';
  if v_n >= cfg_num('max_otp_hora_telefone', 5) then
    return json_build_object('ok', false, 'erro', 'muitas_tentativas');
  end if;
  insert into otp_pendentes (telefone, codigo, tipo) values (v_tel, p_codigo, p_tipo);
  return json_build_object('ok', true);
end $$;

create or replace function public._limpar_otp()
returns void language sql security definer set search_path = public as $$
  delete from otp_pendentes where criado_em < now() - interval '2 days';
$$;

-- ---------------------------------------------------------------------
-- pg_cron (habilite a extensão no painel: Database > Extensions > pg_cron)
-- Horários em UTC: 06:00 UTC = 03:00 em Brasília.
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
exception when others then
  raise notice 'pg_cron indisponível: %', sqlerrm;
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('butigas-expirar-pedidos', '* * * * *',  'select public._expirar_pedidos()');
    perform cron.schedule('butigas-fechar-semana',   '0 6 * * 1',  'select public._fechar_semana()');
    perform cron.schedule('butigas-vencimentos',     '30 6 * * *', 'select public._atualizar_vencimentos()');
    perform cron.schedule('butigas-limpar-otp',      '0 7 * * *',  'select public._limpar_otp()');
  else
    raise notice 'Schema cron não encontrado: agende os jobs depois de habilitar o pg_cron (ver README).';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ofertas') then
      alter publication supabase_realtime add table public.ofertas;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pedidos_feed') then
      alter publication supabase_realtime add table public.pedidos_feed;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'otp_pendentes') then
      alter publication supabase_realtime add table public.otp_pendentes;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Grants de execução (todo o resto fica fechado)
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;

-- Público (página de acompanhamento sem login)
grant execute on function public.acompanhar_pedido(text) to anon, authenticated;

-- Funções usadas dentro das policies de RLS precisam ser executáveis pelo papel que consulta
grant execute on function public.is_admin(), public._membro_atual(), public._minha_revenda_id(),
                          public._meu_papel(), public._sou_cliente_do_pedido(uuid),
                          public._minha_revenda_ofertou(uuid)
  to authenticated;

-- Cliente
grant execute on function
  public.estado_tag(text),
  public.ativar_tag(text, text, text, text, text, text, text, text, double precision, double precision),
  public.pedir_pelo_site(),
  public.fazer_pedido(text, jsonb, text, text, text, text, text, text, text, double precision, double precision),
  public.criar_pedido(text, jsonb),
  public.pedido_do_cliente(uuid),
  public.ofertas_do_pedido(uuid),
  public.aceitar_oferta(uuid),
  public.cancelar_pedido(uuid, text)
  to authenticated;

-- Empresa
grant execute on function
  public.meu_perfil_empresa(),
  public.definir_horarios(jsonb),
  public.definir_tipos_botijao(text[]),
  public.registrar_acesso(text, text),
  public.acessos_da_revenda(),
  public.pedidos_disponiveis(),
  public.enviar_oferta(uuid, numeric, int),
  public.minhas_entregas(),
  public.atribuir_entregador(uuid, uuid),
  public.marcar_em_rota(uuid),
  public.marcar_chegada(uuid),
  public.confirmar_entrega(uuid, text, double precision, double precision),
  public.desempenho_revenda(),
  public.membros_da_revenda(),
  public.adicionar_membro(text, text, text),
  public.alterar_papel_membro(uuid, text),
  public.desativar_membro(uuid),
  public.reativar_membro(uuid),
  public.financeiro_revenda(),
  public.salvar_push(text, text, text)
  to authenticated;

-- Admin (cada função valida is_admin())
grant execute on function
  public.sou_admin(),
  public.admin_visao_geral(),
  public.admin_resolver_pedido(uuid, text, text),
  public.admin_revendas(),
  public.admin_adicionar_membro(uuid, text, text, text),
  public.admin_criar_revenda_teste(text, text, text, text, text, double precision, double precision, numeric),
  public.admin_excluir_revenda(uuid),
  public.admin_faturas(),
  public.admin_marcar_fatura_paga(uuid, text),
  public.admin_fechar_semana(),
  public.admin_recalcular_bloqueio(uuid),
  public.converter_prospect(uuid, text, text, numeric, text, text, double precision, double precision, text),
  public.indicadores_prospeccao(),
  public.gerar_tags(int, text),
  public.admin_tag_acao(uuid, text),
  public.marcar_otp_enviado(uuid)
  to authenticated;

-- Somente Edge Functions (service_role)
grant execute on function
  public.registrar_otp(text, text, text),
  public.push_destinatarios(uuid),
  public._encerrar_sessoes(uuid),
  public.desativar_membro(uuid)
  to service_role;
