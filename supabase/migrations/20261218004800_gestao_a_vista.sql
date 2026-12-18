-- =====================================================================
-- Butigás · 48 · Escritório: gestão à vista, sugestões executadas e rotina interrompível
-- * Quadros da tela Empresa (admin_gestao): faturamento por semana, pedidos por dia,
--   depósitos ativos e inativos, ritmo das visitas (meta por dia), rota do dia, tarefas.
-- * Sugestão aprovada já vai para execução: entra na fila do mesmo agente (tipo 'execucao'),
--   que entrega o trabalho pronto (roteiro, textos, rota do dia, tarefas).
-- * "Iniciar rotina" vira "Interromper rotina" enquanto o agente trabalha.
-- * Rotina automática: com o computador do escritório ligado, a empresa toda roda uma vez
--   por dia a partir da hora configurada.
-- Só o admin vê e mexe (pelas funções). Pode ser rodada mais de uma vez.
-- =====================================================================
insert into public.config (chave, valor, descricao) values
  ('meta_visitas_dia', '20', 'Quantos depósitos o admin pretende visitar por dia (quadro de visitas)'),
  ('escritorio_auto', 'sim', 'Rotina automática diária da empresa no escritório de agentes (sim/nao)'),
  ('escritorio_auto_hora', '7', 'Hora (de Brasília) a partir da qual a rotina automática do dia começa')
on conflict (chave) do nothing;

alter table public.agentes_rotinas add column if not exists tipo text not null default 'rotina';
alter table public.agentes_rotinas add column if not exists origem_rotina uuid references public.agentes_rotinas(id) on delete cascade;
alter table public.agentes_rotinas add column if not exists sugestao_id text;
alter table public.agentes_rotinas add column if not exists titulo text;
alter table public.agentes_rotinas add column if not exists automatica boolean not null default false;
alter table public.agentes_rotinas drop constraint if exists agentes_rotinas_tipo_check;
alter table public.agentes_rotinas add constraint agentes_rotinas_tipo_check check (tipo in ('rotina', 'execucao'));
alter table public.agentes_rotinas drop constraint if exists agentes_rotinas_status_check;
alter table public.agentes_rotinas add constraint agentes_rotinas_status_check
  check (status in ('na_fila', 'trabalhando', 'pronto', 'erro', 'interrompida'));

-- Tarefas que os agentes deixam no quadro (o que depende de uma pessoa: visitar, publicar, ligar)
create table if not exists public.escritorio_tarefas (
  id         uuid primary key default gen_random_uuid(),
  agente     text not null,
  rotina_id  uuid references public.agentes_rotinas(id) on delete set null,
  titulo     text not null,
  detalhe    text,
  tipo       text not null default 'outra' check (tipo in ('visita', 'divulgacao', 'contato', 'app', 'outra')),
  prazo      date,
  status     text not null default 'aberta' check (status in ('aberta', 'feita')),
  criada_em  timestamptz not null default now(),
  feita_em   timestamptz
);
create index if not exists escritorio_tarefas_idx on public.escritorio_tarefas (status, criada_em desc);

-- Rota de visitas do dia (montada na tela ou pelo agente de Depósitos)
create table if not exists public.rotas_dia (
  dia        date primary key,
  criada_em  timestamptz not null default now(),
  criada_por text not null default 'admin' check (criada_por in ('admin', 'agente')),
  origem_lat double precision,
  origem_lng double precision,
  paradas    uuid[] not null default '{}'
);

alter table public.escritorio_tarefas enable row level security;
alter table public.rotas_dia enable row level security;
revoke all on public.escritorio_tarefas, public.rotas_dia from anon, authenticated;
drop trigger if exists sinalizar on public.escritorio_tarefas;
create trigger sinalizar after insert or update or delete on public.escritorio_tarefas
  for each row execute function public._sinalizar();
drop trigger if exists sinalizar on public.rotas_dia;
create trigger sinalizar after insert or update or delete on public.rotas_dia
  for each row execute function public._sinalizar();

create or replace function public._hoje_sp() returns date
language sql stable as $$ select (now() at time zone 'America/Sao_Paulo')::date $$;

