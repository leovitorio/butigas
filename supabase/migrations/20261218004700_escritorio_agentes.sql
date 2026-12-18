-- =====================================================================
-- Butigás · 47 · Escritório: agentes da empresa
-- Na tela Empresa do admin, cada agente (Diretor, Depósitos, Atendimento, Crescimento,
-- Financeiro e Produto) recebe rotinas. "Iniciar rotina" entra na fila; o programa do
-- escritório, rodando no computador do admin (npm run escritorio), pega a rotina, roda o
-- agente pelo Claude Code e grava aqui o relatório e as sugestões. O agente não age sozinho:
-- cada sugestão espera o admin aprovar ou recusar.
-- Só o admin vê e mexe (pelas funções). Pode ser rodada mais de uma vez.
-- =====================================================================
create table if not exists public.agentes_rotinas (
  id           uuid primary key default gen_random_uuid(),
  agente       text not null check (agente in ('diretor','depositos','atendimento','crescimento','financeiro','produto')),
  status       text not null default 'na_fila' check (status in ('na_fila','trabalhando','pronto','erro')),
  grupo        uuid,               -- rotina da empresa inteira: o Diretor trabalha por último, com os relatórios dos outros
  pedido_em    timestamptz not null default now(),
  pedido_por   uuid references auth.users(id) on delete set null,
  iniciado_em  timestamptz,
  concluido_em timestamptz,
  etapa        text,               -- o que ele está fazendo agora (balão no escritório)
  resumo       text,
  relatorio    text,               -- markdown simples
  sugestoes    jsonb not null default '[]'::jsonb,  -- [{id, titulo, detalhe, status: pendente|aprovada|recusada}]
  erro         text
);
create index if not exists agentes_rotinas_agente_idx on public.agentes_rotinas (agente, pedido_em desc);
create index if not exists agentes_rotinas_fila_idx on public.agentes_rotinas (pedido_em) where status in ('na_fila', 'trabalhando');

-- Sinal de vida do computador do escritório
create table if not exists public.escritorio_status (
  id       int primary key default 1 check (id = 1),
  visto_em timestamptz,
  versao   text
);

alter table public.agentes_rotinas enable row level security;
alter table public.escritorio_status enable row level security;
revoke all on public.agentes_rotinas, public.escritorio_status from anon, authenticated;

-- Tempo real: a tela Empresa atualiza sozinha (canal do admin)
drop trigger if exists sinalizar on public.agentes_rotinas;
create trigger sinalizar after insert or update or delete on public.agentes_rotinas
  for each row execute function public._sinalizar();
drop trigger if exists sinalizar on public.escritorio_status;
create trigger sinalizar after insert or update or delete on public.escritorio_status
  for each row execute function public._sinalizar();

-- Estado do escritório: computador conectado e a última rotina de cada agente
create or replace function public.admin_escritorio()
returns json language plpgsql stable security definer set search_path = public as $$
declare v_visto timestamptz;
begin
  perform public._exigir_admin();
  select visto_em into v_visto from escritorio_status where id = 1;
  return json_build_object(
    'conectado', coalesce(v_visto > now() - interval '45 seconds', false),
    'visto_em', v_visto,
    'agentes', coalesce((
      select json_object_agg(x.agente, json_build_object(
               'id', x.id, 'status', x.status, 'etapa', x.etapa, 'pedido_em', x.pedido_em,
               'iniciado_em', x.iniciado_em, 'concluido_em', x.concluido_em, 'resumo', x.resumo,
               'relatorio', x.relatorio, 'sugestoes', x.sugestoes, 'erro', x.erro))
        from (select distinct on (agente) * from agentes_rotinas order by agente, pedido_em desc) x), '{}'::json));
end $$;

-- Histórico de um agente (relatórios anteriores)
create or replace function public.admin_rotinas_agente(p_agente text, p_limite int default 10)
returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return coalesce((select json_agg(json_build_object('id', id, 'status', status, 'pedido_em', pedido_em,
                                                     'concluido_em', concluido_em, 'resumo', resumo) order by pedido_em desc)
                     from (select * from agentes_rotinas where agente = p_agente order by pedido_em desc
                            limit least(greatest(p_limite, 1), 50)) r), '[]'::json);
end $$;

-- Pede rotina a um agente ou à empresa inteira ('empresa'). Quem já está na fila ou trabalhando não entra de novo.
create or replace function public.admin_iniciar_rotina(p_agente text)
returns json language plpgsql security definer set search_path = public as $$
declare v_grupo uuid; v_n int := 0; a text;
        v_todos text[] := array['depositos','atendimento','crescimento','financeiro','produto','diretor'];
begin
  perform public._exigir_admin();
  if p_agente <> 'empresa' and not (p_agente = any (v_todos)) then raise exception 'agente_invalido'; end if;
  if p_agente = 'empresa' then v_grupo := gen_random_uuid(); end if;
  foreach a in array case when p_agente = 'empresa' then v_todos else array[p_agente] end loop
    if not exists (select 1 from agentes_rotinas where agente = a and status in ('na_fila', 'trabalhando')) then
      insert into agentes_rotinas (agente, grupo, pedido_por) values (a, v_grupo, auth.uid());
      v_n := v_n + 1;
    end if;
  end loop;
  return json_build_object('ok', true, 'na_fila', v_n);
end $$;

-- Cancela o que ainda está na fila (o computador desligado, por exemplo)
create or replace function public.admin_cancelar_fila()
returns json language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform public._exigir_admin();
  delete from agentes_rotinas where status = 'na_fila';
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'canceladas', n);
end $$;

-- Aprovar ou recusar uma sugestão de um relatório
create or replace function public.admin_decidir_sugestao(p_rotina uuid, p_sugestao text, p_aprovar boolean)
returns json language plpgsql security definer set search_path = public as $$
declare v_novas jsonb;
begin
  perform public._exigir_admin();
  select jsonb_agg(case when s ->> 'id' = p_sugestao
                        then s || jsonb_build_object('status', case when p_aprovar then 'aprovada' else 'recusada' end,
                                                     'decidida_em', now())
                        else s end order by ord)
    into v_novas
    from agentes_rotinas r, jsonb_array_elements(r.sugestoes) with ordinality as e(s, ord)
   where r.id = p_rotina;
  if v_novas is null or not exists (select 1 from jsonb_array_elements(v_novas) s where s ->> 'id' = p_sugestao) then
    raise exception 'sugestao_inexistente';
  end if;
  update agentes_rotinas set sugestoes = v_novas where id = p_rotina;
  return json_build_object('ok', true);
end $$;

revoke execute on function public.admin_escritorio(), public.admin_rotinas_agente(text, int), public.admin_iniciar_rotina(text),
  public.admin_cancelar_fila(), public.admin_decidir_sugestao(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_escritorio(), public.admin_rotinas_agente(text, int), public.admin_iniciar_rotina(text),
  public.admin_cancelar_fila(), public.admin_decidir_sugestao(uuid, text, boolean) to authenticated;
