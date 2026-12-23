-- =====================================================================
-- Butigás · 49 · Ofertas automáticas e aceite em 1 minuto
-- 1) O app monta as ofertas sozinho, na hora: até 3 depósitos por vez, com os selos
--    "mais barato", "mais perto" e "mais rápido". O preço é o valor que o dono cadastrou
--    em Botijões; o tempo é estimado pelo app (o depósito não informa mais tempo).
-- 2) O cliente sempre escolhe. O depósito escolhido é avisado (entregadores; sem entregador,
--    dono e atendentes) e tem 1 minuto para aceitar. Quem aceitar primeiro fica com a entrega.
-- 3) Sem aceite no prazo, ou com recusa, o cliente recebe 3 novas opções, sem os depósitos
--    que não aceitaram, e escolhe de novo.
-- 4) Tempo estimado = parte fixa + minutos por km (aprendidos com as entregas da região) ×
--    fator do depósito (aprendido com as entregas dele). Conta do aceite até a entrega.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
insert into public.config (chave, valor, descricao) values
  ('prazo_aceite_seg', '60', 'Segundos que o depósito escolhido tem para aceitar o pedido'),
  ('ofertas_por_vez', '3', 'Quantas opções o app mostra ao cliente de cada vez'),
  ('tempo_fixo_min', '12', 'Tempo estimado: parte fixa (aceitar, carregar, entregar na porta), até a região ter entregas suficientes'),
  ('min_por_km', '4', 'Tempo estimado: minutos por km, até a região ter entregas suficientes'),
  ('entregas_para_modelo_regiao', '20', 'Entregas da região para o app usar o tempo aprendido no lugar do inicial'),
  ('entregas_para_fator_proprio', '10', 'Entregas do depósito para ele ganhar o próprio ajuste de tempo')
on conflict (chave) do nothing;
update public.config set descricao = 'Minutos que o app continua procurando depósito quando nenhum está disponível'
 where chave = 'janela_ofertas_min';
update public.config set descricao = 'Minutos que o cliente tem para escolher uma das opções'
 where chave = 'escolha_ofertas_min';

-- ---------------------------------------------------------------------
-- Estrutura
-- ---------------------------------------------------------------------
alter table public.ofertas add column if not exists selos text[];
alter table public.ofertas add column if not exists tempo_de_min int;
alter table public.ofertas add column if not exists km numeric(6,1);
alter table public.ofertas add column if not exists escolhida_em timestamptz;
alter table public.ofertas add column if not exists aceite_ate timestamptz;
alter table public.ofertas add column if not exists motivo text;
alter table public.pedidos add column if not exists distancia_km numeric(6,1);

alter table public.ofertas drop constraint if exists ofertas_status_check;
alter table public.ofertas add constraint ofertas_status_check
  check (status in ('pendente','aguardando_aceite','aceita','recusada','expirada','nao_aceita'));

-- Um pedido só espera o aceite de um depósito por vez
create unique index if not exists ofertas_um_aguardando_idx on public.ofertas (pedido_id) where status = 'aguardando_aceite';
create index if not exists ofertas_aguardando_revenda_idx on public.ofertas (revenda_id, aceite_ate) where status = 'aguardando_aceite';
create index if not exists ofertas_revenda_escolhidas_idx on public.ofertas (revenda_id, escolhida_em desc) where escolhida_em is not null;

-- ---------------------------------------------------------------------
-- Preço do pedido inteiro com os valores do depósito (nulo se faltar o valor de algum item)
-- ---------------------------------------------------------------------
create or replace function public._preco_pedido(p_precos jsonb, p_itens jsonb)
returns numeric language sql immutable as $$
  select case when bool_and(nullif(p_precos -> (i ->> 'tipo') ->> 'valor', '') is not null)
              then round(sum((p_precos -> (i ->> 'tipo') ->> 'valor')::numeric * (i ->> 'quantidade')::int), 2) end
    from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) i
$$;

-- ---------------------------------------------------------------------
-- Tempo estimado que aprende
-- ---------------------------------------------------------------------
-- Modelo da região: minutos = fixo + por_km × km, das entregas dos últimos 90 dias.
-- Sem entregas suficientes (ou com números fora do razoável), usa os valores iniciais do config.
create or replace function public._modelo_tempo(p_regiao text)
returns table (fixo numeric, por_km numeric, amostra int)
language sql stable security definer set search_path = public as $$
  with e as (
    select extract(epoch from (p.entregue_em - p.aceito_em)) / 60.0 as minutos, p.distancia_km::float8 as km
      from pedidos p join revendas r on r.id = p.revenda_id
     where p.status = 'entregue' and p.aceito_em is not null and p.entregue_em is not null
       and p.distancia_km is not null and r.regiao is not distinct from p_regiao
       and p.entregue_em > now() - interval '90 days'
       and p.entregue_em - p.aceito_em between interval '2 minutes' and interval '4 hours'
     order by p.entregue_em desc
     limit 500
  ), m as (
    select count(*)::int as n, regr_intercept(minutos, km) as a, regr_slope(minutos, km) as b from e
  )
  select case when ok then round(m.a::numeric, 2) else cfg_num('tempo_fixo_min', 12) end,
         case when ok then round(m.b::numeric, 2) else cfg_num('min_por_km', 4) end,
         m.n
    from m cross join lateral (select m.n >= greatest(cfg_num('entregas_para_modelo_regiao', 20), 5)
                                       and m.a between 2 and 60 and m.b between 0.5 and 15 as ok) x
$$;

-- Fator do depósito: mediana de (tempo real ÷ tempo do modelo) nas últimas 30 entregas dele.
-- Até ter entregas suficientes, fator 1 (igual à média da região). Limitado entre 0,5 e 2.
create or replace function public._fator_revenda(p_revenda_id uuid, p_fixo numeric, p_por_km numeric)
returns numeric language sql stable security definer set search_path = public as $$
  with e as (
    select (extract(epoch from (p.entregue_em - p.aceito_em)) / 60.0)
             / greatest(p_fixo + p_por_km * p.distancia_km, 1) as razao
      from pedidos p
     where p.revenda_id = p_revenda_id and p.status = 'entregue'
       and p.aceito_em is not null and p.entregue_em is not null and p.distancia_km is not null
       and p.entregue_em - p.aceito_em between interval '2 minutes' and interval '4 hours'
     order by p.entregue_em desc
     limit 30
  )
  select case when count(*) >= greatest(cfg_num('entregas_para_fator_proprio', 10), 1)
              then least(greatest(round((percentile_cont(0.5) within group (order by razao))::numeric, 2), 0.5), 2)
              else 1 end
    from e