-- Marca o andamento da execução dentro da sugestão (aprovada → na_fila → executando → feita | erro | interrompida)
create or replace function public._marcar_execucao(p_rotina uuid, p_sugestao text, p_status text, p_resultado text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update agentes_rotinas r
     set sugestoes = (select jsonb_agg(case when s ->> 'id' = p_sugestao
                                            then s || jsonb_build_object('execucao', p_status, 'execucao_em', now())
                                                   || case when p_resultado is null then '{}'::jsonb else jsonb_build_object('resultado', left(p_resultado, 1200)) end
                                            else s end order by ord)
                        from jsonb_array_elements(r.sugestoes) with ordinality as e(s, ord))
   where r.id = p_rotina and jsonb_array_length(r.sugestoes) > 0;
end $$;
revoke execute on function public._marcar_execucao(uuid, text, text, text) from public, anon, authenticated;

-- Estado do escritório: a última rotina de cada agente (com o relatório) e, se houver,
-- a execução em andamento, que vale como o "fazendo agora" do agente.
create or replace function public.admin_escritorio()
returns json language plpgsql stable security definer set search_path = public as $$
declare v_visto timestamptz;
begin
  perform public._exigir_admin();
  select visto_em into v_visto from escritorio_status where id = 1;
  return json_build_object(
    'conectado', coalesce(v_visto > now() - interval '45 seconds', false),
    'visto_em', v_visto,
    'auto', (select valor from config where chave = 'escritorio_auto') = 'sim',
    'auto_hora', coalesce((select valor from config where chave = 'escritorio_auto_hora')::int, 7),
    'agentes', coalesce((
      select json_object_agg(x.agente, json_build_object(
               'id', x.id,
               'status', case when e.id is not null and x.status not in ('na_fila', 'trabalhando') then e.status else x.status end,
               'etapa', case when e.id is not null and x.status not in ('na_fila', 'trabalhando') then coalesce(e.etapa, 'Na fila para executar: ' || e.titulo) else x.etapa end,
               'executando', e.titulo, 'pedido_em', x.pedido_em, 'automatica', x.automatica,
               'iniciado_em', x.iniciado_em, 'concluido_em', x.concluido_em, 'resumo', x.resumo,
               'relatorio', x.relatorio, 'sugestoes', x.sugestoes, 'erro', x.erro,
               'novidade', (select json_build_object('em', n.concluido_em, 'tipo', n.tipo,
                                                     'titulo', case when n.tipo = 'execucao' then 'Feito: ' || n.titulo else n.sugestoes -> 0 ->> 'titulo' end)
                              from agentes_rotinas n where n.agente = x.agente and n.status = 'pronto'
                             order by n.concluido_em desc nulls last limit 1)))
        from (select distinct on (agente) * from agentes_rotinas
               where tipo = 'rotina' and status <> 'interrompida' order by agente, pedido_em desc) x
        left join lateral (select id, status, etapa, titulo from agentes_rotinas e
                            where e.agente = x.agente and e.tipo = 'execucao' and e.status in ('na_fila', 'trabalhando')
                            order by (e.status = 'trabalhando') desc, e.pedido_em limit 1) e on true), '{}'::json));
end $$;

create or replace function public.admin_rotinas_agente(p_agente text, p_limite int default 10)
returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return coalesce((select json_agg(json_build_object('id', id, 'status', status, 'tipo', tipo, 'titulo', titulo, 'pedido_em', pedido_em,
                                                     'concluido_em', concluido_em, 'resumo', resumo, 'automatica', automatica) order by pedido_em desc)
                     from (select * from agentes_rotinas where agente = p_agente order by pedido_em desc
                            limit least(greatest(p_limite, 1), 50)) r), '[]'::json);
end $$;

-- Pede rotina a um agente ou à empresa inteira ('empresa'). Quem já está com rotina na fila ou trabalhando não entra de novo.
-- p_auto: chamada pelo próprio escritório (rotina automática do dia).
create or replace function public._enfileirar_rotina(p_agente text, p_por uuid, p_auto boolean default false)
returns int language plpgsql security definer set search_path = public as $$
declare v_grupo uuid; v_n int := 0; a text;
        v_todos text[] := array['depositos','atendimento','crescimento','financeiro','produto','diretor'];
begin
  if p_agente <> 'empresa' and not (p_agente = any (v_todos)) then raise exception 'agente_invalido'; end if;
  if p_agente = 'empresa' then v_grupo := gen_random_uuid(); end if;
  foreach a in array case when p_agente = 'empresa' then v_todos else array[p_agente] end loop
    if not exists (select 1 from agentes_rotinas where agente = a and tipo = 'rotina' and status in ('na_fila', 'trabalhando')) then
      insert into agentes_rotinas (agente, grupo, pedido_por, automatica) values (a, v_grupo, p_por, coalesce(p_auto, false));
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;
revoke execute on function public._enfileirar_rotina(text, uuid, boolean) from public, anon, authenticated;

create or replace function public.admin_iniciar_rotina(p_agente text)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return json_build_object('ok', true, 'na_fila', public._enfileirar_rotina(p_agente, auth.uid(), false));
end $$;

-- Para o agente (ou a empresa toda): o que está na fila sai, o que está em andamento é interrompido
-- (o escritório percebe e para o agente na hora). Vale para rotinas e execuções.
create or replace function public._interromper(p_agente text)
returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; x record;
begin
  for x in select * from agentes_rotinas
            where status in ('na_fila', 'trabalhando') and (p_agente is null or agente = p_agente) for update loop
    if x.tipo = 'execucao' and x.origem_rotina is not null then
      perform public._marcar_execucao(x.origem_rotina, x.sugestao_id, 'interrompida');
    end if;
    if x.status = 'na_fila' then delete from agentes_rotinas where id = x.id;
    else update agentes_rotinas set status = 'interrompida', concluido_em = now(), etapa = null, erro = 'Interrompida por você' where id = x.id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public._interromper(text) from public, anon, authenticated;

create or replace function public.admin_interromper_rotina(p_agente text)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  if p_agente <> 'empresa' and p_agente not in ('diretor','depositos','atendimento','crescimento','financeiro','produto') then
    raise exception 'agente_invalido';
  end if;
  return json_build_object('ok', true, 'interrompidas', public._interromper(nullif(p_agente, 'empresa')));
end $$;

-- Cancela o que ainda está na fila (o computador desligado, por exemplo)
create or replace function public.admin_cancelar_fila()
returns json language plpgsql security definer set search_path = public as $$
declare n int := 0; x record;
begin
  perform public._exigir_admin();
  for x in select * from agentes_rotinas where status = 'na_fila' for update loop
    if x.tipo = 'execucao' and x.origem_rotina is not null then
      perform public._marcar_execucao(x.origem_rotina, x.sugestao_id, 'interrompida');
    end if;
    delete from agentes_rotinas where id = x.id;
    n := n + 1;
  end loop;
  return json_build_object('ok', true, 'canceladas', n);
end $$;

-- Aprovar ou recusar uma sugestão. Aprovada já entra na fila de execução do mesmo agente
-- (aprovar de novo uma que deu erro ou foi interrompida tenta outra vez).
create or replace function public.admin_decidir_sugestao(p_rotina uuid, p_sugestao text, p_aprovar boolean)
returns json language plpgsql security definer set search_path = public as $$
declare r agentes_rotinas; s jsonb; v_exec boolean := false;
begin
  perform public._exigir_admin();
  select * into r from agentes_rotinas where id = p_rotina for update;
  select e into s from jsonb_array_elements(coalesce(r.sugestoes, '[]')) e where e ->> 'id' = p_sugestao;
  if s is null then raise exception 'sugestao_inexistente'; end if;

  update agentes_rotinas
     set sugestoes = (select jsonb_agg(case when e ->> 'id' = p_sugestao
                                            then e || jsonb_build_object('status', case when p_aprovar then 'aprovada' else 'recusada' end,
                                                                         'decidida_em', now())
                                            else e end order by ord)
                        from jsonb_array_elements(sugestoes) with ordinality as x(e, ord))
   where id = p_rotina;

  if p_aprovar and coalesce(s ->> 'execucao', '') not in ('na_fila', 'executando', 'feita') then
    insert into agentes_rotinas (agente, tipo, origem_rotina, sugestao_id, titulo, pedido_por)
    values (r.agente, 'execucao', r.id, p_sugestao, left(s ->> 'titulo', 160), auth.uid());
    perform public._marcar_execucao(r.id, p_sugestao, 'na_fila');
    v_exec := true;
  elsif not p_aprovar and s ->> 'execucao' = 'na_fila' then
    delete from agentes_rotinas where tipo = 'execucao' and origem_rotina = r.id and sugestao_id = p_sugestao and status = 'na_fila';
    perform public._marcar_execucao(r.id, p_sugestao, 'interrompida');
  end if;
  return json_build_object('ok', true, 'executando', v_exec);
end $$;

-- Tarefa do quadro feita / reaberta
create or replace function public.admin_tarefa_feita(p_id uuid, p_feita boolean)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  update escritorio_tarefas set status = case when p_feita then 'feita' else 'aberta' end,
                                feita_em = case when p_feita then now() end
   where id = p_id;
  if not found then raise exception 'tarefa_inexistente'; end if;
  return json_build_object('ok', true);
end $$;

-- Meta de visitas por dia e rotina automática
create or replace function public.admin_config_escritorio(p_meta int, p_auto boolean)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  if p_meta is not null then
    if p_meta < 1 or p_meta > 200 then raise exception 'valor_invalido'; end if;
    update config set valor = p_meta::text, atualizado_em = now() where chave = 'meta_visitas_dia';
  end if;
  if p_auto is not null then
    update config set valor = case when p_auto then 'sim' else 'nao' end, atualizado_em = now() where chave = 'escritorio_auto';
  end if;
  return json_build_object('ok', true);
end $$;

-- Rota de visitas de hoje: paradas na ordem (só depósitos que existem; até 60)
create or replace function public.admin_salvar_rota_dia(p_paradas uuid[], p_lat double precision default null, p_lng double precision default null)
returns json language plpgsql security definer set search_path = public as $$
declare v uuid[];
begin
  perform public._exigir_admin();
  select coalesce(array_agg(x.id order by x.ord), '{}') into v
    from (select distinct on (p.id) p.id, p.ord from unnest(coalesce(p_paradas, '{}')) with ordinality as p(id, ord)
           join revendas r on r.id = p.id and r.excluida_em is null order by p.id, p.ord) x;
  if cardinality(v) > 60 then v := v[1:60]; end if;
  insert into rotas_dia (dia, criada_por, origem_lat, origem_lng, paradas)
  values (public._hoje_sp(), 'admin', p_lat, p_lng, v)
  on conflict (dia) do update set criada_em = now(), criada_por = 'admin', origem_lat = excluded.origem_lat,
                                  origem_lng = excluded.origem_lng, paradas = excluded.paradas;
  return json_build_object('ok', true, 'paradas', cardinality(v));
end $$;

-- Os números dos quadros (sem dados de clientes; depósitos de teste ficam de fora)
create or replace function public.admin_gestao()
returns json language plpgsql stable security definer set search_path = public as $$
declare v_hoje date := public._hoje_sp();
begin
  perform public._exigir_admin();
  return json_build_object(
    'hoje', v_hoje,
    'meta_visitas', coalesce((select valor from config where chave = 'meta_visitas_dia')::int, 20),
    'comissao_percentual', (select valor from config where chave = 'comissao_percentual'),
    'depositos', (select json_build_object(
        'recebendo', count(*) filter (where ativa and atendendo and not bloqueada_financeiro),
        'ativos_sem_receber', count(*) filter (where ativa and not (atendendo and not bloqueada_financeiro)),
        'aguardando', count(*) filter (where aguardando_validacao),
        'desativados', count(*) filter (where not ativa and not aguardando_validacao),
        'total', count(*),
        'docs_no_prazo', count(*) filter (where ativa and not public._documentos_completos(cnpj, registro_anp, tipos_botijao) and documentos_ate > now()),
        'docs_vencidos', count(*) filter (where ativa and not public._documentos_completos(cnpj, registro_anp, tipos_botijao) and coalesce(documentos_ate, now()) <= now()))
      from revendas where excluida_em is null and not teste),
    'visitas', (select json_build_object(
        'visitados', count(*) filter (where visitado_em is not null),
        'nao_visitados', count(*) filter (where visitado_em is null and aguardando_validacao),
        'hoje', count(*) filter (where (visitado_em at time zone 'America/Sao_Paulo')::date = v_hoje),
        'ultimos_7d', count(*) filter (where visitado_em > now() - interval '7 days'),
        'entraram', count(*) filter (where visitado_em is not null and ativa and not aguardando_validacao),
        'primeira', min(visitado_em))
      from revendas where excluida_em is null and not teste),
    'visitas_por_dia', (select json_agg(json_build_object('dia', d::date, 'n',
        (select count(*) from revendas r where not r.teste and r.excluida_em is null
            and (r.visitado_em at time zone 'America/Sao_Paulo')::date = d::date)) order by d)
      from generate_series(v_hoje - 13, v_hoje, interval '1 day') d),
    'por_cidade', coalesce((select json_agg(c order by c.nao_visitados desc, c.municipio) from (
        select coalesce(municipio, '—') municipio,
               count(*) filter (where ativa and atendendo)::int recebendo,
               count(*) filter (where aguardando_validacao)::int aguardando,
               count(*) filter (where aguardando_validacao and visitado_em is null)::int nao_visitados
          from revendas where excluida_em is null and not teste group by 1 limit 200) c), '[]'::json),
    'semanas', (select json_agg(json_build_object('inicio', w::date,
        'pedidos', (select count(*) from pedidos p where (p.criado_em at time zone 'America/Sao_Paulo')::date between w::date and w::date + 6
                      and not exists (select 1 from revendas r where r.id = p.revenda_id and r.teste)),
        'entregues', (select count(*) from pedidos p where p.status = 'entregue' and (p.entregue_em at time zone 'America/Sao_Paulo')::date between w::date and w::date + 6
                      and not exists (select 1 from revendas r where r.id = p.revenda_id and r.teste)),
        'vendido', (select coalesce(sum(p.valor), 0) from pedidos p where p.status = 'entregue' and (p.entregue_em at time zone 'America/Sao_Paulo')::date between w::date and w::date + 6
                      and not exists (select 1 from revendas r where r.id = p.revenda_id and r.teste)),
        'comissao', (select coalesce(sum(l.valor), 0) from lancamentos l join revendas r on r.id = l.revenda_id and not r.teste
                      where (l.criado_em at time zone 'America/Sao_Paulo')::date between w::date and w::date + 6)) order by w)
      from generate_series(date_trunc('week', v_hoje::timestamp) - interval '11 weeks', date_trunc('week', v_hoje::timestamp), interval '1 week') w),
    'dias', (select json_agg(json_build_object('dia', d::date,
        'pedidos', (select count(*) from pedidos p where (p.criado_em at time zone 'America/Sao_Paulo')::date = d::date
                      and not exists (select 1 from revendas r where r.id = p.revenda_id and r.teste)),
        'entregues', (select count(*) from pedidos p where p.status = 'entregue' and (p.criado_em at time zone 'America/Sao_Paulo')::date = d::date
                      and not exists (select 1 from revendas r where r.id = p.revenda_id and r.teste))) order by d)
      from generate_series(v_hoje - 29, v_hoje, interval '1 day') d),
    'faturas', (select json_build_object(
        'abertas', count(*) filter (where f.status = 'aberta' and f.vencimento >= current_date),
        'abertas_valor', coalesce(sum(f.valor_total) filter (where f.status = 'aberta' and f.vencimento >= current_date), 0),
        'atrasadas', count(*) filter (where f.status = 'vencida' or (f.status = 'aberta' and f.vencimento < current_date)),
        'atrasadas_valor', coalesce(sum(f.valor_total) filter (where f.status = 'vencida' or (f.status = 'aberta' and f.vencimento < current_date)), 0),
        'pagas_30d_valor', coalesce(sum(f.valor_total) filter (where f.status = 'paga' and f.paga_em > now() - interval '30 days'), 0),
        'a_faturar', (select coalesce(sum(l.valor), 0) from lancamentos l join revendas r on r.id = l.revenda_id and not r.teste where l.fatura_id is null))
      from faturas f join revendas r on r.id = f.revenda_id and not r.teste),
    'clientes', (select json_build_object(
        'com_entrega', count(*), 'pediram_de_novo', count(*) filter (where n > 1),
        'novos_30d', (select count(*) from tags where ativada_em > now() - interval '30 days'))
      from (select tag_id, count(*) n from pedidos where status = 'entregue' group by 1) t),
    'pedidos_sem_oferta_7d', (select count(*) from pedidos p where p.criado_em > now() - interval '7 days'
        and p.status in ('expirado', 'cancelado') and not exists (select 1 from ofertas o where o.pedido_id = p.id)),
    'rota_hoje', (select json_build_object('criada_por', rd.criada_por, 'criada_em', rd.criada_em,
        'origem', case when rd.origem_lat is not null then json_build_object('lat', rd.origem_lat, 'lng', rd.origem_lng) end,
        'paradas', coalesce((select json_agg(json_build_object('id', r.id, 'nome', r.nome, 'endereco', r.endereco, 'municipio', r.municipio,
                                   'regiao', r.regiao, 'lat', r.lat, 'lng', r.lng, 'telefone', r.telefone_principal,
                                   'visitado_em', r.visitado_em, 'aguardando', r.aguardando_validacao) order by p.ord)
                               from unnest(rd.paradas) with ordinality as p(id, ord) join revendas r on r.id = p.id), '[]'::json))
      from rotas_dia rd where rd.dia = v_hoje),
    'tarefas', coalesce((select json_agg(json_build_object('id', t.id, 'agente', t.agente, 'titulo', t.titulo, 'detalhe', t.detalhe,
                                   'tipo', t.tipo, 'prazo', t.prazo, 'status', t.status, 'criada_em', t.criada_em, 'feita_em', t.feita_em)
                                   order by (t.status = 'aberta') desc, t.prazo nulls last, t.criada_em desc)
                          from (select * from escritorio_tarefas where status = 'aberta' or feita_em > now() - interval '7 days'
                                 order by criada_em desc limit 60) t), '[]'::json));
end $$;

revoke execute on function public.admin_escritorio(), public.admin_rotinas_agente(text, int), public.admin_iniciar_rotina(text),
  public.admin_cancelar_fila(), public.admin_decidir_sugestao(uuid, text, boolean), public.admin_interromper_rotina(text),
  public.admin_tarefa_feita(uuid, boolean), public.admin_config_escritorio(int, boolean),
  public.admin_salvar_rota_dia(uuid[], double precision, double precision), public.admin_gestao(), public._hoje_sp()
  from public, anon, authenticated;
grant execute on function public.admin_escritorio(), public.admin_rotinas_agente(text, int), public.admin_iniciar_rotina(text),
  public.admin_cancelar_fila(), public.admin_decidir_sugestao(uuid, text, boolean), public.admin_interromper_rotina(text),
  public.admin_tarefa_feita(uuid, boolean), public.admin_config_escritorio(int, boolean),
  public.admin_salvar_rota_dia(uuid[], double precision, double precision), public.admin_gestao()
  to authenticated;

-- O que o agente entregou ao executar uma sugestão aprovada (a execução mais recente dela)
create or replace function public.admin_entrega(p_rotina uuid, p_sugestao text)
returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return (select json_build_object('id', id, 'status', status, 'titulo', titulo, 'feito', resumo, 'entrega', relatorio,
                                    'erro', erro, 'concluido_em', concluido_em)
            from agentes_rotinas where tipo = 'execucao' and origem_rotina = p_rotina and sugestao_id = p_sugestao
           order by pedido_em desc limit 1);
end $$;
revoke execute on function public.admin_entrega(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_entrega(uuid, text) to authenticated;
