-- =====================================================================
-- Butigás · 02 · Funções auxiliares, view de estatísticas e RLS
-- =====================================================================

-- ---------------------------------------------------------------------
-- Leitura de configuração
-- ---------------------------------------------------------------------
create or replace function public.cfg_num(p_chave text, p_padrao numeric)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(valor, '')::numeric from config where chave = p_chave), p_padrao)
$$;

-- Comissão (R$) por botijão entregue: a do tipo ou, sem valor próprio, a geral
create or replace function public._comissao_do_tipo(p_tipo text)
returns numeric language sql stable security definer set search_path = public as $$
  select cfg_num('comissao_' || lower(p_tipo), cfg_num('comissao_por_botijao', 2.00))
$$;

create or replace function public._comissoes()
returns json language sql stable security definer set search_path = public as $$
  select json_object_agg(t, public._comissao_do_tipo(t)) from unnest(array['P5','P8','P13','P45']) t
$$;

create or replace function public.cfg_txt(p_chave text, p_padrao text default '')
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select valor from config where chave = p_chave), p_padrao)
$$;

-- ---------------------------------------------------------------------
-- Identidade do chamador
-- ---------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = auth.uid())
$$;

-- Membro ativo de revenda ativa do usuário atual (linha nula se não houver)
create or replace function public._membro_atual()
returns public.revenda_membros language sql stable security definer set search_path = public as $$
  select m.*
    from revenda_membros m
    join revendas r on r.id = m.revenda_id
   where m.user_id = auth.uid() and m.ativo and r.ativa
   limit 1
$$;

create or replace function public._minha_revenda_id()
returns uuid language sql stable security definer set search_path = public as $$
  select (public._membro_atual()).revenda_id
$$;

create or replace function public._meu_papel()
returns text language sql stable security definer set search_path = public as $$
  select (public._membro_atual()).papel
$$;

-- O pedido pertence a uma tag do usuário atual?
create or replace function public._sou_cliente_do_pedido(p_pedido_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from pedidos p join tags t on t.id = p.tag_id
     where p.id = p_pedido_id and t.user_id = auth.uid())
$$;

-- A revenda do usuário atual fez oferta neste pedido?
create or replace function public._minha_revenda_ofertou(p_pedido_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from ofertas o
     where o.pedido_id = p_pedido_id and o.revenda_id = public._minha_revenda_id())
$$;

-- ---------------------------------------------------------------------
-- Utilitários
-- ---------------------------------------------------------------------
create or replace function public.distancia_km(lat1 double precision, lng1 double precision,
                                               lat2 double precision, lng2 double precision)