$$;

-- Estimativa em minutos para o depósito entregar a p_km. Com todos os entregadores ocupados
-- (ou o dono sozinho já em entrega), soma meia entrega típica de folga.
create or replace function public._tempo_previsto(p_revenda_id uuid, p_regiao text, p_km numeric)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare v_fixo numeric; v_km numeric; v_fator numeric; v_ocupadas int; v_entregadores int; v_min numeric;
begin
  select fixo, por_km into v_fixo, v_km from public._modelo_tempo(p_regiao);
  v_fator := public._fator_revenda(p_revenda_id, v_fixo, v_km);
  v_min := (v_fixo + v_km * coalesce(p_km, 0)) * v_fator;
  select count(*) into v_ocupadas from pedidos where revenda_id = p_revenda_id and status in ('oferta_escolhida','em_rota');
  select count(*) into v_entregadores from revenda_membros where revenda_id = p_revenda_id and ativo and papel = 'entregador';
  if v_ocupadas >= greatest(v_entregadores, 1) then
    v_min := v_min + (v_fixo + v_km * 3) * v_fator * 0.5;
  end if;
  return v_min;
end $$;

-- Faixa mostrada ao cliente: "de" (arredondado para baixo) e "até" (o prazo prometido, com folga)
create or replace function public._faixa_tempo(p_min numeric)
returns int[] language sql immutable as $$
  select array[greatest(5, (floor(p_min * 0.9 / 5) * 5)::int),
               least(240, greatest(10, (ceil(p_min * 1.2 / 5) * 5)::int))]
$$;

