-- =====================================================================
-- Butigás · 41 · Travas contra pedidos em massa (antes da verificação anti-robô)
-- 1) Limite por IP: endereços novos e pedidos por hora vindos da mesma internet.
--    O IP fica embaralhado (sem como voltar ao número) e é apagado depois de 1 dia.
-- 2) Disjuntor geral: pedidos demais no sistema num minuto são recusados por instantes.
-- 3) Botão de emergência do admin: pausar novos pedidos (os em andamento seguem).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create table if not exists public.limites_ip (
  id        bigint generated always as identity primary key,
  chave     text not null,  -- md5 do IP com um tempero; não guarda o IP
  acao      text not null,
  criado_em timestamptz not null default now()
);
create index if not exists limites_ip_idx on public.limites_ip (chave, acao, criado_em desc);
alter table public.limites_ip enable row level security;
revoke all on public.limites_ip from anon, authenticated;

insert into public.config (chave, valor, descricao) values
  ('max_pedidos_hora_ip', '10', 'Pedidos por hora vindos da mesma internet (IP)'),
  ('max_enderecos_hora_ip', '5', 'Endereços novos pelo site por hora vindos da mesma internet (IP)'),
  ('max_pedidos_minuto', '120', 'Pedidos novos por minuto no sistema inteiro; acima disso, recusa por instantes'),
  ('pedidos_pausados', 'nao', 'sim: ninguém faz pedido novo (emergência); os em andamento seguem')
on conflict (chave) do nothing;

-- IP de quem chamou (o Supabase passa os cabeçalhos da requisição); nulo fora da internet
create or replace function public._ip_da_chamada()
returns text language sql stable as $$
  -- Cabeçalhos vazios ou ausentes (chamada interna, rotina do banco): sem IP
  with h as (select case when coalesce(current_setting('request.headers', true), '') ~ '^\s*\{'
                         then current_setting('request.headers', true)::json end as j)
  select nullif(trim(coalesce(j ->> 'cf-connecting-ip', split_part(j ->> 'x-forwarded-for', ',', 1))), '') from h
$$;

-- Conta a ação deste IP na janela e recusa acima do máximo. Sem IP (chamada interna), não limita.
create or replace function public._limitar_ip(p_acao text, p_max int, p_janela interval)
returns void language plpgsql security definer set search_path = public as $$
declare v_ip text := public._ip_da_chamada(); v_chave text;
begin
  if v_ip is null then return; end if;
  v_chave := md5('butigas:' || v_ip);
  if (select count(*) from limites_ip where chave = v_chave and acao = p_acao and criado_em > now() - p_janela) >= p_max then
    raise exception 'muitas_tentativas';
  end if;
  insert into limites_ip (chave, acao) values (v_chave, p_acao);
end $$;

-- Botão de emergência (admin)
create or replace function public.admin_pausar_pedidos(p_pausar boolean)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  insert into config (chave, valor, descricao) values ('pedidos_pausados', case when p_pausar then 'sim' else 'nao' end, 'sim: ninguém faz pedido novo (emergência)')
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = now();
  return json_build_object('ok', true, 'pausado', coalesce(p_pausar, false));
end $$;

create or replace function public.admin_pedidos_pausados()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() and cfg_txt('pedidos_pausados', 'nao') = 'sim'
$$;