returns double precision language sql immutable as $$
  select 2 * 6371 * asin(sqrt(
           power(sin(radians(lat2 - lat1) / 2), 2) +
           cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

create or replace function public._pendentes_revenda(p_revenda_id uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from pedidos
   where revenda_id = p_revenda_id and status in ('oferta_escolhida','em_rota')
$$;

-- 32 caracteres hexadecimais a partir de 2 UUIDs v4 (gerador forte do Postgres)
create or replace function public._token_hex()
returns text language sql volatile as $$
  select md5(gen_random_uuid()::text || gen_random_uuid()::text)
$$;

-- A revenda vende todos os tipos deste pedido?
create or replace function public._vende_tudo(p_tipos text[], p_itens jsonb)
returns boolean language sql immutable as $$
  select p_tipos is null or p_itens is null
         or not exists (select 1 from jsonb_array_elements(p_itens) i where (i ->> 'tipo') <> all (p_tipos))
$$;

-- "2 botijões P13 + 1 botijão P45"
create or replace function public._botijoes(p_itens jsonb, p_total int)
returns text language sql immutable as $$
  select coalesce(
    (select string_agg((i ->> 'quantidade') || case when (i ->> 'quantidade')::int = 1 then ' botijão ' else ' botijões ' end || (i ->> 'tipo'), ' + ' order by n)
       from jsonb_array_elements(p_itens) with ordinality x(i, n)),
    p_total || case when p_total = 1 then ' botijão' else ' botijões' end)
$$;

-- 4 dígitos aleatórios
create or replace function public._codigo_4_digitos()
returns text language sql volatile as $$
  select lpad(((('x' || substr(md5(gen_random_uuid()::text), 1, 8))::bit(32)::bigint) % 10000)::text, 4, '0')
$$;

create or replace function public._hoje_brt()
returns date language sql stable as $$
  select (now() at time zone 'America/Sao_Paulo')::date
$$;

-- A revenda está atendendo agora pelo horário configurado? (horário de Brasília)
-- Aceita horário que vira a noite (ex.: 18:00 às 02:00) e 00:00 às 00:00 = 24 horas.
create or replace function public._no_horario(p_horarios jsonb, p_quando timestamptz default now())
returns boolean language plpgsql stable as $$
declare
  v_local timestamp := p_quando at time zone 'America/Sao_Paulo';
  v_dia int := extract(dow from v_local)::int;
  v_hora time := v_local::time;
  d jsonb;
  ini time;
  fim time;
begin
  if p_horarios is null or jsonb_typeof(p_horarios) <> 'array' then return true; end if;
  d := p_horarios -> v_dia;
  if coalesce((d ->> 'aberto')::boolean, false) then
    ini := (d ->> 'inicio')::time; fim := (d ->> 'fim')::time;
    if ini < fim and v_hora >= ini and v_hora < fim then return true; end if;
    if ini >= fim and v_hora >= ini then return true; end if;
  end if;
  -- madrugada: continuação do horário de ontem que virou a noite
  d := p_horarios -> ((v_dia + 6) % 7);
  if coalesce((d ->> 'aberto')::boolean, false) then
    ini := (d ->> 'inicio')::time; fim := (d ->> 'fim')::time;
    if ini >= fim and v_hora < fim then return true; end if;
  end if;
  return false;
end $$;

-- Normaliza telefone brasileiro para 55 + DDD + número (só dígitos)
create or replace function public._normalizar_telefone(p_tel text)
returns text language plpgsql immutable as $$
declare v text := regexp_replace(coalesce(p_tel, ''), '[^0-9]', '', 'g');
begin
  if length(v) in (10, 11) then v := '55' || v; end if;
  if v !~ '^55[0-9]{10,11}$' then
    raise exception 'telefone_invalido';
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- Estatísticas públicas de cada revenda (últimas 50 entregas)
-- Acesso só pelas RPCs (security definer); nenhum grant direto.
-- ---------------------------------------------------------------------
create or replace view public.estatisticas_revenda as
with entregas as (
  select p.revenda_id,
         p.tempo_prometido_min,
         extract(epoch from (p.entregue_em - p.aceito_em)) / 60.0 as tempo_real_min,
         row_number() over (partition by p.revenda_id order by p.entregue_em desc) as rn,
         count(*)     over (partition by p.revenda_id) as total_geral
    from public.pedidos p
   where p.status = 'entregue' and p.revenda_id is not null
     and p.aceito_em is not null and p.entregue_em is not null
)
select revenda_id,
       max(total_geral)::int as total_entregas,
       count(*)::int         as amostra,
       round((percentile_cont(0.5) within group (order by tempo_real_min))::numeric, 0) as mediana_min,
       round(100.0 * avg(case when tempo_real_min <= tempo_prometido_min then 1 else 0 end), 0) as pontualidade_pct,
       round((avg(tempo_real_min - tempo_prometido_min) filter (where tempo_real_min > tempo_prometido_min))::numeric, 0) as atraso_medio_min
  from entregas
 where rn <= 50
 group by revenda_id;

-- ---------------------------------------------------------------------
-- RLS em todas as tabelas
-- ---------------------------------------------------------------------
alter table public.config             enable row level security;
alter table public.admins             enable row level security;
alter table public.prospects          enable row level security;
alter table public.revendas           enable row level security;
alter table public.revenda_membros    enable row level security;
alter table public.tags               enable row level security;
alter table public.pedidos            enable row level security;
alter table public.ofertas            enable row level security;
alter table public.faturas            enable row level security;
alter table public.lancamentos        enable row level security;
alter table public.otp_pendentes      enable row level security;
alter table public.acessos            enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.pedidos_feed       enable row level security;

-- config: só admin
drop policy if exists config_admin on public.config;
create policy config_admin on public.config for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- admins: o próprio admin
drop policy if exists admins_leitura on public.admins;
create policy admins_leitura on public.admins for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- prospects: só admin
drop policy if exists prospects_admin on public.prospects;
create policy prospects_admin on public.prospects for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- revendas: admin ou membro da própria revenda (leitura); escrita só admin
drop policy if exists revendas_leitura on public.revendas;
create policy revendas_leitura on public.revendas for select to authenticated
  using (public.is_admin() or id = public._minha_revenda_id());
drop policy if exists revendas_admin_update on public.revendas;
create policy revendas_admin_update on public.revendas for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- membros: admin ou colegas da mesma revenda
drop policy if exists membros_leitura on public.revenda_membros;
create policy membros_leitura on public.revenda_membros for select to authenticated
  using (public.is_admin() or revenda_id = public._minha_revenda_id());

-- tags: admin ou dono da tag
drop policy if exists tags_leitura on public.tags;
create policy tags_leitura on public.tags for select to authenticated
  using (public.is_admin() or user_id = auth.uid());
drop policy if exists tags_admin_update on public.tags;
create policy tags_admin_update on public.tags for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- pedidos: admin, cliente dono da tag ou revenda que ofertou / atende
drop policy if exists pedidos_leitura on public.pedidos;
create policy pedidos_leitura on public.pedidos for select to authenticated
  using (
    public.is_admin()
    or exists (select 1 from public.tags t where t.id = pedidos.tag_id and t.user_id = auth.uid())
    or revenda_id = public._minha_revenda_id()
    or public._minha_revenda_ofertou(id)
  );

-- ofertas: admin, a revenda que ofertou ou o cliente do pedido
drop policy if exists ofertas_leitura on public.ofertas;
create policy ofertas_leitura on public.ofertas for select to authenticated
  using (
    public.is_admin()
    or revenda_id = public._minha_revenda_id()
    or public._sou_cliente_do_pedido(pedido_id)
  );

-- faturas e lançamentos: admin ou dono da revenda
drop policy if exists faturas_leitura on public.faturas;
create policy faturas_leitura on public.faturas for select to authenticated
  using (public.is_admin() or (revenda_id = public._minha_revenda_id() and public._meu_papel() = 'dono'));
drop policy if exists lancamentos_leitura on public.lancamentos;
create policy lancamentos_leitura on public.lancamentos for select to authenticated
  using (public.is_admin() or (revenda_id = public._minha_revenda_id() and public._meu_papel() = 'dono'));

-- OTP e acessos: só admin
drop policy if exists otp_admin on public.otp_pendentes;
create policy otp_admin on public.otp_pendentes for select to authenticated using (public.is_admin());
drop policy if exists acessos_admin on public.acessos;
create policy acessos_admin on public.acessos for select to authenticated using (public.is_admin());

-- push: só as próprias inscrições
drop policy if exists push_proprias on public.push_subscriptions;
create policy push_proprias on public.push_subscriptions for select to authenticated
  using (user_id = auth.uid());
drop policy if exists push_apagar_proprias on public.push_subscriptions;
create policy push_apagar_proprias on public.push_subscriptions for delete to authenticated
  using (user_id = auth.uid());

-- feed: qualquer membro ativo de revenda, ou admin
drop policy if exists feed_membros on public.pedidos_feed;
create policy feed_membros on public.pedidos_feed for select to authenticated
  using (public.is_admin() or public._minha_revenda_id() is not null);

-- ---------------------------------------------------------------------
-- Privilégios de tabela
-- O Supabase concede tudo a anon/authenticated por padrão: retiramos e
-- devolvemos só o necessário. anon não acessa nenhuma tabela.
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all tables in schema public from authenticated;
revoke all on public.estatisticas_revenda from anon, authenticated;

grant select on public.config, public.admins, public.prospects, public.revendas,
                public.revenda_membros, public.tags, public.ofertas, public.faturas,
                public.lancamentos, public.otp_pendentes, public.acessos,
                public.push_subscriptions, public.pedidos_feed
  to authenticated;

-- pedidos: todas as colunas menos codigo_entrega e os tokens dos links.
-- O código chega ao cliente só pelas RPCs pedido_do_cliente e acompanhar_pedido.
grant select (id, tag_id, quantidade, itens, status, revenda_id, oferta_id, valor, tempo_prometido_min,
              tentativas_codigo, travado_em, entregador_membro_id, criado_em, ofertas_ate, raio_km, raio_atualizado_em,
              aceito_em, saiu_em, chegou_em, entregue_em, entregue_por, entrega_lat, entrega_lng,
              cancelado_em, cancelado_por, motivo_cancelamento)
  on public.pedidos to authenticated;

-- Escritas diretas permitidas (RLS restringe ao admin)
grant insert, update, delete on public.prospects to authenticated;
grant update on public.revendas, public.tags, public.config to authenticated;
grant delete on public.push_subscriptions to authenticated;