-- Taxa de aceite do depósito nos últimos 30 dias (quantas das vezes em que foi escolhido ele aceitou)
create or replace function public._taxa_aceite(p_revenda_id uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select case when count(*) = 0 then 1
              else round(count(*) filter (where status = 'aceita')::numeric / count(*), 2) end
    from ofertas
   where revenda_id = p_revenda_id and escolhida_em > now() - interval '30 days'
     and status in ('aceita','nao_aceita')
$$;

-- ---------------------------------------------------------------------
-- Montar as opções do pedido
-- ---------------------------------------------------------------------
-- Entram os depósitos ativos, sem bloqueio, com documentos (atendendo), abertos agora, que vendem
-- tudo do pedido, têm o valor de todos os itens, entregam até o cliente e não estão lotados.
-- Os que já não aceitaram este pedido ficam de fora. Cada critério dá o selo ao melhor; um depósito
-- que vence dois critérios aparece uma vez com os dois selos, e a vaga vai para o próximo.
create or replace function public._gerar_ofertas(p_pedido_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_lat double precision;
  v_lng double precision;
  v_max_pend int := cfg_num('max_pendentes_revenda', 5)::int;
  v_n int := least(greatest(cfg_num('ofertas_por_vez', 3)::int, 1), 5);
  v_dados jsonb;
  v_barato uuid[];
  v_perto uuid[];
  v_rapido uuid[];
  v_slots uuid[] := '{}';
  v_selos jsonb := '{}'::jsonb;
  v_crit text;
  v_lista uuid[];
  v_id uuid;
  i int;
  c jsonb;
  v_faixa int[];
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return 0; end if;
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'aguardando_aceite') then return 0; end if;
  select coalesce(p.lat, t.lat), coalesce(p.lng, t.lng) into v_lat, v_lng from tags t where t.id = p.tag_id;

  -- As opções antigas que ninguém escolheu saem; as novas são calculadas de novo
  delete from ofertas where pedido_id = p.id and status = 'pendente';

  with perto as materialized (
    select r.id, r.regiao, r.precos, r.tipos_botijao, r.horarios, d.km
      from revendas r
      cross join lateral (select public.distancia_km(r.lat, r.lng, v_lat, v_lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and abs(r.lat - v_lat) <= r.raio_km / 111.0
       and d.km <= r.raio_km
       and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.revenda_id = r.id)
     order by d.km
     limit 40
  ), aptos as (
    select a.id, a.km, public._preco_pedido(a.precos, p.itens) as valor,
           public._tempo_previsto(a.id, a.regiao, a.km::numeric) as minutos,
           public._taxa_aceite(a.id) as taxa, random() as sorte
      from perto a
     where public._vende_tudo(a.tipos_botijao, p.itens) and public._no_horario(a.horarios)
       and public._preco_pedido(a.precos, p.itens) is not null
       and public._pendentes_revenda(a.id) < v_max_pend
  )
  select jsonb_object_agg(id, jsonb_build_object('km', round(km::numeric, 1), 'valor', valor, 'minutos', minutos)),
         array_agg(id order by valor, taxa desc, km, sorte),
         array_agg(id order by km, taxa desc, valor, sorte),
         array_agg(id order by minutos, taxa desc, valor, sorte)
    into v_dados, v_barato, v_perto, v_rapido
    from aptos;

  if v_dados is null then return 0; end if;

  -- O melhor de cada critério ganha o selo
  foreach v_crit in array array['mais_barato','mais_perto','mais_rapido'] loop
    v_lista := case v_crit when 'mais_barato' then v_barato when 'mais_perto' then v_perto else v_rapido end;
    v_id := v_lista[1];
    v_selos := jsonb_set(v_selos, array[v_id::text], coalesce(v_selos -> v_id::text, '[]'::jsonb) || to_jsonb(v_crit));
    if not v_id = any (v_slots) and cardinality(v_slots) < v_n then v_slots := v_slots || v_id; end if;
  end loop;
  -- Vagas que sobraram: os próximos de cada critério, alternando
  i := 2;
  while cardinality(v_slots) < v_n and i <= cardinality(v_barato) loop
    foreach v_lista slice 1 in array array[v_barato, v_perto, v_rapido] loop
      if cardinality(v_slots) < v_n and not v_lista[i] = any (v_slots) then v_slots := v_slots || v_lista[i]; end if;
    end loop;
    i := i + 1;
  end loop;

  foreach v_id in array v_slots loop
    c := v_dados -> v_id::text;
    v_faixa := public._faixa_tempo((c ->> 'minutos')::numeric);
    insert into ofertas (pedido_id, revenda_id, valor, tempo_estimado_min, tempo_de_min, km, selos)
    values (p.id, v_id, (c ->> 'valor')::numeric, v_faixa[2], v_faixa[1], (c ->> 'km')::numeric,
            array(select jsonb_array_elements_text(coalesce(v_selos -> v_id::text, '[]'::jsonb))));
  end loop;
  return cardinality(v_slots);
end $$;

-- O entregador está com uma entrega ainda não finalizada? (só pega outra depois de terminar)
create or replace function public._entregador_ocupado(p_membro_id uuid, p_exceto uuid default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from pedidos
                  where entregador_membro_id = p_membro_id and status in ('oferta_escolhida','em_rota')
                    and id is distinct from p_exceto)
$$;

-- Membros avisados quando o depósito é escolhido: os entregadores livres; sem nenhum livre, dono e atendentes
create or replace function public._avisar_escolha(p_revenda_id uuid, p_titulo text, p_corpo text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from revenda_membros m where m.revenda_id = p_revenda_id and m.ativo and m.papel = 'entregador'
              and not public._entregador_ocupado(m.id)) then
    insert into notificacoes (user_id, tipo, titulo, corpo, link)
    select m.user_id, 'pedido_para_aceitar', p_titulo, p_corpo, '/empresa'
      from revenda_membros m
     where m.revenda_id = p_revenda_id and m.ativo and m.papel = 'entregador' and not public._entregador_ocupado(m.id);
  else
    perform public._notificar_revenda(p_revenda_id, array['dono','atendente'], 'pedido_para_aceitar', p_titulo, p_corpo, '/empresa');
  end if;
end $$;

-- Nova rodada de opções depois que o depósito escolhido não aceitou
create or replace function public._nova_rodada(p_pedido_id uuid, p_revenda_nome text)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int; v_user uuid; v_cod text;
begin
  update pedidos set ofertas_ate = greatest(ofertas_ate, now() + make_interval(mins => cfg_num('janela_ofertas_min', 3)::int))
   where id = p_pedido_id and status = 'aguardando_ofertas';
  v_n := public._gerar_ofertas(p_pedido_id);
  select t.user_id, t.codigo into v_user, v_cod from pedidos p join tags t on t.id = p.tag_id where p.id = p_pedido_id;
  perform public._notificar(v_user, 'nao_aceito',
    coalesce(p_revenda_nome, 'O depósito') || ' não pôde atender agora',
    case when v_n > 0 then 'Escolha outra opção para o seu pedido.'
         else 'Estamos procurando outro depósito disponível para você.' end,
    '/t/' || v_cod);
  return v_n;
end $$;

-- O depósito escolhido não aceitou a tempo: perde a vez e o cliente recebe novas opções
create or replace function public._vencer_aceite(p_pedido_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare o ofertas; v_nome text; v_bairro text;
begin
  if not exists (select 1 from ofertas where pedido_id = p_pedido_id and status = 'aguardando_aceite' and aceite_ate < now()) then
    return false;
  end if;
  -- Mesma ordem do aceite (pedido e depois oferta): o cron e o toque em "Aceitar" não se travam
  perform 1 from pedidos where id = p_pedido_id for update;
  select * into o from ofertas
   where pedido_id = p_pedido_id and status = 'aguardando_aceite' and aceite_ate < now()
   for update skip locked;
  if not found then return false; end if;
  update ofertas set status = 'nao_aceita', motivo = 'tempo_esgotado' where id = o.id;
  select r.nome, p.bairro into v_nome, v_bairro from revendas r, pedidos p where r.id = o.revenda_id and p.id = o.pedido_id;
  perform public._notificar_revenda(o.revenda_id, array['dono','atendente','entregador'], 'aceite_perdido',
    'Pedido perdido: o tempo para aceitar acabou',
    'Pedido em ' || coalesce(v_bairro, 'bairro não informado') || ' passou para outro depósito.', '/empresa');
  perform public._nova_rodada(p_pedido_id, v_nome);
  return true;
end $$;

-- ---------------------------------------------------------------------
-- Expiração (cron de minuto em minuto e sob demanda)
-- ---------------------------------------------------------------------
-- A busca por anéis acabou: as opções saem na hora, de todos os depósitos que entregam até o cliente
create or replace function public._expandir_raio(p_pedido_id uuid)
returns boolean language sql security definer set search_path = public as $$ select false $$;

create or replace function public._expirar_pedido(p_pedido_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_escolha interval := make_interval(mins => cfg_num('escolha_ofertas_min', 10)::int);
  v_id uuid;
begin
  perform public._vencer_aceite(p_pedido_id);
  update pedidos p
     set status = 'expirado', cancelado_em = now(), cancelado_por = 'sistema',
         motivo_cancelamento = 'sem_escolha_no_prazo'
   where p.id = p_pedido_id
     and p.status = 'aguardando_ofertas'
     and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.status = 'aguardando_aceite')
     and (now() > p.ofertas_ate + v_escolha
          or (now() > p.ofertas_ate
              and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.status = 'pendente')))
  returning p.id into v_id;

  if v_id is null then return false; end if;
  update ofertas set status = 'expirada' where pedido_id = v_id and status = 'pendente';
  return true;
end $$;

create or replace function public._expirar_pedidos()
returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  -- Aceites vencidos: o cliente recebe novas opções
  for r in select distinct pedido_id from ofertas where status = 'aguardando_aceite' and aceite_ate < now() loop
    perform public._vencer_aceite(r.pedido_id);
  end loop;
  -- Sem nenhuma opção ainda: tenta de novo (pode ter aberto ou liberado um depósito)
  for r in select p.id from pedidos p
            where p.status = 'aguardando_ofertas' and p.ofertas_ate > now()
              and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.status in ('pendente','aguardando_aceite')) loop
    perform public._gerar_ofertas(r.id);
  end loop;
  for r in select id from pedidos where status = 'aguardando_ofertas' and ofertas_ate < now() loop
    if public._expirar_pedido(r.id) then n := n + 1; end if;
  end loop;
  delete from notificacoes where tipo in ('pedido_novo','pedido_para_aceitar') and criado_em < now() - interval '30 minutes';
  return n;
end $$;

-- ---------------------------------------------------------------------
-- Cliente: criar o pedido (já com as opções)
-- ---------------------------------------------------------------------
create or replace function public.criar_pedido(p_tag_codigo text, p_itens jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  t tags;
  r record;
  v_qtd_hora int;
  v_id uuid;
  v_ate timestamptz;
  v_itens jsonb;
  v_total int;
  v_cel text;
  v_n int;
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
  -- Primeiro pedido: o celular precisa estar confirmado por SMS
  if public._precisa_celular(v_uid) then raise exception 'celular_nao_verificado'; end if;
  select telefone into v_cel from celulares_cliente where user_id = v_uid;
  if v_cel is not null and t.telefone_cliente is distinct from v_cel then
    update tags set telefone_cliente = v_cel where id = t.id;
  end if;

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

  -- ofertas_ate: até quando o app continua procurando depósito se nenhum estiver disponível agora
  v_ate := now() + make_interval(mins => cfg_num('janela_ofertas_min', 3)::int);
  insert into pedidos (tag_id, quantidade, itens, bairro, municipio, lat, lng, ofertas_ate, raio_km, raio_atualizado_em)
  values (t.id, v_total, v_itens, t.bairro, t.municipio, t.lat, t.lng, v_ate,
          least(greatest(cfg_num('raio_maximo_busca_km', 100), 1), 100), now())
  returning id into v_id;

  v_n := public._gerar_ofertas(v_id);
  return json_build_object('pedido_id', v_id, 'ofertas_ate', v_ate, 'opcoes', v_n);
end $$;

-- ---------------------------------------------------------------------
-- Cliente: escolher uma opção (o depósito tem 1 minuto para aceitar)
-- ---------------------------------------------------------------------
create or replace function public.aceitar_oferta(p_oferta_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_rev_id uuid;
  v_ped_id uuid;
  r revendas;
  p pedidos;
  o ofertas;
  v_dono uuid;
  v_escolha interval := make_interval(mins => cfg_num('escolha_ofertas_min', 10)::int);
  v_ate timestamptz;
  v_erro text;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;

  select revenda_id, pedido_id into v_rev_id, v_ped_id from ofertas where id = p_oferta_id;
  if v_rev_id is null then raise exception 'oferta_inexistente'; end if;
  select t.user_id into v_dono from pedidos pp join tags t on t.id = pp.tag_id where pp.id = v_ped_id;
  if v_dono is distinct from v_uid then raise exception 'oferta_inexistente'; end if;

  select * into r from revendas where id = v_rev_id;
  select * into p from pedidos  where id = v_ped_id for update;
  select * into o from ofertas  where id = p_oferta_id for update;

  perform public._vencer_aceite(p.id);
  select * into p from pedidos where id = v_ped_id;
  if p.status <> 'aguardando_ofertas' or now() > p.ofertas_ate + v_escolha then
    return json_build_object('ok', false, 'erro', 'pedido_indisponivel');
  end if;
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'aguardando_aceite') then
    return json_build_object('ok', false, 'erro', 'aguardando_aceite');
  end if;
  select * into o from ofertas where id = p_oferta_id;
  if o.status <> 'pendente' then return json_build_object('ok', false, 'erro', 'oferta_indisponivel'); end if;

  -- O depósito ainda pode atender? Se não, sai das opções (e, sem nenhuma, o app monta outras)
  v_erro := case
    when not r.ativa or r.bloqueada_financeiro or not r.atendendo or not public._no_horario(r.horarios) then 'revenda_indisponivel'
    when public._pendentes_revenda(r.id) >= cfg_num('max_pendentes_revenda', 5) then 'revenda_lotada' end;
  if v_erro is not null then
    update ofertas set status = 'nao_aceita', motivo = v_erro where id = o.id;
    if not exists (select 1 from ofertas where pedido_id = p.id and status = 'pendente') then
      perform public._gerar_ofertas(p.id);
    end if;
    return json_build_object('ok', false, 'erro', v_erro);
  end if;

  v_ate := now() + make_interval(secs => greatest(cfg_num('prazo_aceite_seg', 60)::int, 15));
  update ofertas set status = 'aguardando_aceite', escolhida_em = now(), aceite_ate = v_ate where id = o.id;

  perform public._avisar_escolha(r.id, 'Novo pedido para você! Aceite em até 1 min',
    public._botijoes(p.itens, p.quantidade) || ' em ' || coalesce(p.bairro, 'bairro não informado') || ' · '
      || replace(coalesce(o.km, 0)::text, '.', ',') || ' km · ' || public._moeda(o.valor) || '.');

  return json_build_object('ok', true, 'pedido_id', p.id, 'aceite_ate', v_ate, 'servidor_agora', now());
end $$;

-- ---------------------------------------------------------------------
-- Depósito: aceitar ou recusar o pedido em que foi escolhido
-- ---------------------------------------------------------------------
create or replace function public.aceitar_pedido(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  m revenda_membros;
  r revendas;
  p pedidos;
  o ofertas;
  v_codigo text;
  v_token text;
begin
  m := public._exigir_membro();
  -- O depósito primeiro: dois aceites dele ao mesmo tempo (pedidos diferentes) passam um de cada vez
  -- (no key update: não bloqueia as opções novas que outras rotinas criam para este depósito)
  select * into r from revendas where id = m.revenda_id for no key update;
  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;

  select * into o from ofertas
   where pedido_id = p.id and revenda_id = r.id and status = 'aguardando_aceite' for update;
  if not found then
    if p.revenda_id = r.id and p.status in ('oferta_escolhida','em_rota','entregue') then
      return json_build_object('ok', false, 'erro', 'ja_aceito');
    end if;
    return json_build_object('ok', false, 'erro', 'pedido_indisponivel');
  end if;
  -- 5 segundos de tolerância para o toque que saiu no último instante
  if now() > o.aceite_ate + interval '5 seconds' then
    perform public._vencer_aceite(p.id);
    return json_build_object('ok', false, 'erro', 'prazo_aceite_encerrado');
  end if;
  -- Entregador com entrega em andamento só aceita outra depois de finalizar (o pedido continua esperando os outros)
  if m.papel = 'entregador' and public._entregador_ocupado(m.id) then
    return json_build_object('ok', false, 'erro', 'entrega_em_andamento');
  end if;
  if r.bloqueada_financeiro or not r.ativa then
    update ofertas set status = 'nao_aceita', motivo = 'revenda_indisponivel' where id = o.id;
    perform public._nova_rodada(p.id, r.nome);
    return json_build_object('ok', false, 'erro', 'bloqueada_financeiro');
  end if;
  if public._pendentes_revenda(r.id) >= cfg_num('max_pendentes_revenda', 5) then
    update ofertas set status = 'nao_aceita', motivo = 'revenda_lotada' where id = o.id;
    perform public._nova_rodada(p.id, r.nome);
    return json_build_object('ok', false, 'erro', 'limite_pendentes');
  end if;

  v_codigo := public._codigo_4_digitos();
  v_token  := public._token_hex();
  update pedidos set
    status = 'oferta_escolhida',
    revenda_id = r.id,
    oferta_id = o.id,
    valor = o.valor,
    tempo_prometido_min = o.tempo_estimado_min,
    distancia_km = o.km,
    codigo_entrega = v_codigo,
    token_acompanhamento = v_token,
    token_entregador = public._token_hex(),
    aceito_em = now(),
    -- Quem aceitou sendo entregador já fica com a entrega
    entregador_membro_id = case when m.papel = 'entregador' then m.id end,
    entregador_aceitou_em = case when m.papel = 'entregador' then now() end
  where id = p.id;

  update ofertas set status = 'aceita' where id = o.id;
  update ofertas set status = 'recusada' where pedido_id = p.id and id <> o.id and status = 'pendente';

  return json_build_object('ok', true, 'pedido_id', p.id);
end $$;

create or replace function public.recusar_pedido(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; o ofertas; v_nome text;
begin
  m := public._exigir_membro();
  select * into o from ofertas
   where pedido_id = p_pedido_id and revenda_id = m.revenda_id and status = 'aguardando_aceite' for update;
  if not found then return json_build_object('ok', false, 'erro', 'pedido_indisponivel'); end if;
  update ofertas set status = 'nao_aceita', motivo = 'recusou' where id = o.id;
  select nome into v_nome from revendas where id = m.revenda_id;
  perform public._nova_rodada(p_pedido_id, v_nome);
  return json_build_object('ok', true);
end $$;

-- Entregador pega uma entrega já aceita: só sem outra em andamento
create or replace function public.aceitar_entrega(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro(array['entregador']);
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.revenda_id is distinct from m.revenda_id then raise exception 'pedido_inexistente'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
  if p.entregador_membro_id is not null and p.entregador_membro_id <> m.id then raise exception 'entrega_de_outro'; end if;
  if public._entregador_ocupado(m.id, p.id) then raise exception 'entrega_em_andamento'; end if;
  update pedidos set entregador_membro_id = m.id, entregador_aceitou_em = coalesce(entregador_aceitou_em, now())
   where id = p.id;
  return json_build_object('ok', true);
end $$;

-- Dono ou atendente passa a entrega a um entregador: só a quem não está com outra em andamento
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
  if p_membro_id is not null and public._entregador_ocupado(p_membro_id, p.id) then raise exception 'entregador_ocupado'; end if;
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

-- Pedidos esperando o aceite deste depósito (a tela "Pedidos para aceitar")
drop function if exists public.pedidos_para_aceitar(); -- a versão mais nova devolve mais colunas
create or replace function public.pedidos_para_aceitar()
returns table (pedido_id uuid, oferta_id uuid, bairro text, municipio text, distancia_km numeric, quantidade int, itens jsonb,
               valor numeric, tempo_de_min int, tempo_ate_min int, aceite_ate timestamptz, segundos_restantes int,
               servidor_agora timestamptz, pode_aceitar boolean, motivo text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros; x record; v_ocupado boolean;
begin
  m := public._exigir_membro();
  v_ocupado := m.papel = 'entregador' and public._entregador_ocupado(m.id);
  for x in select o.pedido_id from ofertas o
            where o.revenda_id = m.revenda_id and o.status = 'aguardando_aceite' and o.aceite_ate + interval '5 seconds' < now() loop
    perform public._vencer_aceite(x.pedido_id);
  end loop;
  return query
  select p.id, o.id, p.bairro, p.municipio, o.km, p.quantidade, p.itens, o.valor, o.tempo_de_min, o.tempo_estimado_min,
         o.aceite_ate, greatest(0, extract(epoch from (o.aceite_ate - now())))::int, now(),
         not v_ocupado, case when v_ocupado then 'entrega_em_andamento' end
    from ofertas o
    join pedidos p on p.id = o.pedido_id
   where o.revenda_id = m.revenda_id and o.status = 'aguardando_aceite' and p.status = 'aguardando_ofertas'
   order by o.aceite_ate;
end $$;

-- A oferta manual saiu: o preço vem de Botijões e o tempo é calculado pelo app
create or replace function public.enviar_oferta(p_pedido_id uuid, p_valor numeric, p_tempo_min int)
returns json language plpgsql security definer set search_path = public as $$
begin
  raise exception 'ofertas_automaticas';
end $$;

-- Lista antiga da tela de ofertas: os pedidos agora chegam pela "Pedidos para aceitar"
create or replace function public.pedidos_disponiveis()
returns table (pedido_id uuid, bairro text, municipio text, distancia_km numeric, quantidade int,
               criado_em timestamptz, ofertas_ate timestamptz, segundos_restantes int, total_ofertas int,
               minha_oferta_valor numeric, minha_oferta_tempo int, minha_oferta_status text,
               pode_ofertar boolean, motivo text, itens jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_membro();
  return;
end $$;

-- ---------------------------------------------------------------------
-- Cliente: opções e situação do pedido
-- ---------------------------------------------------------------------
create or replace function public.ofertas_do_pedido(p_pedido_id uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare v json;
begin
  if not public._sou_cliente_do_pedido(p_pedido_id) then
    raise exception 'pedido_inexistente';
  end if;

  -- Ordem: o mais barato, o mais perto, o mais rápido e depois os demais
  select coalesce(json_agg(x order by x.ordem, x.valor), '[]'::json) into v from (
    select o.id, o.valor, o.tempo_estimado_min, o.tempo_de_min, o.status, o.criado_em,
           coalesce(o.selos, '{}') as selos, o.aceite_ate, o.km as distancia_km,
           r.nome as revenda_nome,
           coalesce(e.total_entregas, 0) as total_entregas,
           e.mediana_min, e.pontualidade_pct,
           coalesce(e.total_entregas, 0) < 10 as nova_no_app,
           coalesce((select min(array_position(array['mais_barato','mais_perto','mais_rapido'], s)) from unnest(o.selos) s), 9) as ordem
      from ofertas o
      join revendas r on r.id = o.revenda_id
      left join estatisticas_revenda e on e.revenda_id = o.revenda_id
     where o.pedido_id = p_pedido_id
       and o.status in ('pendente','aguardando_aceite','aceita')
  ) x;
  return v;
end $$;

create or replace function public.pedido_do_cliente(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  o ofertas;
  v_nome text;
  v_nome_escolhido text;
  v_aberto boolean;
  v_prazo timestamptz;
  v_tol interval := make_interval(mins => cfg_num('tolerancia_atraso_min', 15)::int);
  v_pode_cancelar boolean;
begin
  if not public._sou_cliente_do_pedido(p_pedido_id) then
    raise exception 'pedido_inexistente';
  end if;

  perform public._expirar_pedido(p_pedido_id);
  select * into p from pedidos where id = p_pedido_id;
  select nome into v_nome from revendas where id = p.revenda_id;
  select * into o from ofertas where pedido_id = p.id and status = 'aguardando_aceite';
  if o.id is not null then select nome into v_nome_escolhido from revendas where id = o.revenda_id; end if;

  v_aberto := p.status in ('oferta_escolhida','em_rota');
  v_prazo  := p.aceito_em + make_interval(mins => coalesce(p.tempo_prometido_min, 0));
  v_pode_cancelar := p.status in ('aguardando_ofertas','oferta_escolhida')
                     or (p.status = 'em_rota' and now() > v_prazo + v_tol);

  return json_build_object(
    'id', p.id,
    'status', p.status,
    'quantidade', p.quantidade,
    'itens', p.itens,
    'criado_em', p.criado_em,
    'ofertas_ate', p.ofertas_ate,
    'escolha_ate', p.ofertas_ate + make_interval(mins => cfg_num('escolha_ofertas_min', 10)::int),
    'servidor_agora', now(),
    'revenda_nome', v_nome,
    'valor', p.valor,
    'tempo_prometido_min', p.tempo_prometido_min,
    'tempo_de_min', (select tempo_de_min from ofertas where id = p.oferta_id),
    'aceito_em', p.aceito_em,
    'saiu_em', p.saiu_em,
    'chegou_em', p.chegou_em,
    'entregue_em', p.entregue_em,
    'prazo_em', v_prazo,
    'cancelavel_em', case when p.status = 'em_rota' then v_prazo + v_tol end,
    'codigo_entrega', case when v_aberto then p.codigo_entrega end,
    'token_acompanhamento', p.token_acompanhamento,
    'pode_cancelar', v_pode_cancelar,
    'motivo_cancelamento', p.motivo_cancelamento,
    -- Depósito escolhido que ainda não aceitou
    'aguardando_aceite', case when o.id is not null then json_build_object(
        'oferta_id', o.id, 'revenda_nome', v_nome_escolhido, 'valor', o.valor, 'aceite_ate', o.aceite_ate) end,
    'nao_aceitas', (select count(*) from ofertas where pedido_id = p.id and status = 'nao_aceita'),
    'nao_aceita_nome', (select r2.nome from ofertas o2 join revendas r2 on r2.id = o2.revenda_id
                         where o2.pedido_id = p.id and o2.status = 'nao_aceita' order by o2.escolhida_em desc nulls last limit 1),
    'raio_km', p.raio_km,
    'raios', null,
    'proximo_raio_em', null);
end $$;

create or replace function public.cancelar_pedido(p_pedido_id uuid, p_motivo text default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  p pedidos;
  t tags;
  m revenda_membros;
  v_tol interval := make_interval(mins => cfg_num('tolerancia_atraso_min', 15)::int);
  v_trotes int;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;

  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  select * into t from tags where id = p.tag_id;

  if t.user_id = v_uid then
    if p.status in ('aguardando_ofertas','oferta_escolhida')
       or (p.status = 'em_rota'
           and now() > p.aceito_em + make_interval(mins => p.tempo_prometido_min) + v_tol) then
      update pedidos set status = 'cancelado', cancelado_em = now(), cancelado_por = 'cliente',
                         motivo_cancelamento = coalesce(nullif(trim(p_motivo), ''), 'cliente')
       where id = p.id;
      update ofertas set status = 'expirada' where pedido_id = p.id and status in ('pendente','aguardando_aceite');
      return json_build_object('ok', true);
    end if;
    if p.status = 'em_rota' then raise exception 'ainda_no_prazo'; end if;
    raise exception 'pedido_nao_cancelavel';
  end if;

  select * into m from public._membro_atual();
  if m.id is not null and m.revenda_id = p.revenda_id then
    if coalesce(p_motivo, '') <> 'trote' then raise exception 'sem_permissao'; end if;
    if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_cancelavel'; end if;
    if m.papel = 'entregador' and p.entregador_membro_id is distinct from m.id then
      raise exception 'sem_permissao';
    end if;

    update pedidos set status = 'cancelado', cancelado_em = now(), cancelado_por = 'revenda_trote',
                       motivo_cancelamento = 'trote'
     where id = p.id;

    update tags set trotes = trotes + 1,
                    status = case when trotes + 1 >= cfg_num('max_trotes', 3) then 'bloqueada' else status end
     where id = t.id
     returning trotes into v_trotes;
    return json_build_object('ok', true, 'trotes', v_trotes);
  end if;

  raise exception 'pedido_inexistente';
end $$;

-- O depósito só enxerga o pedido depois de escolhido (as opções montadas pelo app não abrem o pedido);
-- a linha do pedido (com o endereço) só abre depois do aceite
create or replace function public._minha_revenda_ofertou(p_pedido_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from ofertas o
     where o.pedido_id = p_pedido_id and o.revenda_id = public._minha_revenda_id()
       and o.status in ('aguardando_aceite','aceita','nao_aceita'))
$$;

create or replace function public._pedidos_que_ofertei() returns setof uuid
language sql stable security definer set search_path = public as $$
  select pedido_id from ofertas where revenda_id = public._minha_revenda_id()
     and status = 'aceita'
$$;

-- Contador do menu: pedidos esperando o aceite deste depósito (para toda a equipe)
create or replace function public.contagens_menu()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; v_aceitar int := 0; v_faturas int := 0;
begin
  m := public._exigir_membro();
  select count(*) into v_aceitar from ofertas o join pedidos p on p.id = o.pedido_id
   where o.revenda_id = m.revenda_id and o.status = 'aguardando_aceite' and p.status = 'aguardando_ofertas';
  if m.papel = 'dono' then
    select count(*) into v_faturas from faturas where revenda_id = m.revenda_id and status in ('aberta','vencida');
  end if;
  return json_build_object('ofertas', v_aceitar, 'aceitar', v_aceitar, 'faturas', v_faturas);
end $$;

-- ---------------------------------------------------------------------
-- Avisos
-- ---------------------------------------------------------------------
-- As opções são montadas pelo app: sem aviso de "oferta nova" nem de "outra oferta escolhida"
create or replace function public._notif_ofertas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  return null;
end $$;

create or replace function public._notif_pedido() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  t tags;
  v_rev text;
  v_ent uuid;
  v_link_cli text;
begin
  select * into t from tags where id = new.tag_id;
  select nome into v_rev from revendas where id = new.revenda_id;
  v_link_cli := '/t/' || t.codigo;

  if new.status is distinct from old.status then
    if new.status = 'oferta_escolhida' then
      perform public._notificar(t.user_id, 'aceito', 'Pedido aceito',
        coalesce(v_rev, 'O depósito') || ' vai levar o seu pedido em até ' || new.tempo_prometido_min || ' min. Tenha o código de entrega em mãos.', v_link_cli);
      perform public._notificar_revenda(new.revenda_id, array['dono','atendente'], 'oferta_aceita',
        'Pedido aceito',
        public._botijoes(new.itens, new.quantidade) || ' em ' || coalesce(t.bairro, 'bairro não informado')
          || ' por ' || public._moeda(new.valor) || '. Prazo: ' || new.tempo_prometido_min || ' min.',
        '/empresa/entregas');

    elsif new.status = 'em_rota' then
      perform public._notificar(t.user_id, 'em_rota', 'Seu pedido saiu para entrega',
        coalesce(v_rev, 'O depósito') || ' está a caminho. Tenha o código de entrega em mãos.', v_link_cli);

    elsif new.status = 'entregue' then
      perform public._notificar(t.user_id, 'entregue', 'Pedido entregue',
        'Entrega de ' || coalesce(v_rev, 'seu depósito') || ' confirmada. Obrigado por usar o Butigás!', v_link_cli);

    elsif new.status = 'cancelado' then
      if new.cancelado_por = 'cliente' and new.revenda_id is not null then
        perform public._notificar_revenda(new.revenda_id, array['dono','atendente'], 'cancelado',
          'Pedido cancelado pelo cliente',
          public._botijoes(new.itens, new.quantidade) || ' em ' || coalesce(t.bairro, 'bairro não informado') || '. Não precisa mais entregar.',
          '/empresa/entregas');
        if new.entregador_membro_id is not null then
          select user_id into v_ent from revenda_membros
           where id = new.entregador_membro_id and papel = 'entregador';
          perform public._notificar(v_ent, 'cancelado', 'Entrega cancelada pelo cliente',
            'Pedido em ' || coalesce(t.bairro, 'bairro não informado') || '. Não precisa mais entregar.',
            '/empresa/entregas');
        end if;
      elsif new.cancelado_por = 'revenda_trote' then
        perform public._notificar(t.user_id, 'cancelado', 'Pedido cancelado pelo depósito',
          'O depósito informou que não reconheceu o pedido. Se foi engano, fale com o suporte do Butigás.', v_link_cli);
      elsif new.cancelado_por = 'admin' then
        perform public._notificar(t.user_id, 'cancelado', 'Pedido cancelado pelo suporte',
          'O suporte do Butigás cancelou o seu pedido. Você pode pedir de novo quando quiser.', v_link_cli);
        if new.revenda_id is not null then
          perform public._notificar_revenda(new.revenda_id, array['dono','atendente'], 'cancelado',
            'Pedido cancelado pelo suporte',
            public._botijoes(new.itens, new.quantidade) || ' em ' || coalesce(t.bairro, 'bairro não informado') || '. Não precisa mais entregar.',
            '/empresa/entregas');
        end if;
      end if;

    elsif new.status = 'expirado' then
      if exists (select 1 from ofertas where pedido_id = new.id) then
        perform public._notificar(t.user_id, 'expirado', 'O tempo para escolher acabou',
          'Nenhuma opção foi escolhida a tempo. Peça de novo quando quiser.', v_link_cli);
      else
        perform public._notificar(t.user_id, 'expirado', 'Nenhum depósito disponível agora',
          'Não encontramos depósito aberto para o seu pedido. Tente de novo em alguns minutos.', v_link_cli);
      end if;
    end if;
  end if;

  -- Entregador na porta
  if old.chegou_em is null and new.chegou_em is not null and new.status = 'em_rota' then
    perform public._notificar(t.user_id, 'chegou', 'O entregador chegou!',
      'O pedido está na sua porta. Informe o código de entrega ao entregador.', v_link_cli);
  end if;

  -- Entrega travada por código errado
  if old.travado_em is null and new.travado_em is not null then
    perform public._notificar_admins('travado', 'Entrega travada',
      'Código errado ' || new.tentativas_codigo || ' vezes no pedido de ' || coalesce(v_rev, 'um depósito')
        || ' em ' || coalesce(t.bairro, 'bairro não informado') || '. Resolva na visão geral.',
      '/admin');
  end if;

  -- Entregador atribuído (quem aceitou já sabe: só avisa quando outra pessoa passou a entrega para ele)
  if new.entregador_membro_id is not null
     and new.entregador_membro_id is distinct from old.entregador_membro_id
     and new.status in ('oferta_escolhida','em_rota')
     and not (old.status = 'aguardando_ofertas' and new.status = 'oferta_escolhida') then
    select user_id into v_ent from revenda_membros where id = new.entregador_membro_id and papel = 'entregador';
    perform public._notificar(v_ent, 'entregador', 'Nova entrega para você',
      public._botijoes(new.itens, new.quantidade) || ' em ' || coalesce(t.bairro, 'bairro não informado') || '.',
      '/empresa/entregas');
  end if;

  return null;
exception when others then
  raise warning 'notificação de pedido falhou: %', sqlerrm;
  return null;
end $$;

-- ---------------------------------------------------------------------
-- Desempenho do depósito: aceite e tempo por distância
-- ---------------------------------------------------------------------
create or replace function public.aceite_revenda()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas; v_fixo numeric; v_km numeric; v_fator numeric;
begin
  m := public._exigir_membro(array['dono']);
  select * into r from revendas where id = m.revenda_id;
  select fixo, por_km into v_fixo, v_km from public._modelo_tempo(r.regiao);
  v_fator := public._fator_revenda(r.id, v_fixo, v_km);
  return json_build_object(
    'taxa_aceite_pct', round(public._taxa_aceite(r.id) * 100),
    'escolhido_30d', (select count(*) from ofertas where revenda_id = r.id and escolhida_em > now() - interval '30 days'
                        and status in ('aceita','nao_aceita')),
    'aceite_medio_seg', (select round(avg(extract(epoch from (p.aceito_em - o.escolhida_em))))
                           from ofertas o join pedidos p on p.oferta_id = o.id
                          where o.revenda_id = r.id and o.status = 'aceita' and o.escolhida_em > now() - interval '30 days'),
    'fator', v_fator,
    'estimativa_km', (select json_agg(json_build_object('km', k, 'minutos', round((v_fixo + v_km * k) * v_fator)) order by k)
                        from unnest(array[1, 3, 5, 10]) k));
end $$;

revoke execute on function public._preco_pedido(jsonb, jsonb), public._modelo_tempo(text),
  public._fator_revenda(uuid, numeric, numeric), public._tempo_previsto(uuid, text, numeric), public._faixa_tempo(numeric),
  public._taxa_aceite(uuid), public._gerar_ofertas(uuid), public._avisar_escolha(uuid, text, text),
  public._nova_rodada(uuid, text), public._vencer_aceite(uuid), public._entregador_ocupado(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.aceitar_pedido(uuid), public.recusar_pedido(uuid), public.pedidos_para_aceitar(),
  public.aceite_revenda() from public, anon;
grant execute on function public.aceitar_pedido(uuid), public.recusar_pedido(uuid), public.pedidos_para_aceitar(),
  public.aceite_revenda() to authenticated;

-- ---------------------------------------------------------------------
-- Solicitações do depósito com as situações do novo fluxo
-- ---------------------------------------------------------------------
create or replace function public.solicitacoes_revenda(p_dias int default 7)
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas; v_max numeric := 100; v json;
begin
  m := public._exigir_membro(array['dono','atendente']);
  select * into r from revendas where id = m.revenda_id;

  select coalesce(json_agg(x order by x.criado_em desc), '[]'::json) into v from (
    select p.id as pedido_id, p.criado_em, coalesce(p.bairro, t.bairro) as bairro, coalesce(p.municipio, t.municipio) as municipio,
           p.quantidade, p.itens, round(d.km::numeric, 1) as distancia_km,
           o.valor as minha_oferta_valor, o.tempo_de_min as minha_oferta_tempo_de, o.tempo_estimado_min as minha_oferta_tempo,
           o.motivo as motivo,
           (o.id is not null or coalesce(p.revenda_id = r.id, false)) as participei,
           case
             when p.revenda_id = r.id and p.status in ('oferta_escolhida','em_rota') then 'em_entrega'
             when p.revenda_id = r.id and p.status = 'entregue' then 'entregue'
             when p.status = 'cancelado' then 'cancelada'
             when o.status = 'nao_aceita' then 'nao_aceita'
             when p.status = 'expirado' then 'expirada'
             when p.status = 'aguardando_ofertas' and o.status = 'aguardando_aceite' then 'para_aceitar'
             when p.status = 'aguardando_ofertas' and o.status = 'pendente' then 'nas_opcoes'
             when p.status = 'aguardando_ofertas' then 'em_busca'
             when o.id is not null then 'nao_escolhida'
             else 'outra'
           end as situacao
      from pedidos p
      join tags t on t.id = p.tag_id
      cross join lateral (select public.distancia_km(r.lat, r.lng, coalesce(p.lat, t.lat), coalesce(p.lng, t.lng)) as km) d
      left join ofertas o on o.pedido_id = p.id and o.revenda_id = r.id
     where p.criado_em >= ((public._hoje_brt() - (least(greatest(coalesce(p_dias, 7), 1), 90) - 1))::timestamp at time zone 'America/Sao_Paulo')
       and ((d.km <= greatest(v_max, r.raio_km) and public._vende_tudo(r.tipos_botijao, p.itens)) or o.id is not null or p.revenda_id = r.id)
     order by p.criado_em desc
     limit 500
  ) x;
  return json_build_object('raio_km', r.raio_km, 'raio_maximo', v_max, 'itens', v);
end $$;
