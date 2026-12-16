-- =====================================================================
-- Butigás · 25 · Rotinas e telas do admin rápidas com milhares de depósitos
-- 1) Ampliação do raio (a cada minuto): mede a distância primeiro e só confere
--    horário e tipos dos depósitos mais próximos, do mais perto para o mais longe.
-- 2) Fechamento da semana em lote: uma instrução para todas as faturas e outra
--    para todas as entregas (antes: uma volta por depósito, com aviso por entrega).
-- 3) Estatísticas do depósito (mediana, pontualidade) calculadas só para quem
--    aparece na tela, pelo índice das entregas, e não para todos os pedidos.
-- 4) Visão geral do admin: "hoje" pelo índice de data do pedido.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- 1) Próximo anel da busca --------------------------------------------
create or replace function public._proximo_raio(p public.pedidos)
returns numeric language sql stable security definer set search_path = public as $$
  with alvo as (select t.lat, t.lng from tags t where t.id = p.tag_id),
  -- só a conta de distância (barata) para todos; o resto só para os que estão no alcance
  perto as materialized (
    select d.km, r.tipos_botijao, r.horarios
      from revendas r, alvo
      cross join lateral (select public.distancia_km(r.lat, r.lng, alvo.lat, alvo.lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and abs(r.lat - alvo.lat) <= r.raio_km / 111.0
       and d.km > p.raio_km and d.km <= r.raio_km),
  mais_perto as (
    select km from perto
     where public._vende_tudo(perto.tipos_botijao, p.itens) and public._no_horario(perto.horarios)
     order by km limit 1)
  select min(x) from unnest(public._raios_busca()) x
    left join mais_perto on true
   where x > p.raio_km and (x <= 20 or (mais_perto.km is not null and x >= mais_perto.km))
$$;

-- 2) Fechamento da semana ---------------------------------------------
create or replace function public._fechar_semana()
returns int language plpgsql security definer set search_path = public as $$
declare
  v_fim date := date_trunc('week', now() at time zone 'America/Sao_Paulo')::date;  -- segunda atual
  v_ini date := v_fim - 7;
  v_corte timestamptz := v_fim::timestamp at time zone 'America/Sao_Paulo';
  v_venc date := public._hoje_brt() + cfg_num('vencimento_dias', 3)::int;
  v_silencio text := coalesce(current_setting('butigas.silencio', true), '');
  v_revendas uuid[];
  v_rev uuid;
  n int;
begin
  -- Uma fatura por depósito com entregas ainda sem fatura (o depósito é avisado)
  with somas as (
    select revenda_id, sum(valor) as total
      from lancamentos
     where fatura_id is null and criado_em < v_corte
     group by revenda_id),
  novas as (
    insert into faturas (revenda_id, periodo_inicio, periodo_fim, valor_total, vencimento)
    select revenda_id, v_ini, v_fim - 1, total, v_venc from somas
    on conflict (revenda_id, periodo_inicio)
      do update set valor_total = faturas.valor_total + excluded.valor_total
    returning revenda_id)
  select array_agg(revenda_id) into v_revendas from novas;
  n := coalesce(array_length(v_revendas, 1), 0);
  if n = 0 then return 0; end if;

  -- As entregas entram na fatura de uma vez, sem um aviso de tempo real por entrega
  -- (a tela Financeiro já foi avisada pela fatura acima)
  perform set_config('butigas.silencio', 'on', true);
  update lancamentos l set fatura_id = f.id
    from faturas f
   where f.periodo_inicio = v_ini and f.revenda_id = l.revenda_id
     and l.fatura_id is null and l.criado_em < v_corte;
  perform set_config('butigas.silencio', v_silencio, true);

  foreach v_rev in array v_revendas loop
    perform public._recalcular_bloqueio(v_rev);
  end loop;
  return n;
end $$;

-- 3) Estatísticas do depósito -----------------------------------------
-- As últimas 50 entregas de um depósito, pelo índice (revenda, entregue_em)
create or replace function public._estatisticas_revenda(p_revenda_id uuid)
returns table (total_entregas int, amostra int, mediana_min numeric, pontualidade_pct numeric, atraso_medio_min numeric)
language sql stable as $$
  select (select count(*)::int from public.pedidos c
           where c.revenda_id = p_revenda_id and c.status = 'entregue'
             and c.aceito_em is not null and c.entregue_em is not null),
         count(*)::int,
         round((percentile_cont(0.5) within group (order by u.tempo_real_min))::numeric, 0),
         round(100.0 * avg(case when u.tempo_real_min <= u.tempo_prometido_min then 1 else 0 end), 0),
         round((avg(u.tempo_real_min - u.tempo_prometido_min) filter (where u.tempo_real_min > u.tempo_prometido_min))::numeric, 0)
    from (select p.tempo_prometido_min, extract(epoch from (p.entregue_em - p.aceito_em)) / 60.0 as tempo_real_min
            from public.pedidos p
           where p.revenda_id = p_revenda_id and p.status = 'entregue'
             and p.aceito_em is not null and p.entregue_em is not null
           order by p.entregue_em desc
           limit 50) u
$$;
revoke execute on function public._estatisticas_revenda(uuid) from public, anon, authenticated;

-- Mesmas colunas de antes: quem consulta a view filtra por depósito e o banco
-- calcula só para esses (depósito sem entrega: total 0 e o resto vazio)
create or replace view public.estatisticas_revenda as
select r.id as revenda_id, s.total_entregas, s.amostra, s.mediana_min, s.pontualidade_pct, s.atraso_medio_min
  from public.revendas r
  cross join lateral public._estatisticas_revenda(r.id) s;
revoke all on public.estatisticas_revenda from anon, authenticated;

-- 4) Visão geral do admin ---------------------------------------------
create or replace function public.admin_visao_geral()
returns json language plpgsql stable security definer set search_path = public as $$
declare
  v json;
  v_hoje timestamptz := public._hoje_brt()::timestamp at time zone 'America/Sao_Paulo';
begin
  perform public._exigir_admin();
  select json_build_object(
    'hoje', (select json_build_object(
               'pedidos', count(*),
               'entregues', count(*) filter (where status = 'entregue'),
               'cancelados', count(*) filter (where status = 'cancelado'),
               'expirados', count(*) filter (where status = 'expirado'))
             from pedidos where criado_em >= v_hoje and criado_em < v_hoje + interval '1 day'),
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

-- Contagem de botijões pela situação da TAG (tela do admin)
create index if not exists tags_status_idx on public.tags (status);

-- Estatísticas lidas só pelo índice (sem abrir cada pedido)
create index if not exists pedidos_entregas_estat_idx on public.pedidos (revenda_id, entregue_em desc)
  include (aceito_em, tempo_prometido_min)
  where status = 'entregue' and aceito_em is not null and entregue_em is not null;

-- Soma do que falta faturar lida só pelo índice
create index if not exists lancamentos_a_faturar_idx on public.lancamentos (revenda_id) include (valor, criado_em) where fatura_id is null;
drop index if exists public.lancamentos_nao_faturados_idx;