create or replace function public.criar_pedido(p_tag_codigo text, p_itens jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  t tags;
  r record;
  v_qtd_hora int;
  v_id uuid;
  v_ate timestamptz;
  v_raio numeric;
  v_itens jsonb;
  v_total int;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  v_itens := public._conferir_itens(p_itens);
  select sum((i ->> 'quantidade')::int) into v_total from jsonb_array_elements(v_itens) i;

  -- Lock na tag: serializa pedidos simultâneos da mesma casa
  select * into t from tags where codigo = upper(trim(p_tag_codigo)) for update;
  if not found then raise exception 'tag_inexistente'; end if;
  if t.status = 'bloqueada' then raise exception 'tag_bloqueada'; end if;
  if t.status <> 'ativa' then raise exception 'tag_nao_ativada'; end if;
  if t.user_id is distinct from v_uid then raise exception 'aparelho_nao_verificado'; end if;

  -- Fecha pedidos parados desta tag antes de checar o "em aberto"
  for r in select id from pedidos where tag_id = t.id and status = 'aguardando_ofertas' loop
    perform public._expirar_pedido(r.id);
  end loop;

  if exists (select 1 from pedidos where tag_id = t.id
              and status in ('aguardando_ofertas','oferta_escolhida','em_rota')) then
    raise exception 'pedido_em_aberto';
  end if;

  select count(*) into v_qtd_hora from pedidos
   where tag_id = t.id and criado_em > now() - interval '1 hour';
  if v_qtd_hora >= cfg_num('max_pedidos_hora_tag', 4) then
    raise exception 'muitos_pedidos';
  end if;
  -- Travas contra robôs: botão de emergência, disjuntor geral e limite por IP
  if cfg_txt('pedidos_pausados', 'nao') = 'sim' then raise exception 'pedidos_pausados'; end if;
  if (select count(*) from pedidos where criado_em > now() - interval '1 minute') >= cfg_num('max_pedidos_minuto', 120) then
    raise exception 'sistema_ocupado';
  end if;
  perform public._limitar_ip('pedido', cfg_num('max_pedidos_hora_ip', 10)::int, interval '1 hour');

  v_ate := now() + make_interval(mins => cfg_num('janela_ofertas_min', 3)::int);
  -- Começa no anel do depósito apto mais próximo (sem esperar anéis vazios); sem nenhum, no primeiro anel
  v_raio := coalesce(public._anel_de(public._apto_mais_proximo(t.lat, t.lng, v_itens, 0)), (public._raios_busca())[1]);
  insert into pedidos (tag_id, quantidade, itens, bairro, municipio, lat, lng, ofertas_ate, raio_km, raio_atualizado_em)
  values (t.id, v_total, v_itens, t.bairro, t.municipio, t.lat, t.lng, v_ate, v_raio, now())
  returning id into v_id;

  -- Primeiro anel: as revendas mais próximas, até o primeiro raio
  insert into pedidos_feed (pedido_id, raio_de, raio_ate) values (v_id, 0, v_raio);

  return json_build_object('pedido_id', v_id, 'ofertas_ate', v_ate, 'raio_km', v_raio);
end $$;

create or replace function public.pedir_pelo_site()
returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_cod text;
  v_n int;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  if exists (select 1 from tags where user_id = v_uid and status = 'bloqueada') then
    raise exception 'tag_bloqueada';
  end if;

  -- Endereço já ativo neste aparelho: usa o mais recente
  select codigo into v_cod from tags
   where user_id = v_uid and status = 'ativa'
   order by ativada_em desc nulls last limit 1;
  if v_cod is not null then return json_build_object('codigo', v_cod, 'novo', false); end if;

  -- Começou o cadastro e não terminou: continua do mesmo
  select codigo into v_cod from tags
   where criada_por = v_uid and status = 'livre' and origem = 'site'
   order by criado_em desc limit 1;
  if v_cod is not null then return json_build_object('codigo', v_cod, 'novo', false); end if;

  select count(*) into v_n from tags where criada_por = v_uid and criado_em > now() - interval '1 day';
  if v_n >= 3 then raise exception 'muitas_tentativas'; end if;
  -- Endereços novos pela mesma internet: no máximo alguns por hora (robô criando contas)
  perform public._limitar_ip('endereco', cfg_num('max_enderecos_hora_ip', 5)::int, interval '1 hour');

  loop
    v_cod := public._codigo_tag();
    begin
      insert into tags (codigo, origem, criada_por, lote) values (v_cod, 'site', v_uid, 'site');
      exit;
    exception when unique_violation then
      -- colisão rara: tenta outro código
    end;
  end loop;
  return json_build_object('codigo', v_cod, 'novo', true);
end $$;

create or replace function public._limpar_dados_antigos()
returns json language plpgsql security definer set search_path = public as $$
declare v_ent int; v_canc int; v_tags int := 0; t record;
begin
  perform set_config('butigas.silencio', 'on', true); -- limpeza em lote: sem aviso de tempo real por pedido
  v_ent := public._anonimizar_pedidos(array(
    select id from pedidos where status = 'entregue' and entregue_em < now() - interval '90 days'));
  v_canc := public._anonimizar_pedidos(array(
    select id from pedidos where status in ('cancelado', 'expirado')
       and coalesce(cancelado_em, ofertas_ate, criado_em) < now() - interval '30 days'));
  -- Endereço de quem não pede há 12 meses (bloqueados ficam como estão, para o bloqueio valer)
  for t in
    select tg.id from tags tg
     where tg.status <> 'bloqueada'
       and (tg.nome_cliente is not null or tg.logradouro is not null or tg.lat is not null)
       and coalesce((select max(p.criado_em) from pedidos p where p.tag_id = tg.id), tg.ativada_em, tg.criado_em)
           < now() - interval '12 months'
       and not exists (select 1 from pedidos p where p.tag_id = tg.id
                        and p.status in ('aguardando_ofertas', 'oferta_escolhida', 'em_rota'))
  loop
    perform public._apagar_endereco_tag(t.id);
    v_tags := v_tags + 1;
  end loop;
  delete from limites_ip where criado_em < now() - interval '1 day';
  return json_build_object('pedidos_entregues', v_ent, 'pedidos_encerrados', v_canc, 'enderecos', v_tags);
end $$;

revoke execute on function public._ip_da_chamada(), public._limitar_ip(text, int, interval),
  public.admin_pausar_pedidos(boolean), public.admin_pedidos_pausados() from public, anon, authenticated;
grant execute on function public.admin_pausar_pedidos(boolean), public.admin_pedidos_pausados() to authenticated;
