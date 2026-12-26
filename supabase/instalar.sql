-- =====================================================================
-- Butigás · INSTALAÇÃO E ATUALIZAÇÃO COMPLETA (arquivo único)
-- Gerado de supabase/migrations por "npm run sql:instalar". Não edite à mão.
--
-- Cole tudo no SQL Editor do Supabase e clique em Run.
-- Serve para banco novo E para banco já instalado: pode rodar quantas vezes
-- quiser. O que já existe é mantido (dados, configurações, status) e o que
-- falta é criado; as funções são atualizadas para a versão mais nova.
-- =====================================================================

-- Pode rodar com o app aberto: reserva todas as tabelas do Butigás de uma vez, antes
-- de mudar qualquer coisa. Se alguma estiver em uso, solta tudo e tenta de novo (sem
-- isto, o app lendo ao mesmo tempo pode causar "deadlock detected").
do $$
declare v_tabelas text; v_antes text := current_setting('lock_timeout'); v_ok boolean := false;
begin
  select string_agg(format('%I.%I', n.nspname, c.relname), ', ' order by c.relkind desc, c.relname) into v_tabelas
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p', 'v')
     and pg_has_role(c.relowner, 'usage');
  if v_tabelas is null then return; end if;  -- banco novo
  -- Até 40 tentativas. Cada uma espera 4 s: mais que o detector de impasse do Postgres (1 s), que assim
  -- desfaz o impasse com o app lendo em outra ordem e a tentativa seguinte pega as tabelas.
  for i in 1..40 loop
    begin
      perform set_config('lock_timeout', '4s', true);
      execute 'lock table ' || v_tabelas || ' in access exclusive mode';
      v_ok := true;
    exception when lock_not_available or deadlock_detected then
      perform pg_sleep(0.1 + random() * 0.4);
    end;
    exit when v_ok;
  end loop;
  perform set_config('lock_timeout', v_antes, true);
  if not v_ok then
    raise exception 'O banco está em uso. Nada foi alterado: feche as abas do Butigás, espere 1 minuto e rode de novo.';
  end if;
end $$;

-- >>>>> 20261214000100_estrutura.sql
-- =====================================================================
-- Butigás · 01 · Estrutura: tabelas, restrições e índices
-- =====================================================================

-- Nenhuma função nova fica executável por padrão: cada RPC recebe grant explícito.
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- ---------------------------------------------------------------------
-- Configuração geral (chave/valor)
-- ---------------------------------------------------------------------
create table if not exists public.config (
  chave         text primary key,
  valor         text not null,
  descricao     text,
  atualizado_em timestamptz not null default now()
);

insert into public.config (chave, valor, descricao) values
  ('comissao_por_botijao',   '2.00', 'Não usada: a comissão agora é comissao_percentual'),
  ('comissao_percentual',    '1',    'Comissão (%) sobre o valor de cada entrega'),
  ('limite_credito_padrao',  '300',  'Limite de crédito padrão (R$) de uma revenda nova'),
  ('janela_ofertas_min',     '3',    'Minutos em que as revendas podem ofertar'),
  ('escolha_ofertas_min',    '10',   'Minutos extras para o cliente escolher depois da janela'),
  ('max_ofertas_pedido',     '3',    'Máximo de ofertas por pedido'),
  ('max_pendentes_revenda',  '5',    'Máximo de entregas pendentes por revenda'),
  ('tolerancia_atraso_min',  '15',   'Tolerância (min) depois do prazo para o cliente cancelar'),
  ('max_tentativas_codigo',  '5',    'Tentativas de código de entrega antes de travar'),
  ('max_trotes',             '3',    'Trotes até a tag ser bloqueada'),
  ('max_pedidos_hora_tag',   '4',    'Pedidos por hora por tag (rate limit)'),
  ('max_otp_hora_telefone',  '5',    'Códigos OTP por hora por telefone (rate limit)'),
  ('vencimento_dias',        '3',    'Dias para vencer a fatura depois do fechamento'),
  ('carencia_dias',          '2',    'Dias de carência depois do vencimento antes do bloqueio'),
  ('chave_pix',              '',     'Chave Pix para pagamento das faturas'),
  ('nome_recebedor_pix',     'Butigás', 'Nome exibido junto da chave Pix')
on conflict (chave) do nothing;

-- ---------------------------------------------------------------------
-- Administradores (usuários com e-mail e senha criados no painel do Supabase)
-- ---------------------------------------------------------------------
create table if not exists public.admins (
  user_id   uuid primary key references auth.users(id) on delete cascade,
  nome      text,
  criado_em timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Prospecção (base da Receita Federal)
-- ---------------------------------------------------------------------
create table if not exists public.prospects (
  id                    uuid primary key default gen_random_uuid(),
  cnpj                  text not null unique check (cnpj ~ '^[0-9]{14}$'),
  razao_social          text,
  nome_fantasia         text,
  cnae_origem           text check (cnae_origem in ('principal','secundario')),
  regiao                text not null check (regiao in ('BH','Itabira')),
  municipio             text not null,
  bairro                text,
  endereco              text,
  cep                   text,
  telefone1             text,
  telefone2             text,
  email                 text,
  data_inicio_atividade date,
  ativo_receita         boolean not null default true,
  lat                   double precision,
  lng                   double precision,
  geocodificado_em      timestamptz,
  registro_anp          text,
  anp_verificado        boolean not null default false,
  status_prospeccao     text not null default 'nao_visitado' check (status_prospeccao in
                          ('nao_visitado','agendado','visitado','interessado','recusou','cadastrado','descartado')),
  observacoes           text,
  motivo_descarte       text,
  visitado_em           timestamptz,
  revenda_id            uuid,
  importado_em          timestamptz not null default now(),
  atualizado_em         timestamptz not null default now()
);

create index if not exists prospects_regiao_municipio_status_idx
  on public.prospects (regiao, municipio, status_prospeccao);

-- ---------------------------------------------------------------------
-- Revendas e membros
-- ---------------------------------------------------------------------
create table if not exists public.revendas (
  id                   uuid primary key default gen_random_uuid(),
  nome                 text not null,
  cnpj                 text not null unique check (cnpj ~ '^[0-9]{14}$'),
  registro_anp         text not null check (length(trim(registro_anp)) > 0),
  telefone_principal   text,
  endereco             text,
  municipio            text,
  regiao               text not null check (regiao in ('BH','Itabira')),
  lat                  double precision not null,
  lng                  double precision not null,
  raio_km              numeric(5,2) not null default 20 check (raio_km > 0 and raio_km <= 100),
  ativa                boolean not null default true,
  bloqueada_financeiro boolean not null default false,
  limite_credito       numeric(10,2) not null default 300 check (limite_credito >= 0),
  prospect_id          uuid references public.prospects(id) on delete set null,
  criado_em            timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'prospects_revenda_id_fkey') then
    alter table public.prospects add constraint prospects_revenda_id_fkey foreign key (revenda_id) references public.revendas(id) on delete set null;
  end if;
end $$;

create table if not exists public.revenda_membros (
  id         uuid primary key default gen_random_uuid(),
  revenda_id uuid not null references public.revendas(id) on delete cascade,
  user_id    uuid not null unique references auth.users(id) on delete cascade,
  telefone   text not null unique check (telefone ~ '^55[0-9]{10,11}$'),
  papel      text not null check (papel in ('dono','atendente','entregador')),
  nome       text,
  ativo      boolean not null default true,
  criado_em  timestamptz not null default now()
);
create index if not exists revenda_membros_revenda_idx on public.revenda_membros (revenda_id);

-- ---------------------------------------------------------------------
-- Tags (ímãs com QR code)
-- ---------------------------------------------------------------------
create table if not exists public.tags (
  id                uuid primary key default gen_random_uuid(),
  codigo            text not null unique check (codigo ~ '^[A-Z0-9]{6,16}$'),
  status            text not null default 'livre' check (status in ('livre','ativa','bloqueada')),
  user_id           uuid references auth.users(id) on delete set null,
  endereco_completo text,
  cep               text,
  logradouro        text,
  numero            text,
  complemento       text,
  bairro            text,
  municipio         text,
  uf                text default 'MG',
  lat               double precision,
  lng               double precision,
  telefone_cliente  text,
  ativada_em        timestamptz,
  trotes            int not null default 0,
  lote              text,
  criado_em         timestamptz not null default now()
);
create index if not exists tags_user_idx on public.tags (user_id);

-- ---------------------------------------------------------------------
-- Pedidos e ofertas
-- ---------------------------------------------------------------------
create table if not exists public.pedidos (
  id                    uuid primary key default gen_random_uuid(),
  tag_id                uuid not null references public.tags(id),
  quantidade            int not null check (quantidade between 1 and 20),
  status                text not null default 'aguardando_ofertas' check (status in
                          ('aguardando_ofertas','oferta_escolhida','em_rota','entregue','cancelado','expirado')),
  revenda_id            uuid references public.revendas(id),
  oferta_id             uuid,
  valor                 numeric(10,2),
  tempo_prometido_min   int,
  codigo_entrega        text check (codigo_entrega ~ '^[0-9]{4}$'),
  tentativas_codigo     int not null default 0,
  travado_em            timestamptz,
  token_acompanhamento  text unique check (token_acompanhamento ~ '^[0-9a-f]{32}$'),
  entregador_membro_id  uuid references public.revenda_membros(id) on delete set null,
  criado_em             timestamptz not null default now(),
  ofertas_ate           timestamptz not null,
  aceito_em             timestamptz,
  saiu_em               timestamptz,
  entregue_em           timestamptz,
  entregue_por          uuid references auth.users(id) on delete set null,
  entrega_lat           double precision,
  entrega_lng           double precision,
  cancelado_em          timestamptz,
  cancelado_por         text check (cancelado_por in ('cliente','revenda_trote','sistema','admin')),
  motivo_cancelamento   text
);

create table if not exists public.ofertas (
  id                 uuid primary key default gen_random_uuid(),
  pedido_id          uuid not null references public.pedidos(id) on delete cascade,
  revenda_id         uuid not null references public.revendas(id),
  membro_id          uuid references public.revenda_membros(id) on delete set null,
  valor              numeric(10,2) not null check (valor > 0),
  tempo_estimado_min int not null check (tempo_estimado_min between 5 and 240),
  status             text not null default 'pendente' check (status in ('pendente','aceita','recusada','expirada')),
  criado_em          timestamptz not null default clock_timestamp(),
  unique (pedido_id, revenda_id)
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pedidos_oferta_id_fkey') then
    alter table public.pedidos add constraint pedidos_oferta_id_fkey foreign key (oferta_id) references public.ofertas(id);
  end if;
end $$;

-- Índices pedidos no projeto
create index if not exists pedidos_revenda_entregues_idx on public.pedidos (revenda_id, entregue_em desc) where status = 'entregue';
create index if not exists pedidos_status_idx on public.pedidos (status);
create index if not exists ofertas_pedido_idx on public.ofertas (pedido_id);
-- Auxiliares
create index if not exists pedidos_revenda_pendentes_idx on public.pedidos (revenda_id) where status in ('oferta_escolhida','em_rota');
create index if not exists pedidos_tag_idx on public.pedidos (tag_id, criado_em desc);
create index if not exists ofertas_revenda_idx on public.ofertas (revenda_id, status);
-- Garantia extra da regra "só 1 pedido em aberto por tag"
create unique index if not exists pedidos_um_aberto_por_tag_idx on public.pedidos (tag_id)
  where status in ('aguardando_ofertas','oferta_escolhida','em_rota');

-- ---------------------------------------------------------------------
-- Faturamento
-- ---------------------------------------------------------------------
create table if not exists public.faturas (
  id                  uuid primary key default gen_random_uuid(),
  revenda_id          uuid not null references public.revendas(id),
  periodo_inicio      date not null,
  periodo_fim         date not null,
  valor_total         numeric(10,2) not null check (valor_total >= 0),
  vencimento          date not null,
  status              text not null default 'aberta' check (status in ('aberta','paga','vencida')),
  paga_em             timestamptz,
  cobranca_gateway_id text,
  criado_em           timestamptz not null default now(),
  unique (revenda_id, periodo_inicio)
);
create index if not exists faturas_revenda_idx on public.faturas (revenda_id, status);

create table if not exists public.lancamentos (
  id         uuid primary key default gen_random_uuid(),
  revenda_id uuid not null references public.revendas(id),
  pedido_id  uuid not null unique references public.pedidos(id),
  quantidade int not null,
  valor      numeric(10,2) not null check (valor >= 0),
  fatura_id  uuid references public.faturas(id) on delete set null,
  criado_em  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- OTP manual, acessos, push e feed de tempo real
-- ---------------------------------------------------------------------
create table if not exists public.otp_pendentes (
  id          uuid primary key default gen_random_uuid(),
  telefone    text not null,
  codigo      text not null,
  tipo        text,
  criado_em   timestamptz not null default now(),
  enviado_em  timestamptz,
  enviado_por uuid references auth.users(id) on delete set null
);
-- Por que o código não foi gerado (tipo 'empresa_negado')
alter table public.otp_pendentes add column if not exists motivo text;
create index if not exists otp_pendentes_telefone_idx on public.otp_pendentes (telefone, criado_em desc);

create table if not exists public.acessos (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  revenda_id       uuid references public.revendas(id) on delete cascade,
  aparelho_id      text not null,
  user_agent       text,
  criado_em        timestamptz not null default now(),
  ultimo_acesso_em timestamptz not null default now(),
  unique (user_id, aparelho_id)
);

create table if not exists public.push_subscriptions (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null references auth.users(id) on delete cascade,
  endpoint  text not null unique,
  p256dh    text not null,
  auth      text not null,
  criado_em timestamptz not null default now()
);

-- Tabela "sinal": um insert por pedido novo. As revendas assinam pelo Realtime e
-- recarregam a RPC pedidos_disponiveis(). Não contém dados pessoais.
create table if not exists public.pedidos_feed (
  id        bigint generated always as identity primary key,
  pedido_id uuid not null references public.pedidos(id) on delete cascade,
  criado_em timestamptz not null default now()
);

-- atualizado_em automático em prospects
create or replace function public._tocar_atualizado_em() returns trigger
language plpgsql as $$
begin
  new.atualizado_em := now();
  return new;
end $$;

drop trigger if exists prospects_atualizado_em on public.prospects;
create trigger prospects_atualizado_em before update on public.prospects
  for each row execute function public._tocar_atualizado_em();


-- ---------------------------------------------------------------------
-- Pedido pelo site, busca por raio crescente e horário das revendas
-- (colunas acrescentadas depois da primeira versão; seguras para rodar de novo)
-- ---------------------------------------------------------------------
-- origem: 'ima' (QR code da geladeira) ou 'site' (endereço criado ao pedir pelo site)
alter table public.tags add column if not exists origem text not null default 'ima';
alter table public.tags add column if not exists nome_cliente text;
alter table public.tags add column if not exists criada_por uuid references auth.users(id) on delete set null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tags_origem_check') then
    alter table public.tags add constraint tags_origem_check check (origem in ('ima','site'));
  end if;
end $$;
create index if not exists tags_criada_por_idx on public.tags (criada_por) where criada_por is not null;
create index if not exists tags_telefone_idx on public.tags (telefone_cliente) where telefone_cliente is not null;

-- atendendo: era o botão "Atendendo / Fechado", que saiu: quem decide são os horários. Fica sempre ligado.
-- horarios: 7 itens, de domingo (0) a sábado (6): {"aberto": true, "inicio": "08:00", "fim": "18:00"}.
-- Nulo = sem horário definido: atende a qualquer hora.
-- raio_km da revenda: até onde ela aceita entregar (20 km no começo, até 100 km).
alter table public.revendas add column if not exists atendendo boolean not null default true;
update public.revendas set atendendo = true where not atendendo;
alter table public.revendas add column if not exists horarios jsonb;
alter table public.revendas alter column raio_km set default 20;
alter table public.revendas drop constraint if exists revendas_raio_km_check;
alter table public.revendas add constraint revendas_raio_km_check check (raio_km > 0 and raio_km <= 100);
-- Tipos de botijão que a revenda vende. Nulo = ainda não escolheu: recebe pedidos de todos os tipos
alter table public.revendas add column if not exists tipos_botijao text[];
-- teste: revenda criada pelo admin para experimentar o app; pode ser excluída com todo o histórico
alter table public.revendas add column if not exists teste boolean not null default false;

-- Raio atual da busca do pedido (começa no primeiro raio e cresce se ninguém oferta)
alter table public.pedidos add column if not exists raio_km numeric(4,1) not null default 5;
alter table public.pedidos add column if not exists raio_atualizado_em timestamptz not null default now();

-- Entregador: chegada no local e token do link da entrega (/e/:token), separado do token do cliente
alter table public.pedidos add column if not exists chegou_em timestamptz;
alter table public.pedidos add column if not exists token_entregador text;
create unique index if not exists pedidos_token_entregador_idx on public.pedidos (token_entregador) where token_entregador is not null;

-- Botijões do pedido, por tipo: [{"tipo": "P13", "quantidade": 2}, {"tipo": "P45", "quantidade": 1}]
-- ("quantidade" continua sendo o total, base da comissão). Também guarda o lugar da entrega na hora do pedido: o cliente pode
-- trocar de endereço depois, e o histórico da revenda continua com o bairro e a distância certos
alter table public.pedidos add column if not exists itens jsonb;
alter table public.pedidos add column if not exists bairro text;
alter table public.pedidos add column if not exists municipio text;
alter table public.pedidos add column if not exists lat double precision;
alter table public.pedidos add column if not exists lng double precision;
-- Antes desta coluna, todo pedido era de P13
update public.pedidos set itens = jsonb_build_array(jsonb_build_object('tipo', 'P13', 'quantidade', quantidade)) where itens is null;
-- Até 20 botijões por pedido (a primeira versão aceitava até 3)
alter table public.pedidos drop constraint if exists pedidos_quantidade_check;
alter table public.pedidos add constraint pedidos_quantidade_check check (quantidade between 1 and 20);
update public.pedidos p set bairro = t.bairro, municipio = t.municipio, lat = t.lat, lng = t.lng
  from public.tags t where t.id = p.tag_id and p.bairro is null and t.bairro is not null;

-- Cada sinal do feed diz qual anel foi aberto (de raio_de até raio_ate)
alter table public.pedidos_feed add column if not exists raio_de numeric(4,1) not null default 0;
alter table public.pedidos_feed add column if not exists raio_ate numeric(4,1);

insert into public.config (chave, valor, descricao) values
  ('raios_busca_km', '5,10,15,20,30,50,100', 'Raios (km) da busca. Acima de 20, só se houver revenda aberta que aceite ir tão longe'),
  ('passo_raio_seg', '45',         'Segundos sem oferta antes de ampliar o raio da busca')
on conflict (chave) do nothing;
-- Quem ainda está com os raios da primeira versão passa a alcançar as revendas que entregam mais longe
update public.config set valor = '5,10,15,20,30,50,100' where chave = 'raios_busca_km' and replace(valor, ' ', '') = '5,10,15,20';


-- >>>>> 20261214000200_auxiliares_rls.sql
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

-- Comissão (R$) de uma entrega: a porcentagem (comissao_percentual) do valor do pedido
drop function if exists public._comissoes();
drop function if exists public._comissao_do_tipo(text);
create or replace function public._comissao(p_valor numeric)
returns numeric language sql stable security definer set search_path = public as $$
  select round(coalesce(p_valor, 0) * cfg_num('comissao_percentual', 1) / 100, 2)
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


-- >>>>> 20261214000300_rpc_cliente.sql
-- =====================================================================
-- Butigás · 03 · RPCs do cliente (tag, pedido, ofertas, acompanhamento)
-- Convenção: erros de regra usam raise exception '<codigo>' e o frontend
-- traduz o código. Onde um efeito precisa persistir junto com o erro,
-- a função retorna json {ok:false, erro:'<codigo>'} em vez de exception.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Busca por raio crescente: 5 km, 10, 15, 20 e, se houver quem atenda, até 100 (config raios_busca_km).
-- Enquanto nenhuma revenda oferta, a cada passo_raio_seg o raio cresce
-- para o próximo anel e as revendas desse anel são avisadas.
-- ---------------------------------------------------------------------
create or replace function public._raios_busca()
returns numeric[] language sql stable security definer set search_path = public as $$
  select coalesce(
    (select array_agg(x::numeric order by x::numeric)
       from unnest(string_to_array(replace(cfg_txt('raios_busca_km', '5,10,15,20,30,50,100'), ' ', ''), ',')) x
      where x ~ '^[0-9]+(\.[0-9]+)?$' and x::numeric > 0 and x::numeric <= 100),
    array[5, 10, 15, 20, 30, 50, 100]::numeric[])
$$;

-- Próximo raio da busca, ou nulo se acabou. Até 20 km vai sempre ao anel seguinte; acima disso,
-- pula direto para o primeiro anel com revenda aberta que aceite entregar a essa distância.
create or replace function public._proximo_raio(p public.pedidos)
returns numeric language sql stable security definer set search_path = public as $$
  select min(x) from unnest(public._raios_busca()) x
   where x > p.raio_km
     and (x <= 20 or exists (
       select 1 from revendas r join tags t on t.id = p.tag_id
        cross join lateral (select public.distancia_km(r.lat, r.lng, t.lat, t.lng) as km) d
        where r.ativa and not r.bloqueada_financeiro and r.atendendo and public._no_horario(r.horarios)
          and public._vende_tudo(r.tipos_botijao, p.itens)
          and d.km > p.raio_km and d.km <= least(r.raio_km, x)))
$$;

create or replace function public._expandir_raio(p_pedido_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_passo int := greatest(cfg_num('passo_raio_seg', 45)::int, 10);
  v_prox numeric;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return false; end if;
  if now() < p.raio_atualizado_em + make_interval(secs => v_passo) then return false; end if;
  -- Já tem oferta esperando a escolha do cliente: não amplia
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'pendente') then return false; end if;

  v_prox := public._proximo_raio(p);
  if v_prox is null then return false; end if;

  -- O novo anel ganha pelo menos 1 minuto para ofertar
  update pedidos set raio_km = v_prox, raio_atualizado_em = now(),
                     ofertas_ate = greatest(ofertas_ate, now() + make_interval(secs => greatest(v_passo, 60)))
   where id = p.id;
  insert into pedidos_feed (pedido_id, raio_de, raio_ate) values (p.id, p.raio_km, v_prox);
  return true;
end $$;

-- ---------------------------------------------------------------------
-- Expiração de pedidos sem escolha (usada pelo cron e sob demanda)
-- ---------------------------------------------------------------------
create or replace function public._expirar_pedido(p_pedido_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_escolha interval := make_interval(mins => cfg_num('escolha_ofertas_min', 10)::int);
  v_id uuid;
begin
  -- Sem ofertas: antes de expirar, tenta o próximo raio
  perform public._expandir_raio(p_pedido_id);
  update pedidos p
     set status = 'expirado', cancelado_em = now(), cancelado_por = 'sistema',
         motivo_cancelamento = 'sem_escolha_no_prazo'
   where p.id = p_pedido_id
     and p.status = 'aguardando_ofertas'
     and (now() > p.ofertas_ate + v_escolha
          or (now() > p.ofertas_ate
              and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.status = 'pendente')))
  returning p.id into v_id;

  if v_id is null then
    return false;
  end if;
  update ofertas set status = 'expirada' where pedido_id = v_id and status = 'pendente';
  return true;
end $$;

create or replace function public._expirar_pedidos()
returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id from pedidos
            where status = 'aguardando_ofertas'
              and raio_atualizado_em < now() - make_interval(secs => greatest(cfg_num('passo_raio_seg', 45)::int, 10)) loop
    perform public._expandir_raio(r.id);
  end loop;
  for r in select id from pedidos where status = 'aguardando_ofertas' and ofertas_ate < now() loop
    if public._expirar_pedido(r.id) then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- estado_tag: o que a página /t/:codigo deve mostrar
-- ---------------------------------------------------------------------
-- Endereço salvo, para o próprio cliente conferir e alterar no próximo pedido
create or replace function public._endereco_salvo(t public.tags)
returns json language sql immutable as $$
  select json_build_object('nome', t.nome_cliente, 'cep', t.cep, 'logradouro', t.logradouro, 'numero', t.numero,
                           'complemento', t.complemento, 'bairro', t.bairro, 'municipio', t.municipio,
                           'lat', t.lat, 'lng', t.lng)
$$;

create or replace function public.estado_tag(p_codigo text)
returns json language plpgsql stable security definer set search_path = public as $$
declare
  t tags;
  v_uid uuid := auth.uid();
  v_ped_id uuid;
  u tags;
begin
  select * into t from tags where codigo = upper(trim(p_codigo));
  if not found then
    return json_build_object('existe', false);
  end if;

  if t.status = 'livre' then
    -- Ímã novo num aparelho que já pediu: sugere o endereço do último pedido
    select tg.* into u from tags tg
     where tg.user_id = v_uid and tg.status = 'ativa'
     order by (select max(p.criado_em) from pedidos p where p.tag_id = tg.id) desc nulls last, tg.ativada_em desc limit 1;
    return json_build_object('existe', true, 'status', 'livre', 'origem', t.origem,
                             'sugestao', case when u.id is not null then public._endereco_salvo(u) end);
  end if;

  if v_uid is null or t.user_id is distinct from v_uid then
    -- Aparelho desconhecido: nada do nome nem do endereço
    return json_build_object('existe', true, 'status', t.status, 'minha', false);
  end if;

  select id into v_ped_id from pedidos
   where tag_id = t.id and status in ('aguardando_ofertas','oferta_escolhida','em_rota')
   order by criado_em desc limit 1;

  return json_build_object(
    'existe', true, 'status', t.status, 'minha', true, 'origem', t.origem,
    'endereco', t.endereco_completo, 'bairro', t.bairro, 'municipio', t.municipio,
    'nome', t.nome_cliente, 'sugestao', public._endereco_salvo(t), 'pedido_aberto_id', v_ped_id);
end $$;

-- ---------------------------------------------------------------------
-- _salvar_endereco: o cliente informa só o nome e o endereço (sem celular nem código).
-- Ativa o ímã livre ou altera o endereço do próprio cliente, se não houver pedido em aberto.
-- A posição no mapa vem do endereço ou, se ele quiser, da localização do aparelho.
-- É ela que decide em quais raios de revenda o pedido entra.
-- ---------------------------------------------------------------------
drop function if exists public.ativar_tag(text, text, text, text, text, text, text, double precision, double precision);
create or replace function public._salvar_endereco(
  p_codigo text, p_nome text, p_cep text, p_logradouro text, p_numero text, p_complemento text,
  p_bairro text, p_municipio text, p_lat double precision, p_lng double precision)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_nome text := trim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g'));
  v_cep text := nullif(regexp_replace(coalesce(p_cep, ''), '[^0-9]', '', 'g'), '');
  t tags;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;

  -- Aparelho com endereço bloqueado por trotes não ativa outro
  if exists (select 1 from tags where user_id = v_uid and status = 'bloqueada') then
    raise exception 'tag_bloqueada';
  end if;

  select * into t from tags where codigo = upper(trim(p_codigo)) for update;
  if not found then raise exception 'tag_inexistente'; end if;
  if t.status = 'bloqueada' then raise exception 'tag_bloqueada'; end if;
  if t.status = 'ativa' and t.user_id is distinct from v_uid then raise exception 'tag_ja_ativada'; end if;
  if exists (select 1 from pedidos where tag_id = t.id and status in ('aguardando_ofertas','oferta_escolhida','em_rota')) then
    raise exception 'pedido_em_aberto';
  end if;

  if length(v_nome) not between 2 and 80 then raise exception 'nome_invalido'; end if;
  if length(v_cep) <> 8 then raise exception 'cep_invalido'; end if;
  if coalesce(trim(p_logradouro), '') = '' or coalesce(trim(p_numero), '') = ''
     or coalesce(trim(p_bairro), '') = '' or coalesce(trim(p_municipio), '') = '' then
    raise exception 'endereco_incompleto';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -34 and 6 or p_lng not between -74 and -34 then
    raise exception 'localizacao_invalida';
  end if;

  update tags set
    status = 'ativa',
    user_id = v_uid,
    nome_cliente = v_nome,
    cep = v_cep,
    logradouro = trim(p_logradouro),
    numero = trim(p_numero),
    complemento = nullif(trim(coalesce(p_complemento, '')), ''),
    bairro = trim(p_bairro),
    municipio = trim(p_municipio),
    uf = 'MG',
    lat = p_lat,
    lng = p_lng,
    ativada_em = coalesce(ativada_em, now()),
    endereco_completo = trim(p_logradouro) || ', ' || trim(p_numero)
                        || coalesce(' - ' || nullif(trim(coalesce(p_complemento, '')), ''), '')
                        || ' - ' || trim(p_bairro) || ', ' || trim(p_municipio) || '/MG'
                        || coalesce(' - CEP ' || substr(v_cep, 1, 5) || '-' || substr(v_cep, 6, 3), '')
  where id = t.id;

  return json_build_object('ok', true);
end $$;

-- Só ativa, sem pedir (o app pede junto, com fazer_pedido)
create or replace function public.ativar_tag(
  p_codigo text, p_nome text, p_cep text, p_logradouro text, p_numero text, p_complemento text,
  p_bairro text, p_municipio text, p_lat double precision, p_lng double precision)
returns json language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from tags where codigo = upper(trim(p_codigo)) and status = 'ativa') then
    raise exception 'tag_ja_ativada';
  end if;
  return public._salvar_endereco(p_codigo, p_nome, p_cep, p_logradouro, p_numero, p_complemento, p_bairro, p_municipio, p_lat, p_lng);
end $$;

-- ---------------------------------------------------------------------
-- criar_pedido
-- ---------------------------------------------------------------------
-- Confere os botijões pedidos e devolve a lista limpa, do menor para o maior
create or replace function public._conferir_itens(p_itens jsonb)
returns jsonb language plpgsql immutable as $$
declare i jsonb; v_total int := 0; v_tipos text[] := array['P5','P8','P13','P45']; v_vistos text[] := '{}'; v jsonb;
begin
  if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) not between 1 and 4 then
    raise exception 'tipo_invalido';
  end if;
  for i in select * from jsonb_array_elements(p_itens) loop
    if not coalesce((i ->> 'tipo') = any (v_tipos), false) or (i ->> 'tipo') = any (v_vistos) then raise exception 'tipo_invalido'; end if;
    if coalesce(i ->> 'quantidade', '') !~ '^[1-9][0-9]?$' then raise exception 'quantidade_invalida'; end if;
    v_vistos := v_vistos || (i ->> 'tipo');
    v_total := v_total + (i ->> 'quantidade')::int;
  end loop;
  if v_total > 20 then raise exception 'quantidade_invalida'; end if;
  select jsonb_agg(jsonb_build_object('tipo', x ->> 'tipo', 'quantidade', (x ->> 'quantidade')::int) order by array_position(v_tipos, x ->> 'tipo'))
    into v from jsonb_array_elements(p_itens) x;
  return v;
end $$;

drop function if exists public.criar_pedido(text, int);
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

  v_ate := now() + make_interval(mins => cfg_num('janela_ofertas_min', 3)::int);
  v_raio := (public._raios_busca())[1];
  insert into pedidos (tag_id, quantidade, itens, bairro, municipio, lat, lng, ofertas_ate, raio_km, raio_atualizado_em)
  values (t.id, v_total, v_itens, t.bairro, t.municipio, t.lat, t.lng, v_ate, v_raio, now())
  returning id into v_id;

  -- Primeiro anel: as revendas mais próximas, até o primeiro raio
  insert into pedidos_feed (pedido_id, raio_de, raio_ate) values (v_id, 0, v_raio);

  return json_build_object('pedido_id', v_id, 'ofertas_ate', v_ate, 'raio_km', v_raio);
end $$;

-- ---------------------------------------------------------------------
-- fazer_pedido: o botão "Confirmar pedido" do resumo. Salva nome e endereço e cria
-- o pedido de uma vez; se algo falhar, nada fica pela metade.
-- ---------------------------------------------------------------------
create or replace function public.fazer_pedido(
  p_codigo text, p_itens jsonb, p_nome text, p_cep text, p_logradouro text, p_numero text,
  p_complemento text, p_bairro text, p_municipio text, p_lat double precision, p_lng double precision)
returns json language plpgsql security definer set search_path = public as $$
declare r record;
begin
  -- Pedido antigo que já passou do tempo não impede a troca de endereço
  for r in select p.id from pedidos p join tags t on t.id = p.tag_id
            where t.codigo = upper(trim(p_codigo)) and t.user_id = auth.uid() and p.status = 'aguardando_ofertas' loop
    perform public._expirar_pedido(r.id);
  end loop;
  perform public._salvar_endereco(p_codigo, p_nome, p_cep, p_logradouro, p_numero, p_complemento, p_bairro, p_municipio, p_lat, p_lng);
  return public.criar_pedido(p_codigo, p_itens);
end $$;

-- ---------------------------------------------------------------------
-- pedido_do_cliente: estado completo do pedido para o dono da tag
-- ---------------------------------------------------------------------
create or replace function public.pedido_do_cliente(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_nome text;
  v_aberto boolean;
  v_prazo timestamptz;
  v_tol interval := make_interval(mins => cfg_num('tolerancia_atraso_min', 15)::int);
  v_pode_cancelar boolean;
  v_prox numeric;
begin
  if not public._sou_cliente_do_pedido(p_pedido_id) then
    raise exception 'pedido_inexistente';
  end if;

  perform public._expirar_pedido(p_pedido_id);
  select * into p from pedidos where id = p_pedido_id;
  select nome into v_nome from revendas where id = p.revenda_id;

  if p.status = 'aguardando_ofertas' then v_prox := public._proximo_raio(p); end if;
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
    'raio_km', p.raio_km,
    -- Os anéis acima de 20 km só aparecem quando a busca chega neles
    'raios', (select array_agg(x order by x) from unnest(public._raios_busca()) x where x <= greatest(20, p.raio_km, v_prox)),
    'proximo_raio_em', case when v_prox is not null
                            then p.raio_atualizado_em + make_interval(secs => greatest(cfg_num('passo_raio_seg', 45)::int, 10)) end);
end $$;

-- ---------------------------------------------------------------------
-- ofertas_do_pedido: até 3 ofertas com estatísticas das revendas
-- ---------------------------------------------------------------------
create or replace function public.ofertas_do_pedido(p_pedido_id uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare v json;
begin
  if not public._sou_cliente_do_pedido(p_pedido_id) then
    raise exception 'pedido_inexistente';
  end if;

  -- As 3 primeiras ofertas, mostradas da revenda mais próxima para a mais longe
  select coalesce(json_agg(x order by x.distancia_km, x.criado_em), '[]'::json) into v from (
    select o.id, o.valor, o.tempo_estimado_min, o.status, o.criado_em,
           r.nome as revenda_nome,
           round(public.distancia_km(r.lat, r.lng, t.lat, t.lng)::numeric, 1) as distancia_km,
           coalesce(e.total_entregas, 0) as total_entregas,
           e.mediana_min, e.pontualidade_pct,
           coalesce(e.total_entregas, 0) < 10 as nova_no_app
      from ofertas o
      join revendas r on r.id = o.revenda_id
      join pedidos pd on pd.id = o.pedido_id
      join tags t on t.id = pd.tag_id
      left join estatisticas_revenda e on e.revenda_id = o.revenda_id
     where o.pedido_id = p_pedido_id
       and (o.status = 'aceita'
            or (o.status = 'pendente' and r.ativa and not r.bloqueada_financeiro))
     order by o.criado_em
     limit 3
  ) x;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- aceitar_oferta
-- Ordem de locks (igual a enviar_oferta): revenda -> pedido -> oferta.
-- Retorna json para que a expiração da oferta persista quando a revenda lotou.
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
  v_pend int;
  v_max int := cfg_num('max_pendentes_revenda', 5)::int;
  v_escolha interval := make_interval(mins => cfg_num('escolha_ofertas_min', 10)::int);
  v_codigo text;
  v_token text;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;

  select revenda_id, pedido_id into v_rev_id, v_ped_id from ofertas where id = p_oferta_id;
  if v_rev_id is null then raise exception 'oferta_inexistente'; end if;

  select t.user_id into v_dono from pedidos pp join tags t on t.id = pp.tag_id where pp.id = v_ped_id;
  if v_dono is distinct from v_uid then raise exception 'oferta_inexistente'; end if;

  select * into r from revendas where id = v_rev_id for update;
  select * into p from pedidos  where id = v_ped_id for update;
  select * into o from ofertas  where id = p_oferta_id for update;

  if p.status <> 'aguardando_ofertas' or now() > p.ofertas_ate + v_escolha then
    return json_build_object('ok', false, 'erro', 'pedido_indisponivel');
  end if;
  if o.status <> 'pendente' then
    -- Expirada porque a revenda lotou (inclusive por um aceite concorrente)
    if o.status = 'expirada' and public._pendentes_revenda(r.id) >= v_max then
      return json_build_object('ok', false, 'erro', 'revenda_lotada');
    end if;
    return json_build_object('ok', false, 'erro', 'oferta_indisponivel');
  end if;
  if not r.ativa or r.bloqueada_financeiro then
    update ofertas set status = 'expirada' where id = o.id;
    return json_build_object('ok', false, 'erro', 'revenda_indisponivel');
  end if;

  v_pend := public._pendentes_revenda(r.id);
  if v_pend >= v_max then
    update ofertas set status = 'expirada' where id = o.id;
    return json_build_object('ok', false, 'erro', 'revenda_lotada');
  end if;

  v_codigo := public._codigo_4_digitos();
  v_token  := public._token_hex();

  update pedidos set
    status = 'oferta_escolhida',
    revenda_id = r.id,
    oferta_id = o.id,
    valor = o.valor,
    tempo_prometido_min = o.tempo_estimado_min,
    codigo_entrega = v_codigo,
    token_acompanhamento = v_token,
    token_entregador = public._token_hex(),
    aceito_em = now()
  where id = p.id;

  update ofertas set status = 'aceita' where id = o.id;
  update ofertas set status = 'recusada' where pedido_id = p.id and id <> o.id and status = 'pendente';

  -- A revenda chegou ao limite: as outras ofertas pendentes dela expiram
  if v_pend + 1 >= v_max then
    update ofertas of2 set status = 'expirada'
      from pedidos pp
     where of2.revenda_id = r.id and of2.status = 'pendente'
       and pp.id = of2.pedido_id and pp.status = 'aguardando_ofertas';
  end if;

  return json_build_object('ok', true, 'pedido_id', p.id,
                           'token_acompanhamento', v_token, 'codigo_entrega', v_codigo);
end $$;

-- ---------------------------------------------------------------------
-- cancelar_pedido
--  * cliente: aguardando ofertas, antes de sair para entrega, ou atrasado
--    (prazo prometido + tolerância);
--  * revenda: somente motivo 'trote' (não penaliza a revenda; conta na tag).
-- ---------------------------------------------------------------------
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
      update ofertas set status = 'expirada' where pedido_id = p.id and status = 'pendente';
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

-- ---------------------------------------------------------------------
-- pedir_pelo_site: o cliente sem ímã pede pelo site. Devolve o endereço
-- deste aparelho (ou cria um novo, que é ativado igual a um ímã).
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- acompanhar_pedido: página pública /p/:token (role anon)
-- ---------------------------------------------------------------------
create or replace function public.acompanhar_pedido(p_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare p pedidos; v_nome text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then
    return null;
  end if;
  select * into p from pedidos where token_acompanhamento = p_token;
  if not found then return null; end if;
  select nome into v_nome from revendas where id = p.revenda_id;

  return json_build_object(
    'status', p.status,
    'revenda_nome', v_nome,
    'valor', p.valor,
    'tempo_prometido_min', p.tempo_prometido_min,
    'aceito_em', p.aceito_em,
    'chegou_em', p.chegou_em,
    'servidor_agora', now(),
    'codigo_entrega', case when p.status in ('oferta_escolhida','em_rota') then p.codigo_entrega end);
end $$;


-- >>>>> 20261214000400_rpc_empresa.sql
-- =====================================================================
-- Butigás · 04 · RPCs da empresa (revenda)
-- =====================================================================

-- Exige membro ativo; opcionalmente restringe papéis
create or replace function public._exigir_membro(p_papeis text[] default null)
returns public.revenda_membros language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  select * into m from public._membro_atual();
  if m.id is null then raise exception 'sem_acesso_empresa'; end if;
  if p_papeis is not null and not (m.papel = any (p_papeis)) then
    raise exception 'sem_permissao';
  end if;
  return m;
end $$;

-- ---------------------------------------------------------------------
-- Perfil e acessos
-- ---------------------------------------------------------------------
create or replace function public.meu_perfil_empresa()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas;
begin
  select * into m from public._membro_atual();
  if m.id is null then return null; end if;
  select * into r from revendas where id = m.revenda_id;
  return json_build_object(
    'membro_id', m.id, 'papel', m.papel, 'telefone', m.telefone, 'nome', m.nome,
    'revenda', json_build_object('id', r.id, 'nome', r.nome, 'regiao', r.regiao, 'endereco', r.endereco, 'municipio', r.municipio, 'raio_km', r.raio_km, 'lat', r.lat, 'lng', r.lng,
                                 'bloqueada_financeiro', r.bloqueada_financeiro,
                                 'tipos_botijao', r.tipos_botijao,
                                 'atendendo', r.atendendo, 'horarios', r.horarios,
                                 'no_horario', public._no_horario(r.horarios),
                                 'aberta_agora', (r.atendendo and public._no_horario(r.horarios))),
    'pendentes', public._pendentes_revenda(r.id),
    'max_pendentes', cfg_num('max_pendentes_revenda', 5));
end $$;

-- Registra o aparelho; retorna true quando é um aparelho novo
create or replace function public.registrar_acesso(p_aparelho_id text, p_user_agent text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_novo boolean;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  if coalesce(length(p_aparelho_id), 0) not between 8 and 100 then raise exception 'aparelho_invalido'; end if;
  insert into acessos (user_id, revenda_id, aparelho_id, user_agent)
  values (auth.uid(), public._minha_revenda_id(), p_aparelho_id, left(p_user_agent, 300))
  on conflict (user_id, aparelho_id) do update set ultimo_acesso_em = now()
  returning (xmax = 0) into v_novo;
  return v_novo;
end $$;

create or replace function public.acessos_da_revenda()
returns table (telefone text, nome text, papel text, user_agent text, primeiro_acesso timestamptz, ultimo_acesso timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  return query
    select mb.telefone, mb.nome, mb.papel, a.user_agent, a.criado_em, a.ultimo_acesso_em
      from acessos a join revenda_membros mb on mb.user_id = a.user_id
     where mb.revenda_id = m.revenda_id
     order by a.criado_em desc
     limit 100;
end $$;

-- ---------------------------------------------------------------------
-- Painel de pedidos
-- ---------------------------------------------------------------------
drop function if exists public.pedidos_disponiveis();
create or replace function public.pedidos_disponiveis()
returns table (pedido_id uuid, bairro text, municipio text, distancia_km numeric, quantidade int,
               criado_em timestamptz, ofertas_ate timestamptz, segundos_restantes int, total_ofertas int,
               minha_oferta_valor numeric, minha_oferta_tempo int, minha_oferta_status text,
               pode_ofertar boolean, motivo text, itens jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  m revenda_membros;
  r revendas;
  v_pend int;
  v_max_pend int := cfg_num('max_pendentes_revenda', 5)::int;
  v_max_of int := cfg_num('max_ofertas_pedido', 3)::int;
begin
  m := public._exigir_membro();
  select * into r from revendas where id = m.revenda_id;
  v_pend := public._pendentes_revenda(r.id);

  return query
  select p.id, t.bairro, t.municipio, round(d.km::numeric, 1), p.quantidade,
         p.criado_em, p.ofertas_ate,
         greatest(0, extract(epoch from (p.ofertas_ate - now())))::int,
         oc.n, mo.valor, mo.tempo_estimado_min, mo.status,
         mt.motivo is null, mt.motivo, p.itens
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select public.distancia_km(r.lat, r.lng, t.lat, t.lng) as km) d
    cross join lateral (select count(*)::int as n from ofertas o
                         where o.pedido_id = p.id and o.status <> 'expirada') oc
    left join ofertas mo on mo.pedido_id = p.id and mo.revenda_id = r.id
    cross join lateral (select case
        when r.bloqueada_financeiro then 'bloqueada_financeiro'
        when m.papel = 'entregador' then 'papel'
        when mo.id is null and not (r.atendendo and public._no_horario(r.horarios)) then 'fechada'
        when mo.id is not null then 'ja_ofertou'
        when p.ofertas_ate <= now() then 'janela_encerrada'
        when v_pend >= v_max_pend then 'limite_pendentes'
        when oc.n >= v_max_of then 'ofertas_esgotadas'
        else null end as motivo) mt
   where p.status = 'aguardando_ofertas'
     and d.km <= least(r.raio_km, p.raio_km)
     and (public._vende_tudo(r.tipos_botijao, p.itens) or mo.id is not null)
     and (p.ofertas_ate > now() or (mo.id is not null and mo.status = 'pendente'))
   order by p.criado_em;
end $$;

-- ---------------------------------------------------------------------
-- Atendimento: dias e horários
-- ---------------------------------------------------------------------
drop function if exists public.definir_atendendo(boolean);

-- p_horarios: nulo (sem horário, atende a qualquer hora) ou
-- 7 itens de domingo a sábado: {"aberto": bool, "inicio": "HH:MM", "fim": "HH:MM"}
create or replace function public.definir_horarios(p_horarios jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; r revendas; d jsonb; v jsonb := '[]'::jsonb;
begin
  m := public._exigir_membro(array['dono']);
  if p_horarios is not null then
    if jsonb_typeof(p_horarios) <> 'array' or jsonb_array_length(p_horarios) <> 7 then
      raise exception 'horario_invalido';
    end if;
    for d in select * from jsonb_array_elements(p_horarios) loop
      if jsonb_typeof(d -> 'aberto') <> 'boolean'
         or coalesce(d ->> 'inicio', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
         or coalesce(d ->> 'fim', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        raise exception 'horario_invalido';
      end if;
      v := v || jsonb_build_array(jsonb_build_object('aberto', (d ->> 'aberto')::boolean,
                                                     'inicio', d ->> 'inicio', 'fim', d ->> 'fim'));
    end loop;
  end if;
  update revendas set horarios = case when p_horarios is null then null else v end
   where id = m.revenda_id returning * into r;
  return json_build_object('ok', true, 'horarios', r.horarios, 'aberta_agora', (r.atendendo and public._no_horario(r.horarios)));
end $$;

-- Tipos de botijão que a revenda vende: só chegam pedidos que ela atende inteiros
create or replace function public.definir_tipos_botijao(p_tipos text[])
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v text[];
begin
  m := public._exigir_membro(array['dono']);
  select array_agg(x order by n) into v
    from unnest(array['P5','P8','P13','P45']) with ordinality y(x, n) where x = any (p_tipos);
  if v is null or cardinality(v) <> (select count(distinct x) from unnest(p_tipos) x where x is not null) then
    raise exception 'tipo_invalido';
  end if;
  update revendas set tipos_botijao = v where id = m.revenda_id;
  return json_build_object('ok', true, 'tipos_botijao', v);
end $$;

-- ---------------------------------------------------------------------
-- enviar_oferta — locks: revenda -> pedido
-- ---------------------------------------------------------------------
create or replace function public.enviar_oferta(p_pedido_id uuid, p_valor numeric, p_tempo_min int)
returns json language plpgsql security definer set search_path = public as $$
declare
  m revenda_membros;
  r revendas;
  p pedidos;
  t tags;
  v_n int;
  v_id uuid;
begin
  m := public._exigir_membro(array['dono','atendente']);
  if p_valor is null or p_valor <= 0 or p_valor > 20000 then raise exception 'valor_invalido'; end if;
  if p_tempo_min is null or p_tempo_min not between 5 and 240 then raise exception 'tempo_invalido'; end if;

  select * into r from revendas where id = m.revenda_id for update;
  if not r.ativa then raise exception 'sem_acesso_empresa'; end if;
  if r.bloqueada_financeiro then raise exception 'bloqueada_financeiro'; end if;
  if not (r.atendendo and public._no_horario(r.horarios)) then raise exception 'revenda_fechada'; end if;
  if public._pendentes_revenda(r.id) >= cfg_num('max_pendentes_revenda', 5) then
    raise exception 'limite_pendentes';
  end if;

  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  if p.status <> 'aguardando_ofertas' then raise exception 'pedido_indisponivel'; end if;
  if now() >= p.ofertas_ate then raise exception 'janela_encerrada'; end if;

  if not public._vende_tudo(r.tipos_botijao, p.itens) then raise exception 'tipo_nao_vendido'; end if;
  select * into t from tags where id = p.tag_id;
  if public.distancia_km(r.lat, r.lng, t.lat, t.lng) > least(r.raio_km, p.raio_km) then raise exception 'fora_do_raio'; end if;

  if exists (select 1 from ofertas where pedido_id = p.id and revenda_id = r.id) then
    raise exception 'ja_ofertou';
  end if;
  select count(*) into v_n from ofertas where pedido_id = p.id and status <> 'expirada';
  if v_n >= cfg_num('max_ofertas_pedido', 3) then raise exception 'ofertas_esgotadas'; end if;

  insert into ofertas (pedido_id, revenda_id, membro_id, valor, tempo_estimado_min)
  values (p.id, r.id, m.id, round(p_valor, 2), p_tempo_min)
  returning id into v_id;

  return json_build_object('ok', true, 'oferta_id', v_id);
end $$;

-- ---------------------------------------------------------------------
-- Minhas entregas
-- ---------------------------------------------------------------------
drop function if exists public.minhas_entregas();
create or replace function public.minhas_entregas()
returns table (pedido_id uuid, status text, quantidade int, valor numeric, tempo_prometido_min int,
               aceito_em timestamptz, saiu_em timestamptz, prazo_em timestamptz, entregue_em timestamptz,
               endereco text, bairro text, municipio text, lat double precision, lng double precision,
               nome_cliente text, telefone_cliente text, entregador_membro_id uuid, entregador_telefone text,
               entregador_nome text, tentativas_codigo int, travado boolean, cancelado_por text,
               servidor_agora timestamptz, chegou_em timestamptz, token_entregador text, itens jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro();
  -- Terminado o pedido, os dados do cliente saem daqui: ele pode já ter outro endereço
  return query
  select p.id, p.status, p.quantidade, p.valor, p.tempo_prometido_min,
         p.aceito_em, p.saiu_em, p.aceito_em + make_interval(mins => p.tempo_prometido_min), p.entregue_em,
         case when a.aberto then t.endereco_completo end, coalesce(p.bairro, t.bairro), coalesce(p.municipio, t.municipio),
         case when a.aberto then t.lat end, case when a.aberto then t.lng end,
         case when a.aberto then t.nome_cliente end, case when a.aberto then t.telefone_cliente end, p.entregador_membro_id, e.telefone, e.nome,
         p.tentativas_codigo, p.travado_em is not null, p.cancelado_por, now(), p.chegou_em,
         case when p.status in ('oferta_escolhida','em_rota') and m.papel <> 'entregador' then p.token_entregador end,
         p.itens
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select p.status in ('oferta_escolhida','em_rota') as aberto) a
    left join revenda_membros e on e.id = p.entregador_membro_id
   where p.revenda_id = m.revenda_id
     and (p.status in ('oferta_escolhida','em_rota')
          or (p.status in ('entregue','cancelado')
              and coalesce(p.entregue_em, p.cancelado_em) > now() - interval '24 hours'))
     and (m.papel <> 'entregador' or p.entregador_membro_id = m.id)
   order by case when p.status in ('oferta_escolhida','em_rota') then 0 else 1 end, p.aceito_em;
end $$;

create or replace function public.atribuir_entregador(p_pedido_id uuid, p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro(array['dono','atendente']);
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.revenda_id is distinct from m.revenda_id then raise exception 'pedido_inexistente'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
  if p_membro_id is not null and not exists (
       select 1 from revenda_membros where id = p_membro_id and revenda_id = m.revenda_id and ativo) then
    raise exception 'membro_inexistente';
  end if;
  -- Trocar o entregador cancela o link que o anterior recebeu
  update pedidos set entregador_membro_id = p_membro_id,
                     token_entregador = case when p.entregador_membro_id is not null and p.entregador_membro_id is distinct from p_membro_id
                                             then public._token_hex() else token_entregador end
   where id = p.id;
  return json_build_object('ok', true);
end $$;

-- Avança a entrega. Usada pelo app (p_membro_id) e pelo link do entregador (nulo).
-- Repetir a etapa já feita não dá erro nem muda o horário.
create or replace function public._avancar_entrega(p_pedido_id uuid, p_etapa text, p_membro_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p pedidos;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
  if p_etapa = 'saiu' then
    update pedidos set status = 'em_rota', saiu_em = now(),
                       entregador_membro_id = coalesce(entregador_membro_id, p_membro_id)
     where id = p.id and status = 'oferta_escolhida';
  elsif p_etapa = 'chegou' then
    if p.status <> 'em_rota' then raise exception 'pedido_nao_editavel'; end if;
    update pedidos set chegou_em = now() where id = p.id and chegou_em is null;
  else
    raise exception 'acao_invalida';
  end if;
end $$;

create or replace function public._avancar_como_membro(p_pedido_id uuid, p_etapa text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro();
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.revenda_id is distinct from m.revenda_id then raise exception 'pedido_inexistente'; end if;
  if m.papel = 'entregador' and p.entregador_membro_id is distinct from m.id then raise exception 'sem_permissao'; end if;
  perform public._avancar_entrega(p.id, p_etapa, case when m.papel = 'entregador' then m.id end);
  return json_build_object('ok', true);
end $$;

create or replace function public.marcar_em_rota(p_pedido_id uuid)
returns json language sql security definer set search_path = public as $$
  select public._avancar_como_membro(p_pedido_id, 'saiu')
$$;

create or replace function public.marcar_chegada(p_pedido_id uuid)
returns json language sql security definer set search_path = public as $$
  select public._avancar_como_membro(p_pedido_id, 'chegou')
$$;

-- ---------------------------------------------------------------------
-- Lançamento de comissão (1 por pedido) e bloqueio por crédito
-- (definidas aqui porque confirmar_entrega depende delas; regras de
-- fatura ficam na migration de faturamento)
-- ---------------------------------------------------------------------
create or replace function public._recalcular_bloqueio(p_revenda_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_limite numeric;
  v_devedor numeric;
  v_atraso boolean;
  v_bloq boolean;
begin
  select limite_credito into v_limite from revendas where id = p_revenda_id;
  if not found then return false; end if;

  select coalesce(sum(valor), 0) into v_devedor from lancamentos
   where revenda_id = p_revenda_id and fatura_id is null;
  v_devedor := v_devedor + coalesce((select sum(valor_total) from faturas
                                      where revenda_id = p_revenda_id and status in ('aberta','vencida')), 0);

  v_atraso := exists (select 1 from faturas
                       where revenda_id = p_revenda_id and status in ('aberta','vencida')
                         and vencimento + cfg_num('carencia_dias', 2)::int < public._hoje_brt());

  v_bloq := v_atraso or v_devedor > v_limite;
  update revendas set bloqueada_financeiro = v_bloq
   where id = p_revenda_id and bloqueada_financeiro is distinct from v_bloq;
  return v_bloq;
end $$;

create or replace function public._criar_lancamento(p_pedido_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p pedidos;
begin
  select * into p from pedidos where id = p_pedido_id;
  insert into lancamentos (revenda_id, pedido_id, quantidade, valor)
  values (p.revenda_id, p.id, p.quantidade, public._comissao(p.valor)) -- a % do valor que o cliente pagou
  on conflict (pedido_id) do nothing;
  perform public._recalcular_bloqueio(p.revenda_id);
end $$;

-- ---------------------------------------------------------------------
-- confirmar_entrega: retorna json em vez de exception quando o código
-- está errado, para que tentativas_codigo não seja desfeito por rollback.
-- ---------------------------------------------------------------------
-- _confirmar_entrega é a regra; quem chama já conferiu a permissão (membro ou link).
create or replace function public._confirmar_entrega(p_pedido_id uuid, p_codigo text, p_lat double precision,
                                                     p_lng double precision, p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_max int := cfg_num('max_tentativas_codigo', 5)::int;
  v_tent int;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found then
    return json_build_object('ok', false, 'erro', 'pedido_inexistente');
  end if;
  if p.status = 'entregue' then
    return json_build_object('ok', false, 'erro', 'ja_entregue');
  end if;
  if p.status not in ('oferta_escolhida','em_rota') then
    return json_build_object('ok', false, 'erro', 'pedido_nao_editavel');
  end if;
  if p.travado_em is not null or p.tentativas_codigo >= v_max then
    return json_build_object('ok', false, 'erro', 'travado', 'restantes', 0);
  end if;

  if coalesce(regexp_replace(p_codigo, '[^0-9]', '', 'g'), '') <> p.codigo_entrega then
    v_tent := p.tentativas_codigo + 1;
    update pedidos set tentativas_codigo = v_tent,
                       travado_em = case when v_tent >= v_max then now() end
     where id = p.id;
    return json_build_object('ok', false,
                             'erro', case when v_tent >= v_max then 'travado' else 'codigo_incorreto' end,
                             'restantes', greatest(0, v_max - v_tent));
  end if;

  update pedidos set
    status = 'entregue',
    saiu_em = coalesce(saiu_em, now()),
    entregue_em = now(),
    entregue_por = case when p_membro_id is not null then auth.uid() end,
    entrega_lat = p_lat,
    entrega_lng = p_lng,
    entregador_membro_id = coalesce(entregador_membro_id, p_membro_id)
  where id = p.id;

  perform public._criar_lancamento(p.id);
  return json_build_object('ok', true);
end $$;

create or replace function public.confirmar_entrega(p_pedido_id uuid, p_codigo text,
                                                    p_lat double precision default null,
                                                    p_lng double precision default null)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro();
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.revenda_id is distinct from m.revenda_id then
    return json_build_object('ok', false, 'erro', 'pedido_inexistente');
  end if;
  if m.papel = 'entregador' and p.entregador_membro_id is distinct from m.id then
    return json_build_object('ok', false, 'erro', 'sem_permissao');
  end if;
  return public._confirmar_entrega(p.id, p_codigo, p_lat, p_lng, m.id);
end $$;

-- ---------------------------------------------------------------------
-- Desempenho (somente dono)
-- ---------------------------------------------------------------------
create or replace function public.desempenho_revenda()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; v json;
begin
  m := public._exigir_membro(array['dono']);

  with e as (
    select p.entregue_por, p.entregador_membro_id, p.tempo_prometido_min,
           extract(epoch from (p.entregue_em - p.aceito_em)) / 60.0 as real_min,
           row_number() over (order by p.entregue_em desc) as rn
      from pedidos p
     where p.revenda_id = m.revenda_id and p.status = 'entregue'
       and p.aceito_em is not null and p.entregue_em is not null
  ),
  blocos as (
    select case when rn <= 50 then 'atual' else 'anterior' end as bloco, *
      from e where rn <= 100
  ),
  resumo as (
    select bloco,
           count(*)::int as entregas,
           round((percentile_cont(0.5) within group (order by real_min))::numeric, 0) as mediana_min,
           round(100.0 * avg(case when real_min <= tempo_prometido_min then 1 else 0 end), 0) as pontualidade_pct,
           round((avg(real_min - tempo_prometido_min) filter (where real_min > tempo_prometido_min))::numeric, 0) as atraso_medio_min,
           round(avg(tempo_prometido_min)::numeric, 0) as prometido_medio_min
      from blocos group by bloco
  ),
  por_entregador as (
    select coalesce(mb.nome, mb.telefone, 'Sem registro') as entregador, mb.telefone,
           count(*)::int as entregas,
           round((percentile_cont(0.5) within group (order by b.real_min))::numeric, 0) as mediana_min,
           round(100.0 * avg(case when b.real_min <= b.tempo_prometido_min then 1 else 0 end), 0) as pontualidade_pct
      from blocos b
      left join revenda_membros mb on mb.id = b.entregador_membro_id
     where b.bloco = 'atual'
     group by mb.nome, mb.telefone
  )
  select json_build_object(
    'total_entregas', (select count(*) from e),
    'atual',    (select row_to_json(x) from resumo x where bloco = 'atual'),
    'anterior', (select row_to_json(x) from resumo x where bloco = 'anterior'),
    'por_entregador', coalesce((select json_agg(x order by x.entregas desc) from por_entregador x), '[]'::json),
    'cancelados_cliente_30d', (select count(*) from pedidos
                                where revenda_id = m.revenda_id and cancelado_por = 'cliente'
                                  and cancelado_em > now() - interval '30 days'),
    'trotes_30d', (select count(*) from pedidos
                    where revenda_id = m.revenda_id and cancelado_por = 'revenda_trote'
                      and cancelado_em > now() - interval '30 days'),
    'pendentes', public._pendentes_revenda(m.revenda_id)
  ) into v;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- Membros
-- ---------------------------------------------------------------------
-- Garante um usuário de Auth com este telefone (confirmado), para que o
-- login por OTP com shouldCreateUser:false funcione.
create or replace function public._garantir_usuario_telefone(p_telefone text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_tel text := public._normalizar_telefone(p_telefone); v_id uuid;
begin
  select id into v_id from auth.users where phone = v_tel;
  if v_id is not null then
    update auth.users set phone_confirmed_at = coalesce(phone_confirmed_at, now()) where id = v_id;
    return v_id;
  end if;

  v_id := gen_random_uuid();
  insert into auth.users (instance_id, id, aud, role, phone, phone_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change,
                          phone_change, phone_change_token, email_change_token_current, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_tel, now(),
          '{"provider":"phone","providers":["phone"]}'::jsonb, '{}'::jsonb, now(), now(),
          '', '', '', '', '', '', '', '');

  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'phone', v_tel), 'phone', null, now(), now());

  return v_id;
end $$;

create or replace function public._adicionar_membro(p_revenda_id uuid, p_telefone text, p_papel text, p_nome text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_tel text := public._normalizar_telefone(p_telefone);
  v_uid uuid;
  v_exist revenda_membros;
  v_id uuid;
begin
  if p_papel not in ('dono','atendente','entregador') then raise exception 'papel_invalido'; end if;

  select * into v_exist from revenda_membros where telefone = v_tel;
  if v_exist.id is not null then
    if v_exist.revenda_id <> p_revenda_id then raise exception 'telefone_em_outra_revenda'; end if;
    update revenda_membros set ativo = true, papel = p_papel, nome = coalesce(nullif(trim(p_nome), ''), nome)
     where id = v_exist.id;
    return v_exist.id;
  end if;

  v_uid := public._garantir_usuario_telefone(v_tel);
  if exists (select 1 from revenda_membros where user_id = v_uid) then
    raise exception 'telefone_em_outra_revenda';
  end if;

  insert into revenda_membros (revenda_id, user_id, telefone, papel, nome)
  values (p_revenda_id, v_uid, v_tel, p_papel, nullif(trim(p_nome), ''))
  returning id into v_id;
  return v_id;
end $$;

drop function if exists public.membros_da_revenda(); -- o retorno ganhou colunas (27)
create or replace function public.membros_da_revenda()
returns table (id uuid, telefone text, nome text, papel text, ativo boolean, criado_em timestamptz,
               ultimo_acesso timestamptz, sou_eu boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono','atendente']);
  return query
    select mb.id, mb.telefone, mb.nome, mb.papel, mb.ativo, mb.criado_em,
           (select max(a.ultimo_acesso_em) from acessos a where a.user_id = mb.user_id),
           mb.id = m.id
      from revenda_membros mb
     where mb.revenda_id = m.revenda_id
       and (m.papel = 'dono' or mb.ativo)
     order by mb.ativo desc, mb.papel, mb.criado_em;
end $$;

create or replace function public.adicionar_membro(p_telefone text, p_papel text, p_nome text default null)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_id uuid;
begin
  m := public._exigir_membro(array['dono']);
  v_id := public._adicionar_membro(m.revenda_id, p_telefone, p_papel, p_nome);
  return json_build_object('ok', true, 'membro_id', v_id);
end $$;

create or replace function public.alterar_papel_membro(p_membro_id uuid, p_papel text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if p_papel not in ('dono','atendente','entregador') then raise exception 'papel_invalido'; end if;
  select * into alvo from revenda_membros where id = p_membro_id and revenda_id = m.revenda_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;
  if alvo.papel = 'dono' and p_papel <> 'dono'
     and (select count(*) from revenda_membros where revenda_id = m.revenda_id and papel = 'dono' and ativo) <= 1 then
    raise exception 'ultimo_dono';
  end if;
  update revenda_membros set papel = p_papel where id = alvo.id;
  return json_build_object('ok', true);
end $$;

-- Desativa o membro e devolve o user_id (a Edge Function encerra as sessões).
-- Pode ser chamada pelo dono da revenda ou pelo admin.
create or replace function public.desativar_membro(p_membro_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  select * into alvo from revenda_membros where id = p_membro_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;

  if not public.is_admin() then
    m := public._exigir_membro(array['dono']);
    if alvo.revenda_id <> m.revenda_id then raise exception 'membro_inexistente'; end if;
    if alvo.id = m.id then raise exception 'nao_pode_desativar_a_si'; end if;
  end if;

  if alvo.papel = 'dono' and alvo.ativo
     and (select count(*) from revenda_membros where revenda_id = alvo.revenda_id and papel = 'dono' and ativo) <= 1 then
    raise exception 'ultimo_dono';
  end if;

  update revenda_membros set ativo = false where id = alvo.id;
  delete from push_subscriptions where user_id = alvo.user_id;
  update pedidos set entregador_membro_id = null
   where entregador_membro_id = alvo.id and status in ('oferta_escolhida','em_rota');
  return alvo.user_id;
end $$;

create or replace function public.reativar_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  if public.is_admin() then
    update revenda_membros set ativo = true where id = p_membro_id;
  else
    m := public._exigir_membro(array['dono']);
    update revenda_membros set ativo = true where id = p_membro_id and revenda_id = m.revenda_id;
  end if;
  if not found then raise exception 'membro_inexistente'; end if;
  return json_build_object('ok', true);
end $$;

-- Apaga sessões e refresh tokens (só service_role, via Edge Function)
create or replace function public._encerrar_sessoes(p_user_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from auth.refresh_tokens where user_id = p_user_id::text;
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- Push
-- ---------------------------------------------------------------------
create or replace function public.salvar_push(p_endpoint text, p_p256dh text, p_auth text)
returns json language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' then raise exception 'push_invalido'; end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
  return json_build_object('ok', true);
end $$;

-- Destinatários do push de um pedido novo (só service_role)
drop function if exists public.push_destinatarios(uuid);
create or replace function public.push_destinatarios(p_pedido_id uuid)
returns table (endpoint text, p256dh text, auth text, bairro text, quantidade int, distancia_km numeric, descricao text)
language sql stable security definer set search_path = public as $$
  select s.endpoint, s.p256dh, s.auth, t.bairro, p.quantidade,
         round(public.distancia_km(r.lat, r.lng, t.lat, t.lng)::numeric, 1), public._botijoes(p.itens, p.quantidade)
    from pedidos p
    join tags t on t.id = p.tag_id
    join revendas r on r.ativa and not r.bloqueada_financeiro
                   and r.atendendo and public._no_horario(r.horarios)
                   and public._vende_tudo(r.tipos_botijao, p.itens)
                   and public.distancia_km(r.lat, r.lng, t.lat, t.lng) <= least(r.raio_km, p.raio_km)
    join revenda_membros mb on mb.revenda_id = r.id and mb.ativo and mb.papel in ('dono','atendente')
    join push_subscriptions s on s.user_id = mb.user_id
   where p.id = p_pedido_id and p.status = 'aguardando_ofertas'
$$;


-- >>>>> 20261214000500_rpc_admin_faturamento.sql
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
    -- pedidos_feed não vai mais para o Realtime: os depósitos recebem o aviso pelo canal "rede" (migration 23)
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


-- >>>>> 20261214000600_importar_prospects.sql
-- =====================================================================
-- Butigás · 06 · Importação de prospects pela busca do app (ANP + Receita)
-- O admin busca no app as revendas de GLP autorizadas pela ANP, confirma
-- o CNAE 4784-9/00 na Receita (BrasilAPI) e importa aqui.
-- Nunca muda o status de quem já existe: um "descartado" (pediu para não
-- ser contatado) continua descartado.
-- =====================================================================
create or replace function public.admin_importar_prospects(p_itens jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  it jsonb;
  v_cnpj text;
  v_ins int := 0;
  v_upd int := 0;
  v_ign int := 0;
  v_novo boolean;
begin
  perform public._exigir_admin();
  if jsonb_typeof(p_itens) is distinct from 'array' then raise exception 'dados_invalidos'; end if;
  if jsonb_array_length(p_itens) > 1000 then raise exception 'muitos_itens'; end if;

  for it in select * from jsonb_array_elements(p_itens) loop
    v_cnpj := regexp_replace(coalesce(it->>'cnpj', ''), '[^0-9]', '', 'g');
    if v_cnpj !~ '^[0-9]{14}$'
       or coalesce(it->>'regiao', '') not in ('BH','Itabira')
       or coalesce(it->>'cnae_origem', '') not in ('principal','secundario')
       or coalesce(trim(it->>'municipio'), '') = '' then
      v_ign := v_ign + 1;
      continue;
    end if;

    insert into prospects (cnpj, razao_social, nome_fantasia, cnae_origem, regiao, municipio, bairro, endereco, cep,
                           telefone1, telefone2, email, data_inicio_atividade, ativo_receita, registro_anp, anp_verificado)
    values (v_cnpj,
            nullif(trim(it->>'razao_social'), ''),
            nullif(trim(it->>'nome_fantasia'), ''),
            it->>'cnae_origem',
            it->>'regiao',
            trim(it->>'municipio'),
            nullif(trim(it->>'bairro'), ''),
            nullif(trim(it->>'endereco'), ''),
            nullif(regexp_replace(coalesce(it->>'cep', ''), '[^0-9]', '', 'g'), ''),
            nullif(regexp_replace(coalesce(it->>'telefone1', ''), '[^0-9]', '', 'g'), ''),
            nullif(regexp_replace(coalesce(it->>'telefone2', ''), '[^0-9]', '', 'g'), ''),
            nullif(lower(trim(it->>'email')), ''),
            case when it->>'data_inicio_atividade' ~ '^\d{4}-\d{2}-\d{2}$' then (it->>'data_inicio_atividade')::date end,
            true,
            nullif(trim(it->>'registro_anp'), ''),
            nullif(trim(it->>'registro_anp'), '') is not null)
    on conflict (cnpj) do update set
      -- só completa o que está vazio; status, observações e descarte ficam como estão
      razao_social          = coalesce(prospects.razao_social, excluded.razao_social),
      nome_fantasia         = coalesce(prospects.nome_fantasia, excluded.nome_fantasia),
      bairro                = coalesce(prospects.bairro, excluded.bairro),
      endereco              = coalesce(prospects.endereco, excluded.endereco),
      cep                   = coalesce(prospects.cep, excluded.cep),
      telefone1             = coalesce(prospects.telefone1, excluded.telefone1),
      telefone2             = coalesce(prospects.telefone2, excluded.telefone2),
      email                 = coalesce(prospects.email, excluded.email),
      data_inicio_atividade = coalesce(prospects.data_inicio_atividade, excluded.data_inicio_atividade),
      ativo_receita         = true,
      registro_anp          = coalesce(excluded.registro_anp, prospects.registro_anp),
      anp_verificado        = prospects.anp_verificado or excluded.anp_verificado
    returning (xmax = 0) into v_novo;

    if v_novo then v_ins := v_ins + 1; else v_upd := v_upd + 1; end if;
  end loop;

  return json_build_object('inseridos', v_ins, 'atualizados', v_upd, 'ignorados', v_ign);
end $$;

revoke execute on function public.admin_importar_prospects(jsonb) from public, anon, authenticated;
grant execute on function public.admin_importar_prospects(jsonb) to authenticated;


-- >>>>> 20261214000700_notificacoes.sql
-- =====================================================================
-- Butigás · 07 · Notificações (sininho) para clientes, revendas e admin
-- Cada aviso vai para um usuário (user_id). Os gatilhos abaixo geram os
-- avisos a partir dos eventos do app; o frontend lê a tabela (RLS: só as
-- próprias) e recebe as novas pelo Realtime.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

create table if not exists public.notificacoes (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null references auth.users(id) on delete cascade,
  tipo      text not null,
  titulo    text not null,
  corpo     text,
  link      text,
  lida_em   timestamptz,
  criado_em timestamptz not null default now()
);
create index if not exists notificacoes_user_idx on public.notificacoes (user_id, criado_em desc);
create index if not exists notificacoes_nao_lidas_idx on public.notificacoes (user_id) where lida_em is null;

alter table public.notificacoes enable row level security;
drop policy if exists notificacoes_proprias on public.notificacoes;
create policy notificacoes_proprias on public.notificacoes for select to authenticated
  using (user_id = auth.uid());

revoke all on public.notificacoes from anon, authenticated;
grant select on public.notificacoes to authenticated;

-- ---------------------------------------------------------------------
-- Auxiliares
-- ---------------------------------------------------------------------
create or replace function public._moeda(v numeric)
returns text language sql immutable as $$
  select 'R$ ' || replace(to_char(coalesce(v, 0), 'FM999G990D00'), '.', ',')
$$;

drop function if exists public._botijoes(int);

create or replace function public._notificar(p_user uuid, p_tipo text, p_titulo text, p_corpo text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into notificacoes (user_id, tipo, titulo, corpo, link)
  select p_user, p_tipo, p_titulo, p_corpo, p_link where p_user is not null
$$;

create or replace function public._notificar_revenda(p_revenda uuid, p_papeis text[], p_tipo text,
                                                     p_titulo text, p_corpo text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into notificacoes (user_id, tipo, titulo, corpo, link)
  select m.user_id, p_tipo, p_titulo, p_corpo, p_link
    from revenda_membros m
   where m.revenda_id = p_revenda and m.ativo and m.papel = any (p_papeis)
$$;

create or replace function public._notificar_admins(p_tipo text, p_titulo text, p_corpo text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into notificacoes (user_id, tipo, titulo, corpo, link)
  select a.user_id, p_tipo, p_titulo, p_corpo, p_link from admins a
$$;

-- ---------------------------------------------------------------------
-- Gatilhos. Um erro aqui nunca derruba o pedido: vira só um aviso no log.
-- ---------------------------------------------------------------------

-- Pedido novo ou raio ampliado (sinal em pedidos_feed) -> donos e atendentes das
-- revendas atendendo no anel que acabou de abrir (as de dentro já foram avisadas)
create or replace function public._notif_pedido_novo() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in
    select rv.id as revenda_id, t.bairro, p.quantidade, p.itens,
           round(public.distancia_km(rv.lat, rv.lng, t.lat, t.lng)::numeric, 1) as km
      from pedidos p
      join tags t on t.id = p.tag_id
      join revendas rv on rv.ativa and not rv.bloqueada_financeiro
                      and rv.atendendo and public._no_horario(rv.horarios)
                      and public._vende_tudo(rv.tipos_botijao, p.itens)
                      and (new.raio_de = 0 or public.distancia_km(rv.lat, rv.lng, t.lat, t.lng) > new.raio_de)
                      and public.distancia_km(rv.lat, rv.lng, t.lat, t.lng) <= least(rv.raio_km, coalesce(new.raio_ate, p.raio_km))
     where p.id = new.pedido_id
  loop
    perform public._notificar_revenda(r.revenda_id, array['dono','atendente'], 'pedido_novo',
      'Novo pedido perto de você',
      public._botijoes(r.itens, r.quantidade) || ' em ' || coalesce(r.bairro, 'bairro não informado') || ' · '
        || replace(r.km::text, '.', ',') || ' km. Envie sua oferta em até '
        || cfg_num('janela_ofertas_min', 3)::int || ' min.',
      '/empresa');
  end loop;
  return null;
exception when others then
  raise warning 'notificação de pedido novo falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_pedido_novo on public.pedidos_feed;
create trigger notif_pedido_novo after insert on public.pedidos_feed
  for each row execute function public._notif_pedido_novo();

-- Oferta nova -> cliente; oferta recusada (cliente escolheu outra) -> revenda
create or replace function public._notif_ofertas() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_user uuid; v_cod text; v_rev text; v_bairro text;
begin
  if tg_op = 'INSERT' then
    select t.user_id, t.codigo into v_user, v_cod
      from pedidos p join tags t on t.id = p.tag_id where p.id = new.pedido_id;
    select nome into v_rev from revendas where id = new.revenda_id;
    perform public._notificar(v_user, 'oferta_nova', 'Nova oferta para o seu pedido',
      coalesce(v_rev, 'Um depósito') || ' oferece ' || public._moeda(new.valor)
        || ' e chega em até ' || new.tempo_estimado_min || ' min.',
      '/t/' || v_cod);
  elsif new.status = 'recusada' and old.status = 'pendente' then
    select t.bairro into v_bairro from pedidos p join tags t on t.id = p.tag_id where p.id = new.pedido_id;
    perform public._notificar_revenda(new.revenda_id, array['dono','atendente'], 'oferta_recusada',
      'O cliente escolheu outra oferta',
      'Pedido em ' || coalesce(v_bairro, 'bairro não informado') || '. Sua oferta de '
        || public._moeda(new.valor) || ' não foi a escolhida.',
      '/empresa');
  end if;
  return null;
exception when others then
  raise warning 'notificação de oferta falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_ofertas on public.ofertas;
create trigger notif_ofertas after insert or update of status on public.ofertas
  for each row execute function public._notif_ofertas();

-- Mudanças do pedido -> cliente, revenda, entregador e admin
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
      perform public._notificar(t.user_id, 'aceito', 'Pedido confirmado',
        coalesce(v_rev, 'O depósito') || ' vai levar o seu gás em até ' || new.tempo_prometido_min || ' min. Tenha o código de entrega em mãos.', v_link_cli);
      perform public._notificar_revenda(new.revenda_id, array['dono','atendente'], 'oferta_aceita',
        'Sua oferta foi aceita!',
        public._botijoes(new.itens, new.quantidade) || ' em ' || coalesce(t.bairro, 'bairro não informado')
          || ' por ' || public._moeda(new.valor) || '. Prazo: ' || new.tempo_prometido_min || ' min.',
        '/empresa/entregas');

    elsif new.status = 'em_rota' then
      perform public._notificar(t.user_id, 'em_rota', 'Seu gás saiu para entrega',
        coalesce(v_rev, 'O depósito') || ' está a caminho. Tenha o código de entrega em mãos.', v_link_cli);

    elsif new.status = 'entregue' then
      perform public._notificar(t.user_id, 'entregue', 'Gás entregue',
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
          'Nenhuma oferta foi escolhida a tempo. Peça de novo para receber ofertas novas.', v_link_cli);
      else
        perform public._notificar(t.user_id, 'expirado', 'Nenhum depósito respondeu',
          'Não chegaram ofertas para o seu pedido. Tente de novo em alguns minutos.', v_link_cli);
      end if;
    end if;
  end if;

  -- Entregador na porta
  if old.chegou_em is null and new.chegou_em is not null and new.status = 'em_rota' then
    perform public._notificar(t.user_id, 'chegou', 'O entregador chegou!',
      'O gás está na sua porta. Informe o código de entrega ao entregador.', v_link_cli);
  end if;

  -- Entrega travada por código errado
  if old.travado_em is null and new.travado_em is not null then
    perform public._notificar_admins('travado', 'Entrega travada',
      'Código errado ' || new.tentativas_codigo || ' vezes no pedido de ' || coalesce(v_rev, 'um depósito')
        || ' em ' || coalesce(t.bairro, 'bairro não informado') || '. Resolva na visão geral.',
      '/admin');
  end if;

  -- Entregador atribuído
  if new.entregador_membro_id is not null
     and new.entregador_membro_id is distinct from old.entregador_membro_id
     and new.status in ('oferta_escolhida','em_rota') then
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

drop trigger if exists notif_pedido on public.pedidos;
create trigger notif_pedido after update on public.pedidos
  for each row execute function public._notif_pedido();

-- Faturas -> dono (fechada, vencida, paga) e admin (vencida)
create or replace function public._notif_fatura() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_rev text;
begin
  select nome into v_rev from revendas where id = new.revenda_id;
  if tg_op = 'INSERT' then
    perform public._notificar_revenda(new.revenda_id, array['dono'], 'fatura', 'Fatura da semana fechada',
      public._moeda(new.valor_total) || ' · vence em ' || to_char(new.vencimento, 'DD/MM') || '. Pague pelo Pix no Financeiro.',
      '/empresa/financeiro');
  elsif new.status is distinct from old.status then
    if new.status = 'vencida' then
      perform public._notificar_revenda(new.revenda_id, array['dono'], 'fatura_vencida', 'Fatura vencida',
        public._moeda(new.valor_total) || ' venceu em ' || to_char(new.vencimento, 'DD/MM')
          || '. Pague para não ter o depósito bloqueado.',
        '/empresa/financeiro');
      perform public._notificar_admins('fatura_vencida', 'Fatura vencida',
        coalesce(v_rev, 'Depósito') || ' · ' || public._moeda(new.valor_total)
          || ' · venceu em ' || to_char(new.vencimento, 'DD/MM') || '.',
        '/admin/faturas');
    elsif new.status = 'paga' then
      perform public._notificar_revenda(new.revenda_id, array['dono'], 'fatura_paga', 'Pagamento confirmado',
        'Recebemos ' || public._moeda(new.valor_total) || '. Obrigado!', '/empresa/financeiro');
    end if;
  end if;
  return null;
exception when others then
  raise warning 'notificação de fatura falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_fatura on public.faturas;
create trigger notif_fatura after insert or update of status on public.faturas
  for each row execute function public._notif_fatura();

-- Bloqueio financeiro -> dono e admin
create or replace function public._notif_bloqueio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.bloqueada_financeiro and not old.bloqueada_financeiro then
    perform public._notificar_revenda(new.id, array['dono','atendente'], 'bloqueio', 'Depósito bloqueado',
      'Há pendência financeira: vocês não recebem pedidos novos até o pagamento.', '/empresa/financeiro');
    perform public._notificar_admins('bloqueio', 'Depósito bloqueado',
      new.nome || ' foi bloqueado por pendência financeira.', '/admin/revendas');
  elsif old.bloqueada_financeiro and not new.bloqueada_financeiro then
    perform public._notificar_revenda(new.id, array['dono','atendente'], 'desbloqueio', 'Depósito liberado',
      'A pendência foi resolvida: vocês voltam a receber pedidos.', '/empresa');
  end if;
  return null;
exception when others then
  raise warning 'notificação de bloqueio falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_bloqueio on public.revendas;
create trigger notif_bloqueio after update of bloqueada_financeiro on public.revendas
  for each row execute function public._notif_bloqueio();

-- Código OTP aguardando envio manual -> admin
create or replace function public._notif_otp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo = 'empresa_negado' then return null; end if; -- tem aviso próprio, com o motivo
  perform public._notificar_admins('otp', 'Código aguardando envio',
    'Celular final ' || right(new.telefone, 4) || ' está esperando o código de verificação.', '/admin/otp');
  return null;
exception when others then
  raise warning 'notificação de OTP falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_otp on public.otp_pendentes;
create trigger notif_otp after insert on public.otp_pendentes
  for each row execute function public._notif_otp();

-- Ímã bloqueado por trotes -> admin
create or replace function public._notif_tag() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'bloqueada' and old.status <> 'bloqueada' and new.trotes > old.trotes then
    perform public._notificar_admins('tag_bloqueada', 'Cliente bloqueado por trotes',
      coalesce(nullif(new.nome_cliente, ''), 'Um cliente') || ' (' || coalesce(new.bairro, 'sem bairro') || ') chegou a '
        || new.trotes || ' trotes e foi bloqueado.', '/admin');
  end if;
  return null;
exception when others then
  raise warning 'notificação de ímã falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_tag on public.tags;
create trigger notif_tag after update of status on public.tags
  for each row execute function public._notif_tag();

-- ---------------------------------------------------------------------
-- RPC: marcar como lidas (todas quando p_ids é nulo)
-- ---------------------------------------------------------------------
create or replace function public.marcar_notificacoes_lidas(p_ids uuid[] default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  update notificacoes set lida_em = now()
   where user_id = auth.uid() and lida_em is null and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end $$;

-- Limpeza: lidas há mais de 30 dias e qualquer uma com mais de 90 dias
create or replace function public._limpar_notificacoes()
returns void language sql security definer set search_path = public as $$
  delete from notificacoes
   where (lida_em is not null and lida_em < now() - interval '30 days')
      or criado_em < now() - interval '90 days';
$$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('butigas-limpar-notificacoes', '15 7 * * *', 'select public._limpar_notificacoes()');
  end if;
end $$;

-- Realtime: o sininho recebe as novas na hora
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notificacoes') then
    alter publication supabase_realtime add table public.notificacoes;
  end if;
end $$;

-- Grants: as auxiliares e os gatilhos ficam fechados; só o "marcar como lidas" é público para logados
revoke execute on function
  public._moeda(numeric),
  public._botijoes(jsonb, int),
  public._notificar(uuid, text, text, text, text),
  public._notificar_revenda(uuid, text[], text, text, text, text),
  public._notificar_admins(text, text, text, text),
  public._notif_pedido_novo(),
  public._notif_ofertas(),
  public._notif_pedido(),
  public._notif_fatura(),
  public._notif_bloqueio(),
  public._notif_otp(),
  public._notif_tag(),
  public._limpar_notificacoes(),
  public.marcar_notificacoes_lidas(uuid[])
  from public, anon, authenticated;
grant execute on function public.marcar_notificacoes_lidas(uuid[]) to authenticated;


-- >>>>> 20261214000800_convite_empresa.sql
-- =====================================================================
-- Butigás · 08 · Prospecção manual e confirmação pela própria empresa
-- 1) O admin cadastra nome, endereço e telefone (achados no Google).
-- 2) Envia o convite pelo WhatsApp (admin_convidar_prospect).
-- 3) A empresa entra em /empresa com o telefone e o código recebido no
--    WhatsApp e, só com isso, vira revenda. CNPJ e registro ANP o admin completa depois.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

alter table public.prospects alter column cnpj drop not null;
alter table public.prospects add column if not exists convidado_em timestamptz;
-- Revenda confirmada pelo código pode ainda não ter estes dados
alter table public.revendas alter column cnpj drop not null;
alter table public.revendas alter column registro_anp drop not null;

-- Só dígitos, sem o 55 (DDD + número), para comparar telefones
create or replace function public._tel_curto(p text)
returns text language sql immutable as $$
  select case when d ~ '^55[0-9]{10,11}$' then substr(d, 3) else d end
    from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x
$$;

create or replace function public._cnpj_valido(p text)
returns boolean language plpgsql immutable as $$
declare
  pesos int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
  s int; r int;
begin
  if p !~ '^[0-9]{14}$' or p ~ '^([0-9])\1{13}$' then return false; end if;
  for dv in 0..1 loop
    s := 0;
    for i in 1..(12 + dv) loop
      s := s + substr(p, i, 1)::int * pesos[i + 1 - dv];
    end loop;
    r := s % 11;
    if substr(p, 13 + dv, 1)::int <> (case when r < 2 then 0 else 11 - r end) then return false; end if;
  end loop;
  return true;
end $$;

-- ---------------------------------------------------------------------
-- Admin: cadastrar e convidar
-- ---------------------------------------------------------------------
create or replace function public.admin_adicionar_prospect(
  p_nome text, p_endereco text, p_telefone text, p_municipio text, p_regiao text,
  p_bairro text default null, p_cep text default null,
  p_lat double precision default null, p_lng double precision default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_tel text; v_status text; v_id uuid;
begin
  perform public._exigir_admin();
  if coalesce(trim(p_nome), '') = '' or coalesce(trim(p_endereco), '') = ''
     or coalesce(trim(p_municipio), '') = '' or coalesce(p_regiao, '') not in ('BH','Itabira') then
    raise exception 'dados_invalidos';
  end if;
  v_tel := public._tel_curto(public._normalizar_telefone(p_telefone));

  -- Quem pediu para não ser contatado não volta para a lista
  select status_prospeccao into v_status from prospects
   where v_tel in (public._tel_curto(telefone1), public._tel_curto(telefone2))
   order by (status_prospeccao = 'descartado') desc limit 1;
  if v_status = 'descartado' then raise exception 'prospect_descartado'; end if;
  if v_status is not null then raise exception 'prospect_duplicado'; end if;
  if exists (select 1 from revenda_membros where telefone = '55' || v_tel) then
    raise exception 'telefone_em_outra_revenda';
  end if;

  insert into prospects (nome_fantasia, endereco, telefone1, municipio, regiao, bairro, cep, lat, lng, geocodificado_em)
  values (trim(p_nome), trim(p_endereco), v_tel, trim(p_municipio), p_regiao, nullif(trim(coalesce(p_bairro, '')), ''),
          nullif(regexp_replace(coalesce(p_cep, ''), '[^0-9]', '', 'g'), ''),
          p_lat, p_lng, case when p_lat is not null then now() end)
  returning id into v_id;
  return json_build_object('ok', true, 'prospect_id', v_id);
end $$;

-- Libera o telefone para entrar em /empresa (o login só aceita números conhecidos)
create or replace function public.admin_convidar_prospect(p_prospect_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare pr prospects; v_tel text;
begin
  perform public._exigir_admin();
  select * into pr from prospects where id = p_prospect_id for update;
  if not found then raise exception 'prospect_inexistente'; end if;
  if pr.status_prospeccao = 'descartado' then raise exception 'prospect_descartado'; end if;
  if pr.revenda_id is not null then raise exception 'prospect_ja_convertido'; end if;
  v_tel := public._normalizar_telefone(coalesce(nullif(pr.telefone1, ''), pr.telefone2));
  if exists (select 1 from revenda_membros where telefone = v_tel) then raise exception 'telefone_em_outra_revenda'; end if;
  perform public._garantir_usuario_telefone(v_tel);
  update prospects set convidado_em = now() where id = pr.id;
  return json_build_object('ok', true, 'telefone', v_tel);
end $$;

-- ---------------------------------------------------------------------
-- Empresa: ver o convite e confirmar o cadastro
-- ---------------------------------------------------------------------
-- Convite do usuário atual, pelo telefone que ele provou ter (código do WhatsApp)
create or replace function public._meu_convite()
returns public.prospects language sql stable security definer set search_path = public as $$
  select p.*
    from prospects p
    join auth.users u on u.id = auth.uid() and u.phone_confirmed_at is not null and coalesce(u.phone, '') <> ''
   where p.convidado_em is not null and p.revenda_id is null and p.status_prospeccao <> 'descartado'
     and public._tel_curto(coalesce(nullif(p.telefone1, ''), p.telefone2)) = public._tel_curto(u.phone)
     and not exists (select 1 from revenda_membros m where m.user_id = u.id)
   order by p.convidado_em desc limit 1
$$;

create or replace function public.meu_convite()
returns json language plpgsql stable security definer set search_path = public as $$
declare pr prospects;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  select * into pr from public._meu_convite();
  if pr.id is null then return null; end if;
  return json_build_object('nome', coalesce(pr.nome_fantasia, pr.razao_social), 'endereco', pr.endereco,
                           'bairro', pr.bairro, 'municipio', pr.municipio,
                           'cep', pr.cep, 'tem_posicao', pr.lat is not null and pr.lng is not null,
                           'telefone', coalesce(nullif(pr.telefone1, ''), pr.telefone2));
end $$;

-- Entrar com o código já confirma a empresa: o app chama esta função logo depois do login.
-- A posição só é pedida quando a prospecção ainda não tem uma. CNPJ e registro ANP ficam
-- para o admin completar em Revendas.
drop function if exists public.confirmar_cadastro_empresa(text, text, text, text, double precision, double precision, text);
create or replace function public.aceitar_convite(
  p_lat double precision default null, p_lng double precision default null,
  p_endereco text default null, p_bairro text default null)
returns json language plpgsql security definer set search_path = public as $$
declare pr prospects; v_cnpj text; v_rev uuid; v_tel text; v_lat double precision; v_lng double precision; v_nome text;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  select * into pr from public._meu_convite();
  if pr.id is null then raise exception 'convite_inexistente'; end if;
  perform 1 from prospects where id = pr.id and revenda_id is null for update;
  if not found then raise exception 'convite_inexistente'; end if;

  if p_lat is not null and p_lng is not null then v_lat := p_lat; v_lng := p_lng;
  else v_lat := pr.lat; v_lng := pr.lng; end if;
  if v_lat is null or v_lng is null or v_lat not between -34 and 6 or v_lng not between -74 and -34 then
    raise exception 'localizacao_obrigatoria';
  end if;
  if coalesce(trim(p_endereco), '') <> '' then
    pr.endereco := trim(p_endereco); pr.bairro := nullif(trim(coalesce(p_bairro, '')), '');
  end if;
  v_nome := coalesce(pr.nome_fantasia, pr.razao_social, 'Revenda');
  v_cnpj := case when public._cnpj_valido(pr.cnpj) and not exists (select 1 from revendas where cnpj = pr.cnpj) then pr.cnpj end;
  v_tel := public._normalizar_telefone(coalesce(nullif(pr.telefone1, ''), pr.telefone2));

  insert into revendas (nome, cnpj, registro_anp, telefone_principal, endereco, municipio, regiao,
                        lat, lng, raio_km, limite_credito, prospect_id)
  values (v_nome, v_cnpj, nullif(trim(coalesce(pr.registro_anp, '')), ''), v_tel,
          nullif(concat_ws(' - ', pr.endereco, pr.bairro), ''), pr.municipio, pr.regiao,
          v_lat, v_lng, 20, cfg_num('limite_credito_padrao', 300), pr.id)
  returning id into v_rev;
  perform public._adicionar_membro(v_rev, v_tel, 'dono', null);

  update prospects set status_prospeccao = 'cadastrado', revenda_id = v_rev,
                       endereco = pr.endereco, bairro = pr.bairro, lat = v_lat, lng = v_lng
   where id = pr.id;

  perform public._notificar_admins('cadastro', 'Novo depósito confirmado',
    v_nome || ' (' || pr.municipio || ') entrou com o código e já recebe pedidos.'
      || case when v_cnpj is null or coalesce(trim(pr.registro_anp), '') = ''
              then ' Complete o CNPJ e o registro ANP.' else '' end, '/admin/revendas');
  return json_build_object('ok', true, 'revenda_id', v_rev);
end $$;

-- ---------------------------------------------------------------------
-- Send SMS Hook em Postgres: o código pedido no login aparece em /admin/otp
-- para você enviar pelo WhatsApp. Ligue em Authentication > Hooks >
-- Send SMS hook > Postgres > public.hook_enviar_sms.
-- (Para envio automático pela WhatsApp Cloud API, use a Edge Function enviar-otp.)
-- ---------------------------------------------------------------------
create or replace function public.hook_enviar_sms(event jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_tel text; v_cod text; r json;
begin
  v_tel := coalesce(nullif(event #>> '{sms,phone}', ''), nullif(event #>> '{user,new_phone}', ''), event #>> '{user,phone}');
  v_cod := event #>> '{sms,otp}';
  if coalesce(v_tel, '') = '' or coalesce(v_cod, '') = '' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'Telefone ou código ausente'));
  end if;
  r := public.registrar_otp(v_tel, v_cod, event #>> '{sms,sms_type}');
  if not (r ->> 'ok')::boolean then
    return jsonb_build_object('error', jsonb_build_object('http_code', 429, 'message', 'too many requests'));
  end if;
  return '{}'::jsonb;
end $$;

revoke execute on function
  public._tel_curto(text), public._cnpj_valido(text), public._meu_convite(), public.meu_convite(),
  public.admin_adicionar_prospect(text, text, text, text, text, text, text, double precision, double precision),
  public.admin_convidar_prospect(uuid),
  public.aceitar_convite(double precision, double precision, text, text),
  public.hook_enviar_sms(jsonb)
  from public, anon, authenticated;
grant execute on function
  public.meu_convite(),
  public.admin_adicionar_prospect(text, text, text, text, text, text, text, double precision, double precision),
  public.admin_convidar_prospect(uuid),
  public.aceitar_convite(double precision, double precision, text, text)
  to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant execute on function public.hook_enviar_sms(jsonb) to supabase_auth_admin;
  end if;
end $$;


-- >>>>> 20261214000900_codigo_acesso.sql
-- =====================================================================
-- Butigás · 09 · Código de acesso da empresa enviado pelo admin
-- Não depende do provedor Phone nem do hook de SMS: o banco gera o código,
-- o admin envia pelo WhatsApp e a empresa digita em /empresa/login.
-- Código de 6 dígitos: o último gerado vale até ser pedido outro e trava em 5 erros seguidos.
--
-- Como vira login: ao acertar o código, a conta recebe uma senha aleatória
-- nova, devolvida uma única vez ao app, que entra com ela na mesma hora.
-- A senha nunca é mostrada nem guardada, e o e-mail é interno (.invalid).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.codigos_empresa (
  telefone   text primary key check (telefone ~ '^55[0-9]{10,11}$'),
  codigo     text not null check (codigo ~ '^[0-9]{6}$'),
  tentativas int not null default 0,
  criado_em  timestamptz not null default now(),
  expira_em  timestamptz not null default 'infinity'
);
-- Antes o código vencia em 24 horas; os que ainda valiam passam a valer até pedirem outro
alter table public.codigos_empresa alter column expira_em set default 'infinity';
update public.codigos_empresa set expira_em = 'infinity' where expira_em > now() and expira_em <> 'infinity';
-- Ninguém lê nem escreve direto: só as funções abaixo
alter table public.codigos_empresa enable row level security;
revoke all on public.codigos_empresa from anon, authenticated;

create or replace function public._email_interno(p_telefone text)
returns text language sql immutable as $$ select p_telefone || '@empresa.butigas.invalid' $$;

-- Celular com e sem o 9 depois do DDD é o mesmo número: "31 9 8888-7777" = "31 8888-7777"
create or replace function public._chave_tel(p text)
returns text language sql immutable as $$
  select regexp_replace(public._tel_curto(p), '^([0-9]{2})9([6-9][0-9]{7})$', '\1\2')
$$;

-- O número como está cadastrado: igual ao digitado ou, se não houver, o mesmo com ou sem o 9
create or replace function public._telefone_cadastrado(p_telefone text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select x.tel from (
       select m.telefone as tel, 0 as ordem from revenda_membros m
       union all
       select '55' || public._tel_curto(coalesce(nullif(p.telefone1, ''), p.telefone2)), case when p.status_prospeccao = 'descartado' then 2 else 1 end
         from prospects p where p.revenda_id is null) x
      where public._chave_tel(x.tel) = public._chave_tel(p_telefone) and x.tel ~ '^55[0-9]{10,11}$'
      order by x.tel <> p_telefone, x.ordem limit 1),
    p_telefone)
$$;

-- Conta que não pode entrar por código: admin ou conta com e-mail de verdade
create or replace function public._conta_protegida(p_telefone text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from auth.users u
                  where u.phone = p_telefone
                    and (coalesce(u.email, '') not in ('', public._email_interno(p_telefone))
                         or exists (select 1 from admins a where a.user_id = u.id)))
$$;

create or replace function public._gerar_codigo_empresa(p_telefone text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_cod text; b bytea := extensions.gen_random_bytes(4);
begin
  if public._conta_protegida(p_telefone) then raise exception 'telefone_de_outra_conta'; end if;
  v_cod := lpad(((get_byte(b,0)::bigint * 16777216 + get_byte(b,1) * 65536 + get_byte(b,2) * 256 + get_byte(b,3)) % 1000000)::text, 6, '0');
  delete from codigos_empresa where expira_em < now();
  insert into codigos_empresa (telefone, codigo) values (p_telefone, v_cod)
  on conflict (telefone) do update set codigo = excluded.codigo, tentativas = 0, criado_em = now(), expira_em = excluded.expira_em;
  -- Pedidos anteriores saem da fila do admin: o código deles não vale mais
  update otp_pendentes set tipo = 'empresa_trocado' where telefone = p_telefone and tipo in ('empresa', 'empresa_negado');
  return json_build_object('ok', true, 'telefone', p_telefone, 'codigo', v_cod);
end $$;

-- O admin envia o código que está valendo; só gera outro se não houver ou se travou
create or replace function public._codigo_atual_empresa(p_telefone text)
returns json language plpgsql security definer set search_path = public as $$
declare v_cod text;
begin
  if public._conta_protegida(p_telefone) then raise exception 'telefone_de_outra_conta'; end if;
  select codigo into v_cod from codigos_empresa where telefone = p_telefone and tentativas < 5 and expira_em > now();
  if v_cod is null then return public._gerar_codigo_empresa(p_telefone); end if;
  return json_build_object('ok', true, 'telefone', p_telefone, 'codigo', v_cod);
end $$;

-- Código para um membro que já pode entrar; senão, diz o motivo
create or replace function public._codigo_do_membro(m public.revenda_membros)
returns json language plpgsql security definer set search_path = public as $$
begin
  if m.id is null then raise exception 'membro_inexistente'; end if;
  if not m.ativo then raise exception 'membro_desativado'; end if;
  if not exists (select 1 from revendas where id = m.revenda_id and ativa) then raise exception 'revenda_desativada'; end if;
  return public._codigo_atual_empresa(m.telefone);
end $$;

-- Empresa da prospecção (também vale como convite). Se ela já é revenda, o código é o do
-- membro com este telefone ou, se o telefone mudou, o do dono
create or replace function public.admin_codigo_prospect(p_prospect_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare v json; pr prospects; m revenda_membros; v_tel text;
begin
  perform public._exigir_admin();
  select * into pr from prospects where id = p_prospect_id;
  if pr.id is not null and pr.status_prospeccao <> 'descartado' then
    v_tel := coalesce(nullif(pr.telefone1, ''), pr.telefone2);
    select * into m from revenda_membros x
     where (pr.revenda_id is null or x.revenda_id = pr.revenda_id) and public._chave_tel(x.telefone) = public._chave_tel(v_tel)
     order by x.ativo desc, public._tel_curto(x.telefone) <> public._tel_curto(v_tel) limit 1;
    if pr.revenda_id is not null and (m.id is null or not m.ativo) then
      select * into m from revenda_membros x where x.revenda_id = pr.revenda_id and x.papel = 'dono'
       order by x.ativo desc, x.criado_em limit 1;
    end if;
    if m.id is not null or pr.revenda_id is not null then return public._codigo_do_membro(m); end if;
  end if;
  v := public.admin_convidar_prospect(p_prospect_id);
  return public._codigo_atual_empresa(v ->> 'telefone');
end $$;

-- Membro de revenda já cadastrada (entrou em outro aparelho, saiu da conta...)
create or replace function public.admin_codigo_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  perform public._exigir_admin();
  select * into m from revenda_membros where id = p_membro_id;
  return public._codigo_do_membro(m);
end $$;

-- Botão "Receber código" do login (sem login): gera um código novo, que substitui o anterior.
-- O pedido aparece em /admin/otp e no sininho, e o admin envia pelo WhatsApp. A resposta é
-- sempre igual, para não revelar quais números estão cadastrados; quando o número não pode
-- receber código, quem fica sabendo do motivo é o admin, na mesma lista e no sininho.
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
    elsif not v_ativa then v_motivo := 'é de um depósito desativado. Reative em Depósitos para liberar o acesso.'; end if;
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

-- Chamada sem login. Retorna json (e não exception) para a tentativa errada ficar gravada.
create or replace function public.entrar_com_codigo(p_telefone text, p_codigo text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_tel text; c codigos_empresa; v_uid uuid; v_senha text; v_email text;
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

revoke execute on function
  public._chave_tel(text), public._telefone_cadastrado(text), public._codigo_do_membro(public.revenda_membros),
  public._email_interno(text), public._conta_protegida(text), public._gerar_codigo_empresa(text), public._codigo_atual_empresa(text),
  public.admin_codigo_prospect(uuid), public.admin_codigo_membro(uuid), public.entrar_com_codigo(text, text),
  public.pedir_codigo_empresa(text)
  from public, anon, authenticated;
grant execute on function public.admin_codigo_prospect(uuid), public.admin_codigo_membro(uuid) to authenticated;
grant execute on function public.entrar_com_codigo(text, text), public.pedir_codigo_empresa(text) to anon, authenticated;


-- >>>>> 20261214001000_solicitacoes.sql
-- =====================================================================
-- Butigás · 10 · Tela Solicitações da empresa e raio de entrega
-- A revenda acompanha os pedidos feitos dentro do raio dela (do aberto ao
-- entregue) e o dono define esse raio. Só bairro e distância aparecem:
-- nunca endereço, telefone, nem quem atendeu ou o preço de outra revenda.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create index if not exists pedidos_criado_em_idx on public.pedidos (criado_em desc);

-- Começa em 20 km e vai até 100 km
create or replace function public.definir_raio(p_raio_km numeric)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if p_raio_km is null or p_raio_km < 1 or p_raio_km > 100 then raise exception 'raio_invalido'; end if;
  update revendas set raio_km = p_raio_km where id = m.revenda_id;
  return json_build_object('ok', true, 'raio_km', p_raio_km);
end $$;

-- Devolve tudo até o raio máximo; a tela filtra pelo raio (assim o dono vê o efeito antes de salvar)
create or replace function public.solicitacoes_revenda(p_dias int default 7)
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas; v_max numeric := 100; v json;
begin
  m := public._exigir_membro(array['dono','atendente']);
  select * into r from revendas where id = m.revenda_id;

  select coalesce(json_agg(x order by x.criado_em desc), '[]'::json) into v from (
    select p.id as pedido_id, p.criado_em, coalesce(p.bairro, t.bairro) as bairro, coalesce(p.municipio, t.municipio) as municipio, p.quantidade, p.itens, round(d.km::numeric, 1) as distancia_km,
           o.valor as minha_oferta_valor, o.tempo_estimado_min as minha_oferta_tempo,
           (o.id is not null or coalesce(p.revenda_id = r.id, false)) as participei,
           case
             when p.revenda_id = r.id and p.status in ('oferta_escolhida','em_rota') then 'em_entrega'
             when p.revenda_id = r.id and p.status = 'entregue' then 'entregue'
             when p.status = 'cancelado' then 'cancelada'
             when p.status = 'expirado' then 'expirada'
             when p.status = 'aguardando_ofertas' and o.status = 'pendente' then 'aguardando_cliente'
             when p.status = 'aguardando_ofertas' and o.id is not null then 'expirada'
             when p.status = 'aguardando_ofertas' and d.km > p.raio_km then 'busca_perto'
             when p.status = 'aguardando_ofertas' and p.ofertas_ate > now() then 'aberta'
             when p.status = 'aguardando_ofertas' then 'encerrada'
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

revoke execute on function public.definir_raio(numeric), public.solicitacoes_revenda(int) from public, anon, authenticated;
grant execute on function public.definir_raio(numeric), public.solicitacoes_revenda(int) to authenticated;

-- O dono troca o endereço da revenda. A posição no mapa vai junto, porque o raio é medido a partir dela.
create or replace function public.definir_endereco_revenda(
  p_endereco text, p_municipio text, p_regiao text, p_lat double precision, p_lng double precision)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if coalesce(trim(p_endereco), '') = '' or coalesce(trim(p_municipio), '') = ''
     or coalesce(p_regiao, '') not in ('BH','Itabira') then
    raise exception 'dados_invalidos';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -34 and 6 or p_lng not between -74 and -34 then
    raise exception 'localizacao_obrigatoria';
  end if;
  update revendas set endereco = trim(p_endereco), municipio = trim(p_municipio), regiao = p_regiao, lat = p_lat, lng = p_lng
   where id = m.revenda_id;
  return json_build_object('ok', true);
end $$;
revoke execute on function public.definir_endereco_revenda(text, text, text, double precision, double precision) from public, anon, authenticated;
grant execute on function public.definir_endereco_revenda(text, text, text, double precision, double precision) to authenticated;


-- >>>>> 20261214001100_link_entregador.sql
-- =====================================================================
-- Butigás · 11 · Link da entrega para o entregador
-- A revenda manda o link pelo WhatsApp e o entregador avança a entrega sem
-- login: Saiu para entrega -> Chegou no local -> Confirmar (com o código do
-- cliente). O token é próprio: não é o do cliente, e o código de entrega
-- nunca sai por aqui. Terminada a entrega, o link não mostra mais os dados.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Pedidos que já estavam em andamento ganham o link
update public.pedidos set token_entregador = public._token_hex()
 where token_entregador is null and status in ('oferta_escolhida','em_rota');

create or replace function public._pedido_do_link(p_token text)
returns uuid language sql stable security definer set search_path = public as $$
  select id from pedidos where p_token ~ '^[0-9a-f]{32}$' and token_entregador = p_token
$$;

create or replace function public.entrega_por_link(p_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare p pedidos; t tags; v_rev text;
begin
  select * into p from pedidos where id = public._pedido_do_link(p_token);
  if not found then return null; end if;
  select nome into v_rev from revendas where id = p.revenda_id;
  if p.status not in ('oferta_escolhida','em_rota') then
    return json_build_object('status', p.status, 'revenda_nome', v_rev);
  end if;
  select * into t from tags where id = p.tag_id;
  return json_build_object(
    'status', p.status, 'revenda_nome', v_rev, 'quantidade', p.quantidade, 'itens', p.itens, 'valor', p.valor,
    'nome_cliente', t.nome_cliente, 'telefone_cliente', t.telefone_cliente,
    'endereco', t.endereco_completo, 'lat', t.lat, 'lng', t.lng,
    'prazo_em', p.aceito_em + make_interval(mins => p.tempo_prometido_min),
    'saiu_em', p.saiu_em, 'chegou_em', p.chegou_em, 'travado', p.travado_em is not null,
    'servidor_agora', now());
end $$;

-- p_etapa: 'saiu' ou 'chegou'. Repetir a mesma etapa (toque duplo, sinal ruim) não dá erro.
create or replace function public.avancar_entrega_link(p_token text, p_etapa text)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._avancar_entrega(public._pedido_do_link(p_token), p_etapa, null);
  return public.entrega_por_link(p_token);
end $$;

create or replace function public.confirmar_entrega_link(p_token text, p_codigo text,
  p_lat double precision default null, p_lng double precision default null)
returns json language plpgsql security definer set search_path = public as $$
begin
  return public._confirmar_entrega(public._pedido_do_link(p_token), p_codigo, p_lat, p_lng, null);
end $$;

revoke execute on function
  public._pedido_do_link(text), public.entrega_por_link(text),
  public.avancar_entrega_link(text, text), public.confirmar_entrega_link(text, text, double precision, double precision)
  from public, anon, authenticated;
grant execute on function
  public.entrega_por_link(text), public.avancar_entrega_link(text, text),
  public.confirmar_entrega_link(text, text, double precision, double precision)
  to anon, authenticated;


-- >>>>> 20261214001200_tempo_real.sql
-- =====================================================================
-- Butigás · 12 · Telas em tempo real
-- Cada mudança grava um "sinal" que diz só QUAL assunto mudou e PARA QUEM;
-- nenhum dado do pedido, do cliente ou da revenda vai aqui. A tela recebe o
-- sinal pelo Realtime e busca os dados de novo pelas funções de sempre.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create table if not exists public.sinais (
  id         bigint generated always as identity primary key,
  assunto    text not null,
  user_id    uuid,                          -- cliente ou membro interessado
  revenda_id uuid,                          -- revenda interessada
  rede       boolean not null default false, -- interessa a todas as revendas (pedido aberto, escolhido ou encerrado)
  criado_em  timestamptz not null default now()
);

alter table public.sinais enable row level security;
drop policy if exists sinais_leitura on public.sinais;
create policy sinais_leitura on public.sinais for select to authenticated
  using (user_id = auth.uid()
         or revenda_id = public._minha_revenda_id()
         or (rede and public._minha_revenda_id() is not null)
         or public.is_admin());
revoke all on public.sinais from anon, authenticated;
grant select on public.sinais to authenticated;

-- Um sinal igual por transação: importar 1.000 empresas avisa a tela uma vez só
create or replace function public._sinal(p_assunto text, p_user uuid, p_revenda uuid, p_rede boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_chave text := '|' || concat_ws(':', p_assunto, coalesce(p_user::text, '-'), coalesce(p_revenda::text, '-'), p_rede) || '|';
  v_feitos text := coalesce(current_setting('butigas.sinais', true), '');
  v_id bigint;
begin
  if position(v_chave in v_feitos) > 0 then return; end if;
  perform set_config('butigas.sinais', right(v_feitos, 8000) || v_chave, true);
  insert into sinais (assunto, user_id, revenda_id, rede) values (p_assunto, p_user, p_revenda, p_rede) returning id into v_id;
  if v_id % 200 = 0 then delete from sinais where criado_em < now() - interval '1 hour'; end if;
end $$;

-- Um erro aqui nunca derruba a operação: vira só um aviso no log
create or replace function public._sinalizar() returns trigger
language plpgsql security definer set search_path = public as $$
declare n jsonb; a jsonb; v_user uuid; v_rev uuid;
begin
  if tg_op <> 'INSERT' then a := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); else n := a; end if;
  if tg_op = 'UPDATE' and n = a then return null; end if;
  v_rev := nullif(case when tg_table_name = 'revendas' then n ->> 'id' else n ->> 'revenda_id' end, '')::uuid;

  if tg_table_name = 'pedidos' then
    select user_id into v_user from tags where id = (n ->> 'tag_id')::uuid;
    perform public._sinal('pedidos', v_user, v_rev,
      tg_op <> 'UPDATE' or (n ->> 'status', n ->> 'raio_km', n ->> 'ofertas_ate') is distinct from (a ->> 'status', a ->> 'raio_km', a ->> 'ofertas_ate'));
  elsif tg_table_name = 'ofertas' then
    select t.user_id into v_user from pedidos p join tags t on t.id = p.tag_id where p.id = (n ->> 'pedido_id')::uuid;
    perform public._sinal('ofertas', v_user, v_rev, true);
  elsif tg_table_name = 'tags' then
    perform public._sinal('tags', (n ->> 'user_id')::uuid, null);
    if a ->> 'user_id' is distinct from n ->> 'user_id' and a ->> 'user_id' is not null then
      perform public._sinal('tags', (a ->> 'user_id')::uuid, null);
    end if;
  elsif tg_table_name in ('revenda_membros', 'acessos') then
    perform public._sinal(tg_table_name, (n ->> 'user_id')::uuid, v_rev);
  elsif tg_table_name = 'config' then
    perform public._sinal('config', null, null, true);
  else -- revendas, faturas e lancamentos: a revenda; prospects e otp_pendentes: só o admin
    perform public._sinal(tg_table_name, null, case when tg_table_name in ('revendas', 'faturas', 'lancamentos') then v_rev end);
  end if;
  return null;
exception when others then
  raise warning 'sinal de tempo real falhou: %', sqlerrm;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['pedidos', 'ofertas', 'tags', 'revendas', 'revenda_membros', 'acessos', 'faturas', 'lancamentos', 'prospects', 'otp_pendentes', 'config'] loop
    execute format('drop trigger if exists sinalizar on public.%I', t);
    execute format('create trigger sinalizar after insert or update or delete on public.%I for each row execute function public._sinalizar()', t);
  end loop;
  -- A tabela sinais não vai para o Realtime: os avisos saem pelos canais privados (migration 23)
end $$;

revoke execute on function public._sinal(text, uuid, uuid, boolean), public._sinalizar() from public, anon, authenticated;


-- >>>>> 20261215001300_valores_faturas.sql
-- =====================================================================
-- Butigás · 13 · Comissão e faturas em construção
-- O admin define a comissão: uma porcentagem do valor de cada entrega
-- (config comissao_percentual, 1% no início). O valor é fixado no lançamento,
-- quando a entrega é confirmada: mudar depois não altera o que já foi entregue.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
-- A comissão era por tipo de botijão: essas funções saíram
drop function if exists public.admin_valores_entrega();
drop function if exists public.admin_definir_valores_entrega(jsonb);
delete from config where chave in ('comissao_p5', 'comissao_p8', 'comissao_p13', 'comissao_p45');

create or replace function public.admin_comissao()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return json_build_object('percentual', cfg_num('comissao_percentual', 1));
end $$;

-- De 0 a 30%, com até 2 casas
create or replace function public.admin_definir_comissao(p_percentual numeric)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  if p_percentual is null or p_percentual < 0 or p_percentual > 30 or p_percentual <> round(p_percentual, 2) then
    raise exception 'valor_invalido';
  end if;
  insert into config (chave, valor, descricao)
  values ('comissao_percentual', p_percentual::text, 'Comissão (%) sobre o valor de cada entrega')
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = now()
    where config.valor is distinct from excluded.valor;
  return json_build_object('percentual', cfg_num('comissao_percentual', 1));
end $$;

-- Entregas ainda sem fatura, somadas por revenda. fechada = false: semana atual, ainda somando;
-- fechada = true: semana que já terminou e espera o fechamento de segunda-feira.
create or replace function public.admin_faturas_em_construcao()
returns table (revenda_id uuid, revenda_nome text, fechada boolean, periodo_inicio date, periodo_fim date,
               entregas int, botijoes int, valor_total numeric, ultima_entrega timestamptz,
               fecha_em date, bloqueada_financeiro boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_seg date := date_trunc('week', now() at time zone 'America/Sao_Paulo')::date; -- segunda desta semana
begin
  perform public._exigir_admin();
  return query
    select r.id, r.nome, x.antes,
           case when x.antes then min(x.semana) else v_seg end,
           case when x.antes then v_seg - 1 else v_seg + 6 end,
           count(*)::int, sum(x.quantidade)::int, sum(x.valor), max(x.criado_em),
           case when x.antes then v_seg else v_seg + 7 end, r.bloqueada_financeiro
      from (select l.revenda_id, l.quantidade, l.valor, l.criado_em,
                   date_trunc('week', l.criado_em at time zone 'America/Sao_Paulo')::date as semana,
                   (l.criado_em at time zone 'America/Sao_Paulo')::date < v_seg as antes
              from lancamentos l where l.fatura_id is null) x
      join revendas r on r.id = x.revenda_id
     group by r.id, r.nome, r.bloqueada_financeiro, x.antes
     order by x.antes desc, sum(x.valor) desc, r.nome;
end $$;

revoke execute on function public.admin_comissao(), public.admin_definir_comissao(numeric),
  public.admin_faturas_em_construcao() from public, anon, authenticated;
grant execute on function public.admin_comissao(), public.admin_definir_comissao(numeric),
  public.admin_faturas_em_construcao() to authenticated;


-- >>>>> 20261215001400_cadastro_manual.sql
-- =====================================================================
-- Butigás · 14 · Cadastro manual de revendas
-- O admin cadastra a revenda (nome, endereço e WhatsApp) e ela já fica ativa.
-- Depois é só enviar o código de acesso. CNPJ e registro ANP ficam pendentes.
-- Quem pediu para não ser contatado (prospects 'descartado') não é cadastrado.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public.admin_criar_revenda(
  p_nome text, p_telefone text, p_endereco text, p_municipio text, p_regiao text,
  p_lat double precision, p_lng double precision)
returns json language plpgsql security definer set search_path = public as $$
declare v_tel text; v_rev uuid;
begin
  perform public._exigir_admin();
  if coalesce(trim(p_nome), '') = '' or coalesce(trim(p_endereco), '') = '' or coalesce(trim(p_municipio), '') = ''
     or coalesce(p_regiao, '') not in ('BH','Itabira') then
    raise exception 'dados_invalidos';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -34 and 6 or p_lng not between -74 and -34 then
    raise exception 'localizacao_obrigatoria';
  end if;
  v_tel := public._normalizar_telefone(p_telefone);
  if exists (select 1 from prospects p where p.status_prospeccao = 'descartado'
              and public._chave_tel(v_tel) in (public._chave_tel(p.telefone1), public._chave_tel(p.telefone2))) then
    raise exception 'prospect_descartado';
  end if;
  if exists (select 1 from revenda_membros m where public._chave_tel(m.telefone) = public._chave_tel(v_tel)) then
    raise exception 'telefone_em_outra_revenda';
  end if;

  insert into revendas (nome, telefone_principal, endereco, municipio, regiao, lat, lng, raio_km, limite_credito)
  values (trim(p_nome), v_tel, trim(p_endereco), trim(p_municipio), p_regiao, p_lat, p_lng, 20, cfg_num('limite_credito_padrao', 300))
  returning id into v_rev;
  perform public._adicionar_membro(v_rev, v_tel, 'dono', null);

  -- Cadastro antigo com o mesmo número: passa a ser esta revenda
  update prospects p set status_prospeccao = 'cadastrado', revenda_id = v_rev
   where p.revenda_id is null
     and public._chave_tel(v_tel) in (public._chave_tel(p.telefone1), public._chave_tel(p.telefone2));
  return json_build_object('ok', true, 'revenda_id', v_rev);
end $$;

revoke execute on function public.admin_criar_revenda(text, text, text, text, text, double precision, double precision) from public, anon, authenticated;
grant execute on function public.admin_criar_revenda(text, text, text, text, text, double precision, double precision) to authenticated;


-- >>>>> 20261215001500_assistente.sql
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


-- >>>>> 20261216001600_pix_faturas.sql
-- =====================================================================
-- Butigás · 16 · Pagamento das faturas por Pix (Mercado Pago)
-- Depois que a fatura fecha, o dono toca em "Gerar Pix". A Edge Function
-- gerar-pix-fatura cria a cobrança no Mercado Pago e guarda aqui o
-- copia-e-cola e o QR. Quando o Mercado Pago avisa que o Pix caiu
-- (webhook-mercadopago), a fatura vira paga e o bloqueio é recalculado.
-- O token do Mercado Pago fica só nas Edge Functions (secrets), nunca no banco nem no site.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.faturas add column if not exists pix_id         text;
alter table public.faturas add column if not exists pix_copia_cola text;
alter table public.faturas add column if not exists pix_qr         text;
alter table public.faturas add column if not exists pix_expira_em  timestamptz;

-- Dados para pagar uma fatura fechada: só o dono da revenda dela
create or replace function public.fatura_para_pix(p_fatura_id uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; f faturas;
begin
  m := public._exigir_membro(array['dono']);
  select * into f from faturas where id = p_fatura_id and revenda_id = m.revenda_id;
  if not found then raise exception 'fatura_inexistente'; end if;
  if f.status = 'paga' then raise exception 'fatura_paga'; end if;
  return json_build_object('id', f.id, 'valor_total', f.valor_total, 'periodo_inicio', f.periodo_inicio,
    'periodo_fim', f.periodo_fim, 'vencimento', f.vencimento, 'status', f.status,
    'pix_id', f.pix_id, 'pix_copia_cola', f.pix_copia_cola, 'pix_qr', f.pix_qr, 'pix_expira_em', f.pix_expira_em);
end $$;

-- Só a Edge Function (service_role): guarda a cobrança criada no Mercado Pago
create or replace function public._salvar_pix_fatura(p_fatura_id uuid, p_pix_id text, p_copia_cola text,
                                                     p_qr text, p_expira_em timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  update faturas set pix_id = p_pix_id, pix_copia_cola = p_copia_cola, pix_qr = p_qr, pix_expira_em = p_expira_em
   where id = p_fatura_id and status <> 'paga';
end $$;

-- Só o webhook (service_role), depois de conferir o pagamento na API do Mercado Pago.
-- Vale para o Pix gerado para esta fatura e com o valor completo. Repetir não faz nada.
create or replace function public._confirmar_pix_fatura(p_fatura_id uuid, p_pix_id text, p_valor numeric)
returns json language plpgsql security definer set search_path = public as $$
declare f faturas; v_bloq boolean;
begin
  select * into f from faturas where id = p_fatura_id for update;
  if not found then return json_build_object('ok', false, 'erro', 'fatura_inexistente'); end if;
  if f.status = 'paga' then return json_build_object('ok', true, 'ja_paga', true); end if;
  if f.pix_id is distinct from p_pix_id then return json_build_object('ok', false, 'erro', 'pix_de_outra_cobranca'); end if;
  if p_valor is null or p_valor < f.valor_total then return json_build_object('ok', false, 'erro', 'valor_menor'); end if;
  update faturas set status = 'paga', paga_em = now(), cobranca_gateway_id = 'mercadopago:' || p_pix_id
   where id = f.id;
  v_bloq := public._recalcular_bloqueio(f.revenda_id);
  return json_build_object('ok', true, 'bloqueada_financeiro', v_bloq);
end $$;

revoke execute on function public.fatura_para_pix(uuid),
  public._salvar_pix_fatura(uuid, text, text, text, timestamptz),
  public._confirmar_pix_fatura(uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.fatura_para_pix(uuid) to authenticated;
grant execute on function public._salvar_pix_fatura(uuid, text, text, text, timestamptz),
  public._confirmar_pix_fatura(uuid, text, numeric) to service_role;


-- >>>>> 20261216001700_retencao_dados.sql
-- =====================================================================
-- Butigás · 17 · Retenção de dados dos clientes (LGPD)
-- O que identifica o cliente (nome, endereço, localização, códigos) sai
-- sozinho quando deixa de ser útil; o pedido fica anonimizado (bairro,
-- cidade, botijões, valor e datas), porque sustenta as faturas das
-- revendas e a pontualidade. A própria pessoa também pode apagar tudo na hora.
--   · entregue há 90 dias, ou cancelado/sem resposta há 30 dias: pedido anonimizado
--   · 12 meses sem pedir: o endereço guardado para o próximo pedido é apagado
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Tira do pedido o que identifica a pessoa (fica o bairro e a cidade)
create or replace function public._anonimizar_pedidos(p_ids uuid[])
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update pedidos set lat = null, lng = null, entrega_lat = null, entrega_lng = null,
                     codigo_entrega = null, token_acompanhamento = null, token_entregador = null
   where id = any(p_ids) and status in ('entregue', 'cancelado', 'expirado')
     and (lat is not null or entrega_lat is not null or codigo_entrega is not null
          or token_acompanhamento is not null or token_entregador is not null);
  get diagnostics n = row_count;
  return n;
end $$;

-- Apaga o nome e o endereço guardados no endereço do aparelho (tag)
create or replace function public._apagar_endereco_tag(p_tag_id uuid)
returns void language sql security definer set search_path = public as $$
  update tags set nome_cliente = null, telefone_cliente = null, endereco_completo = null, cep = null,
                  logradouro = null, numero = null, complemento = null, bairro = null, municipio = null,
                  lat = null, lng = null
   where id = p_tag_id
$$;

-- Limpeza diária (pg_cron)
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
  return json_build_object('pedidos_entregues', v_ent, 'pedidos_encerrados', v_canc, 'enderecos', v_tags);
end $$;

-- "Excluir meus dados": o cliente apaga na hora o que identifica ele, em todos os pedidos deste aparelho.
-- Com pedido em andamento, apaga só os pedidos já fechados: o endereço e a conta ficam até a entrega
-- terminar (o depósito precisa deles). Depois, é só tocar de novo para apagar o resto.
create or replace function public.excluir_meus_dados()
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_tags uuid[]; v_ped int; v_conta boolean := false;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  if exists (select 1 from revenda_membros where user_id = v_uid) or exists (select 1 from admins where user_id = v_uid) then
    raise exception 'sem_permissao'; -- conta de depósito ou de admin não se apaga por aqui
  end if;
  select array_agg(id) into v_tags from tags where user_id = v_uid or criada_por = v_uid;
  v_ped := public._anonimizar_pedidos(array(select id from pedidos where tag_id = any(coalesce(v_tags, '{}'))));

  if exists (select 1 from pedidos where tag_id = any(coalesce(v_tags, '{}'))
              and status in ('aguardando_ofertas', 'oferta_escolhida', 'em_rota')) then
    return json_build_object('ok', true, 'pedidos', v_ped, 'parcial', true);
  end if;

  -- Endereço apagado; o que não está bloqueado volta a ficar livre, como um ímã novo
  update tags set nome_cliente = null, telefone_cliente = null, endereco_completo = null, cep = null,
                  logradouro = null, numero = null, complemento = null, bairro = null, municipio = null,
                  lat = null, lng = null, criada_por = null,
                  user_id = case when status = 'bloqueada' then user_id end,
                  status = case when status = 'bloqueada' then status else 'livre' end,
                  ativada_em = case when status = 'bloqueada' then ativada_em end
   where id = any(coalesce(v_tags, '{}'));
  delete from notificacoes where user_id = v_uid;

  -- A conta anônima do aparelho também sai (a pessoa nunca deu e-mail nem senha)
  begin
    delete from auth.users where id = v_uid and coalesce(is_anonymous, false);
    v_conta := found;
  exception when others then
    raise warning 'conta anônima não apagada: %', sqlerrm;
  end;
  return json_build_object('ok', true, 'pedidos', v_ped, 'parcial', false, 'enderecos', coalesce(array_length(v_tags, 1), 0), 'conta_apagada', v_conta);
end $$;

revoke execute on function public._anonimizar_pedidos(uuid[]), public._apagar_endereco_tag(uuid),
  public._limpar_dados_antigos(), public.excluir_meus_dados() from public, anon, authenticated;
grant execute on function public.excluir_meus_dados() to authenticated;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('butigas-limpar-dados', '45 6 * * *', 'select public._limpar_dados_antigos()');
  end if;
exception when others then
  raise notice 'agendamento da limpeza de dados: %', sqlerrm;
end $$;


-- >>>>> 20261216001800_push_pedidos.sql
-- =====================================================================
-- Butigás · 18 · Notificação no celular dos depósitos a cada pedido novo
-- Um gatilho em pedidos chama a Edge Function enviar-push pelo pg_net.
-- O endereço da função e o segredo do webhook ficam no Vault do Supabase
-- (nomes 'butigas_push_url' e 'butigas_push_segredo'), nunca no git.
-- Sem pg_net ou sem os segredos, o gatilho não faz nada (o pedido segue normal).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
exception when others then
  raise notice 'pg_net indisponível: %', sqlerrm;
end $$;

create or replace function public._push_pedido_novo() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    return null;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'butigas_push_url'),
                    max(decrypted_secret) filter (where name = 'butigas_push_segredo')
               from vault.decrypted_secrets where name in ('butigas_push_url', 'butigas_push_segredo')$q$
    into v_url, v_seg;
  if v_url is null or v_seg is null then return null; end if;
  -- Mesmo formato do Database Webhook do painel: { type, table, record }
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
    using v_url,
          jsonb_build_object('type', 'INSERT', 'table', 'pedidos', 'record', jsonb_build_object('id', new.id)),
          jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
  return null;
exception when others then
  raise warning 'push do pedido falhou: %', sqlerrm; -- nunca atrapalha o pedido
  return null;
end $$;

drop trigger if exists push_pedido_novo on public.pedidos;
create trigger push_pedido_novo after insert on public.pedidos
  for each row execute function public._push_pedido_novo();

revoke execute on function public._push_pedido_novo() from public, anon, authenticated;


-- >>>>> 20261216001900_push_notificacoes.sql
-- =====================================================================
-- Butigás · 19 · Avisos do sininho também no celular (com o app fechado)
-- Cada notificação nova (cliente: pedido confirmado, saiu, chegou, entregue,
-- cancelado, expirado; depósito e admin: os avisos deles) vai para os
-- aparelhos que ativaram as notificações. O "pedido novo na região" dos
-- depósitos já tem push próprio (migration 18) e não é repetido aqui.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Um mesmo aparelho pode ter as notificações do cliente e do depósito (contas diferentes)
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'push_subscriptions_endpoint_key') then
    alter table public.push_subscriptions drop constraint push_subscriptions_endpoint_key;
  end if;
end $$;
create unique index if not exists push_subscriptions_usuario_endpoint on public.push_subscriptions (user_id, endpoint);

create or replace function public.salvar_push(p_endpoint text, p_p256dh text, p_auth text)
returns json language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' then raise exception 'push_invalido'; end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (user_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth;
  return json_build_object('ok', true);
end $$;

-- Chama a Edge Function enviar-push pelo pg_net (endereço e segredo no Vault). Nunca atrapalha quem chamou.
create or replace function public._chamar_push(p_corpo jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    return;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'butigas_push_url'),
                    max(decrypted_secret) filter (where name = 'butigas_push_segredo')
               from vault.decrypted_secrets where name in ('butigas_push_url', 'butigas_push_segredo')$q$
    into v_url, v_seg;
  if v_url is null or v_seg is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
    using v_url, p_corpo, jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
exception when others then
  raise warning 'push falhou: %', sqlerrm;
end $$;

create or replace function public._push_pedido_novo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._chamar_push(jsonb_build_object('type', 'INSERT', 'table', 'pedidos', 'record', jsonb_build_object('id', new.id)));
  return null;
end $$;

create or replace function public._push_notificacao() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo <> 'pedido_novo' and exists (select 1 from push_subscriptions where user_id = new.user_id) then
    perform public._chamar_push(jsonb_build_object('type', 'NOTIFICACAO', 'notificacao_id', new.id));
  end if;
  return null;
end $$;

drop trigger if exists push_notificacao on public.notificacoes;
create trigger push_notificacao after insert on public.notificacoes
  for each row execute function public._push_notificacao();

-- Para a Edge Function: o aviso e os aparelhos de quem vai receber
create or replace function public.push_da_notificacao(p_notificacao_id uuid)
returns table (endpoint text, p256dh text, auth text, titulo text, corpo text, link text, tipo text)
language sql stable security definer set search_path = public as $$
  select s.endpoint, s.p256dh, s.auth, n.titulo, n.corpo, n.link, n.tipo
    from notificacoes n
    join push_subscriptions s on s.user_id = n.user_id
   where n.id = p_notificacao_id
$$;

revoke execute on function public._chamar_push(jsonb), public._push_pedido_novo(), public._push_notificacao(),
  public.push_da_notificacao(uuid) from public, anon, authenticated;
grant execute on function public.push_da_notificacao(uuid) to service_role;


-- >>>>> 20261216002000_push_liga_desliga.sql
-- =====================================================================
-- Butigás · 20 · Ligar e desligar as notificações no celular pelo menu
-- Desligar tira só o cadastro desta conta neste aparelho: se o mesmo
-- celular tiver outra conta (cliente e depósito), a outra continua recebendo.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public.push_ativo(p_endpoint text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from push_subscriptions where user_id = auth.uid() and endpoint = p_endpoint)
$$;

create or replace function public.remover_push(p_endpoint text)
returns json language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  delete from push_subscriptions where user_id = auth.uid() and endpoint = p_endpoint;
  return json_build_object('ok', true);
end $$;

revoke execute on function public.push_ativo(text), public.remover_push(text) from public, anon, authenticated;
grant execute on function public.push_ativo(text), public.remover_push(text) to authenticated;


-- >>>>> 20261216002100_push_limpeza.sql
-- =====================================================================
-- Butigás · 21 · Limpeza dos aparelhos que não recebem mais notificação
-- Quando o navegador troca a inscrição (app atualizado, dados limpos), a antiga
-- passa a ser recusada pelo Google/Microsoft. A Edge Function apaga essas por aqui
-- (a service_role não apaga direto na tabela).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public._remover_pushes(p_endpoints text[])
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from push_subscriptions where endpoint = any(p_endpoints);
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public._remover_pushes(text[]) from public, anon, authenticated;
grant execute on function public._remover_pushes(text[]) to service_role;


-- >>>>> 20261216002200_desempenho.sql
-- =====================================================================
-- Butigás · 22 · Desempenho com milhares de pedidos e depósitos
-- 1) Índice de pedidos por depósito (Entregas, Desempenho, admin).
-- 2) Regras de acesso (RLS) calculam "quem sou eu" uma vez por consulta, e não
--    uma vez por linha: (select função()) vira um valor fixo no plano do Postgres.
-- 3) meus_pedidos(): a lista do cliente numa chamada só (antes: 1 chamada por pedido).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create index if not exists pedidos_revenda_idx on public.pedidos (revenda_id, criado_em desc) where revenda_id is not null;
create index if not exists pedidos_revenda_cancelados_idx on public.pedidos (revenda_id, cancelado_em) where cancelado_por is not null;

-- Conjuntos do usuário atual, lidos sem passar pelas regras (evita o ciclo pedidos <-> ofertas)
create or replace function public._minhas_tags() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from tags where user_id = auth.uid()
$$;
create or replace function public._pedidos_que_ofertei() returns setof uuid
language sql stable security definer set search_path = public as $$
  select pedido_id from ofertas where revenda_id = public._minha_revenda_id()
$$;
create or replace function public._pedidos_do_cliente() returns setof uuid
language sql stable security definer set search_path = public as $$
  select p.id from pedidos p join tags t on t.id = p.tag_id where t.user_id = auth.uid()
$$;
revoke execute on function public._minhas_tags(), public._pedidos_que_ofertei(), public._pedidos_do_cliente() from public, anon;
grant execute on function public._minhas_tags(), public._pedidos_que_ofertei(), public._pedidos_do_cliente() to authenticated;

drop policy if exists config_admin on public.config;
create policy config_admin on public.config for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists admins_leitura on public.admins;
create policy admins_leitura on public.admins for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists prospects_admin on public.prospects;
create policy prospects_admin on public.prospects for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists revendas_leitura on public.revendas;
create policy revendas_leitura on public.revendas for select to authenticated
  using ((select public.is_admin()) or id = (select public._minha_revenda_id()));
drop policy if exists revendas_admin_update on public.revendas;
create policy revendas_admin_update on public.revendas for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists membros_leitura on public.revenda_membros;
create policy membros_leitura on public.revenda_membros for select to authenticated
  using ((select public.is_admin()) or revenda_id = (select public._minha_revenda_id()));
drop policy if exists tags_leitura on public.tags;
create policy tags_leitura on public.tags for select to authenticated
  using ((select public.is_admin()) or user_id = (select auth.uid()));
drop policy if exists tags_admin_update on public.tags;
create policy tags_admin_update on public.tags for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists pedidos_leitura on public.pedidos;
create policy pedidos_leitura on public.pedidos for select to authenticated
  using (
    (select public.is_admin())
    or tag_id in (select public._minhas_tags())
    or revenda_id = (select public._minha_revenda_id())
    or id in (select public._pedidos_que_ofertei())
  );
drop policy if exists ofertas_leitura on public.ofertas;
create policy ofertas_leitura on public.ofertas for select to authenticated
  using (
    (select public.is_admin())
    or revenda_id = (select public._minha_revenda_id())
    or pedido_id in (select public._pedidos_do_cliente())
  );
drop policy if exists faturas_leitura on public.faturas;
create policy faturas_leitura on public.faturas for select to authenticated
  using ((select public.is_admin()) or (revenda_id = (select public._minha_revenda_id()) and (select public._meu_papel()) = 'dono'));
drop policy if exists lancamentos_leitura on public.lancamentos;
create policy lancamentos_leitura on public.lancamentos for select to authenticated
  using ((select public.is_admin()) or (revenda_id = (select public._minha_revenda_id()) and (select public._meu_papel()) = 'dono'));
drop policy if exists otp_admin on public.otp_pendentes;
create policy otp_admin on public.otp_pendentes for select to authenticated using ((select public.is_admin()));
drop policy if exists acessos_admin on public.acessos;
create policy acessos_admin on public.acessos for select to authenticated using ((select public.is_admin()));
drop policy if exists push_proprias on public.push_subscriptions;
create policy push_proprias on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists push_apagar_proprias on public.push_subscriptions;
create policy push_apagar_proprias on public.push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));
drop policy if exists feed_membros on public.pedidos_feed;
create policy feed_membros on public.pedidos_feed for select to authenticated
  using ((select public.is_admin()) or (select public._minha_revenda_id()) is not null);
drop policy if exists notificacoes_proprias on public.notificacoes;
create policy notificacoes_proprias on public.notificacoes for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists sinais_leitura on public.sinais;
create policy sinais_leitura on public.sinais for select to authenticated
  using (user_id = (select auth.uid())
         or revenda_id = (select public._minha_revenda_id())
         or (rede and (select public._minha_revenda_id()) is not null)
         or (select public.is_admin()));

-- Lista de "Meus pedidos" e do Jãozin: os pedidos deste aparelho, mais novos primeiro, já com os detalhes
-- Não é "stable": ao montar cada pedido, o que já passou do prazo é encerrado (grava no banco)
create or replace function public.meus_pedidos(p_limite int default 50)
returns json language plpgsql security definer set search_path = public as $$
declare v json;
begin
  if auth.uid() is null then return json_build_object('total', 0, 'itens', '[]'::json); end if;
  select json_build_object(
    'total', (select count(*) from pedidos p join tags t on t.id = p.tag_id where t.user_id = auth.uid()),
    'itens', coalesce((select json_agg(x.j order by x.criado_em desc) from (
       select p.criado_em, public.pedido_do_cliente(p.id)::jsonb
              || jsonb_build_object('criado_em', p.criado_em, 'tags', jsonb_build_object('codigo', t.codigo, 'endereco_completo', t.endereco_completo)) as j
         from pedidos p join tags t on t.id = p.tag_id
        where t.user_id = auth.uid()
        order by p.criado_em desc
        limit least(greatest(coalesce(p_limite, 50), 1), 100)) x), '[]'::json))
    into v;
  return v;
end $$;
revoke execute on function public.meus_pedidos(int) from public, anon, authenticated;
grant execute on function public.meus_pedidos(int) to authenticated;


-- >>>>> 20261216002300_tempo_real_canais.sql
-- =====================================================================
-- Butigás · 23 · Tempo real em escala: canais em vez de "sinais" na tabela
-- Antes, cada mudança gravava um sinal e o Realtime conferia, para CADA pessoa
-- conectada, se ela podia vê-lo (custo cresce com o nº de conectados × mudanças).
-- Agora o banco manda o aviso por canais privados do Realtime (realtime.send),
-- e a permissão é conferida uma vez, quando a tela entra no canal:
--   u:<usuário>  avisos de quem é: cliente, membros do depósito, entregador
--   admin        tudo, para o painel do admin
--   rede         pedidos e ofertas abertos, para os depósitos; leva só a posição
--                arredondada (~1 km) e o raio, e cada depósito decide se é perto dele
-- A tabela sinais continua sendo gravada (auditoria e testes), mas sai do Realtime.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Envia um aviso a um canal privado. Sem Realtime (ex.: banco de teste), não faz nada.
create or replace function public._canal(p_topico text, p_carga jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then return; end if;
  execute 'select realtime.send($1, ''sinal'', $2, true)' using p_carga, p_topico;
exception when others then
  raise warning 'aviso no canal % falhou: %', p_topico, sqlerrm;
end $$;

drop function if exists public._sinal(text, uuid, uuid, boolean);
create or replace function public._sinal(p_assunto text, p_user uuid, p_revenda uuid, p_rede boolean default false, p_pedido uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_chave text := '|' || concat_ws(':', p_assunto, coalesce(p_user::text, '-'), coalesce(p_revenda::text, '-'), p_rede, coalesce(p_pedido::text, '-')) || '|';
  v_feitos text := coalesce(current_setting('butigas.sinais', true), '');
  v_id bigint;
  v_carga jsonb := jsonb_build_object('assunto', p_assunto);
  m record;
  p record;
begin
  if position(v_chave in v_feitos) > 0 then return; end if;
  perform set_config('butigas.sinais', right(v_feitos, 8000) || v_chave, true);
  insert into sinais (assunto, user_id, revenda_id, rede) values (p_assunto, p_user, p_revenda, p_rede) returning id into v_id;
  if v_id % 200 = 0 then delete from sinais where criado_em < now() - interval '1 hour'; end if;

  perform public._canal('admin', v_carga);
  if p_user is not null then perform public._canal('u:' || p_user, v_carga); end if;
  if p_revenda is not null then
    for m in select distinct user_id from revenda_membros where revenda_id = p_revenda and ativo loop
      if m.user_id is distinct from p_user then perform public._canal('u:' || m.user_id, v_carga); end if;
    end loop;
  end if;
  if p_rede then
    if p_pedido is not null then
      select round(coalesce(pe.lat, t.lat)::numeric, 2) as lat, round(coalesce(pe.lng, t.lng)::numeric, 2) as lng, pe.raio_km
        into p from pedidos pe join tags t on t.id = pe.tag_id where pe.id = p_pedido;
      perform public._canal('rede', v_carga || jsonb_build_object('lat', p.lat, 'lng', p.lng, 'raio', p.raio_km));
    else
      perform public._canal('rede', v_carga);
    end if;
  end if;
end $$;

create or replace function public._sinalizar() returns trigger
language plpgsql security definer set search_path = public as $$
declare n jsonb; a jsonb; v_user uuid; v_rev uuid;
begin
  -- Rotinas em lote (ex.: limpeza diária) pedem silêncio: nenhum aviso de tempo real
  if current_setting('butigas.silencio', true) = 'on' then return null; end if;
  if tg_op <> 'INSERT' then a := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); else n := a; end if;
  if tg_op = 'UPDATE' and n = a then return null; end if;
  v_rev := nullif(case when tg_table_name = 'revendas' then n ->> 'id' else n ->> 'revenda_id' end, '')::uuid;

  if tg_table_name = 'pedidos' then
    select user_id into v_user from tags where id = (n ->> 'tag_id')::uuid;
    perform public._sinal('pedidos', v_user, v_rev,
      tg_op <> 'UPDATE' or (n ->> 'status', n ->> 'raio_km', n ->> 'ofertas_ate') is distinct from (a ->> 'status', a ->> 'raio_km', a ->> 'ofertas_ate'),
      (n ->> 'id')::uuid);
  elsif tg_table_name = 'ofertas' then
    select t.user_id into v_user from pedidos p join tags t on t.id = p.tag_id where p.id = (n ->> 'pedido_id')::uuid;
    perform public._sinal('ofertas', v_user, v_rev, true, (n ->> 'pedido_id')::uuid);
  elsif tg_table_name = 'tags' then
    perform public._sinal('tags', (n ->> 'user_id')::uuid, null);
    if a ->> 'user_id' is distinct from n ->> 'user_id' and a ->> 'user_id' is not null then
      perform public._sinal('tags', (a ->> 'user_id')::uuid, null);
    end if;
  elsif tg_table_name in ('revenda_membros', 'acessos') then
    perform public._sinal(tg_table_name, (n ->> 'user_id')::uuid, v_rev);
  elsif tg_table_name = 'config' then
    perform public._sinal('config', null, null, true);
  else -- revendas, faturas e lancamentos: o depósito; prospects e otp_pendentes: só o admin
    perform public._sinal(tg_table_name, null, case when tg_table_name in ('revendas', 'faturas', 'lancamentos') then v_rev end);
  end if;
  return null;
exception when others then
  raise warning 'sinal de tempo real falhou: %', sqlerrm;
  return null;
end $$;

revoke execute on function public._canal(text, jsonb), public._sinal(text, uuid, uuid, boolean, uuid) from public, anon, authenticated;

-- Quem pode entrar em cada canal (conferido uma vez, ao entrar)
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists butigas_canais on realtime.messages';
    execute $p$create policy butigas_canais on realtime.messages for select to authenticated using (
      realtime.topic() = 'u:' || (select auth.uid())::text
      or (realtime.topic() = 'admin' and (select public.is_admin()))
      or (realtime.topic() = 'rede' and (select public._minha_revenda_id()) is not null))$p$;
  end if;
end $$;

-- Sinais e feed de pedidos saem do Realtime: os avisos agora vão pelos canais
do $$
declare t text;
begin
  foreach t in array array['sinais', 'pedidos_feed'] loop
    if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end $$;


-- >>>>> 20261216002400_desempenho_rotinas.sql
-- =====================================================================
-- Butigás · 24 · Rotinas automáticas leves com milhares de depósitos
-- 1) Próximo raio da busca numa passada só pelos depósitos (antes: uma por anel).
-- 2) Rotinas em lote (limpeza diária) não disparam avisos de tempo real.
-- 3) "Pedido novo" no sininho dos depósitos some depois de 30 min (o pedido já
--    não está aberto para oferta): o banco não acumula esses avisos.
-- 4) Notificação no celular também para os depósitos de cada anel novo da busca.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create index if not exists pedidos_abertos_idx on public.pedidos (raio_atualizado_em) where status = 'aguardando_ofertas';
create index if not exists notificacoes_pedido_novo_idx on public.notificacoes (criado_em) where tipo = 'pedido_novo';

-- Menor anel da busca que alcança algum depósito ainda fora do raio atual (até 20 km, anda sempre)
create or replace function public._proximo_raio(p public.pedidos)
returns numeric language sql stable security definer set search_path = public as $$
  with alvo as (select t.lat, t.lng from tags t where t.id = p.tag_id),
  mais_perto as (
    select min(d.km) as km
      from revendas r, alvo
      cross join lateral (select public.distancia_km(r.lat, r.lng, alvo.lat, alvo.lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and d.km > p.raio_km and d.km <= r.raio_km
       and public._vende_tudo(r.tipos_botijao, p.itens) and public._no_horario(r.horarios))
  select min(x) from unnest(public._raios_busca()) x, mais_perto
   where x > p.raio_km and (x <= 20 or (mais_perto.km is not null and x >= mais_perto.km))
$$;

create or replace function public._expandir_raio(p_pedido_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_passo int := greatest(cfg_num('passo_raio_seg', 45)::int, 10);
  v_prox numeric;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return false; end if;
  if now() < p.raio_atualizado_em + make_interval(secs => v_passo) then return false; end if;
  -- Já tem oferta esperando a escolha do cliente: não amplia
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'pendente') then return false; end if;

  v_prox := public._proximo_raio(p);
  if v_prox is null then return false; end if;

  -- O novo anel ganha pelo menos 1 minuto para ofertar
  update pedidos set raio_km = v_prox, raio_atualizado_em = now(),
                     ofertas_ate = greatest(ofertas_ate, now() + make_interval(secs => greatest(v_passo, 60)))
   where id = p.id;
  insert into pedidos_feed (pedido_id, raio_de, raio_ate) values (p.id, p.raio_km, v_prox);
  return true;
end $$;

create or replace function public._expirar_pedidos()
returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; v_passo int := greatest(cfg_num('passo_raio_seg', 45)::int, 10);
begin
  for r in select id from pedidos
            where status = 'aguardando_ofertas'
              and raio_atualizado_em < now() - make_interval(secs => v_passo) loop
    perform public._expandir_raio(r.id);
  end loop;
  for r in select id from pedidos where status = 'aguardando_ofertas' and ofertas_ate < now() loop
    if public._expirar_pedido(r.id) then n := n + 1; end if;
  end loop;
  -- "Pedido novo" no sininho dos depósitos: depois de 30 min o pedido já não aceita oferta
  delete from notificacoes where tipo = 'pedido_novo' and criado_em < now() - interval '30 minutes';
  return n;
end $$;


-- Celular dos depósitos: o anel novo também é avisado (raio_de > 0 só avisa quem ficou fora do anel anterior)
create or replace function public.push_destinatarios(p_pedido_id uuid, p_raio_de numeric default 0)
returns table (endpoint text, p256dh text, auth text, bairro text, quantidade int, distancia_km numeric, descricao text)
language sql stable security definer set search_path = public as $$
  select s.endpoint, s.p256dh, s.auth, t.bairro, p.quantidade, round(d.km::numeric, 1), public._botijoes(p.itens, p.quantidade)
    from pedidos p
    join tags t on t.id = p.tag_id
    join revendas r on r.ativa and not r.bloqueada_financeiro and r.atendendo
    cross join lateral (select public.distancia_km(r.lat, r.lng, t.lat, t.lng) as km) d
    join revenda_membros mb on mb.revenda_id = r.id and mb.ativo and mb.papel in ('dono','atendente')
    join push_subscriptions s on s.user_id = mb.user_id
   where p.id = p_pedido_id and p.status = 'aguardando_ofertas'
     and (coalesce(p_raio_de, 0) = 0 or d.km > p_raio_de) and d.km <= least(r.raio_km, p.raio_km)
     and public._vende_tudo(r.tipos_botijao, p.itens) and public._no_horario(r.horarios)
$$;
drop function if exists public.push_destinatarios(uuid);
revoke execute on function public.push_destinatarios(uuid, numeric) from public, anon, authenticated;
grant execute on function public.push_destinatarios(uuid, numeric) to service_role;

create or replace function public._push_pedido_novo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._chamar_push(jsonb_build_object('type', 'INSERT', 'table', 'pedidos_feed',
    'record', jsonb_build_object('id', new.pedido_id, 'raio_de', new.raio_de)));
  return null;
end $$;
drop trigger if exists push_pedido_novo on public.pedidos;
drop trigger if exists push_pedido_novo on public.pedidos_feed;
create trigger push_pedido_novo after insert on public.pedidos_feed
  for each row execute function public._push_pedido_novo();



-- >>>>> 20261216002500_desempenho_admin_semana.sql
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


-- >>>>> 20261216002600_cadastro_pelo_dono.sql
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

-- 4) Excluir o cadastro: ver a migration 32 (pede a frase EXCLUIR MEU DEPOSITO)

revoke execute on function
  public.cadastrar_deposito(text, text, text, text, text, double precision, double precision),
  public.definir_dados_revenda(text, text),
  public.pedir_codigo_empresa(text), public.entrar_com_codigo(text, text)
  from public, anon, authenticated;
grant execute on function public.cadastrar_deposito(text, text, text, text, text, double precision, double precision),
  public.pedir_codigo_empresa(text), public.entrar_com_codigo(text, text) to anon, authenticated;
grant execute on function public.definir_dados_revenda(text, text) to authenticated;


-- >>>>> 20261216002700_links_de_acesso.sql
-- =====================================================================
-- Butigás · 27 · Membros por link de acesso direto
-- O dono cria um link com nome ("Moto do João", "Balcão") para Atendente ou
-- Entregador. Quem abre o link entra direto no painel do depósito, sem número
-- nem código. O link pode ser trocado (o antigo para de funcionar) e o membro
-- desativado, como os de número.
-- Entregas: o entregador aceita a que recebeu ou pega uma sem entregador; o atendente
-- pode trocar o entregador (o anterior perde a entrega na hora).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.revenda_membros alter column telefone drop not null;
alter table public.revenda_membros add column if not exists link_token text;
alter table public.pedidos add column if not exists entregador_aceitou_em timestamptz;
create unique index if not exists revenda_membros_link_idx on public.revenda_membros (link_token) where link_token is not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'revenda_membros_acesso_check') then
    alter table public.revenda_membros add constraint revenda_membros_acesso_check
      check (telefone is not null or link_token is not null);
  end if;
end $$;

-- Conta de login de um link (e-mail interno, nunca usado para enviar nada)
create or replace function public._criar_usuario_link()
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := gen_random_uuid(); v_email text;
begin
  v_email := 'link-' || v_id || '@empresa.butigas.invalid';
  insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change,
                          phone_change, phone_change_token, email_change_token_current, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email, now(),
          '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
          '', '', '', '', '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), 'email', null, now(), now());
  return v_id;
end $$;

-- O dono cria o link com nome e perfil
create or replace function public.criar_link_membro(p_nome text, p_papel text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_id uuid; v_tok text := public._token_hex();
begin
  m := public._exigir_membro(array['dono']);
  if p_papel not in ('atendente','entregador') then raise exception 'papel_invalido'; end if;
  if coalesce(length(trim(p_nome)), 0) not between 2 and 60 then raise exception 'dados_invalidos'; end if;
  if (select count(*) from revenda_membros where revenda_id = m.revenda_id and ativo) >= 50 then
    raise exception 'muitos_membros';
  end if;
  insert into revenda_membros (revenda_id, user_id, telefone, papel, nome, link_token)
  values (m.revenda_id, public._criar_usuario_link(), null, p_papel, trim(p_nome), v_tok)
  returning id into v_id;
  return json_build_object('ok', true, 'membro_id', v_id, 'token', v_tok);
end $$;

-- Troca o link (o anterior para de funcionar para novas entradas)
create or replace function public.novo_link_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_tok text := public._token_hex();
begin
  m := public._exigir_membro(array['dono']);
  update revenda_membros set link_token = v_tok
   where id = p_membro_id and revenda_id = m.revenda_id and link_token is not null;
  if not found then raise exception 'membro_inexistente'; end if;
  return json_build_object('ok', true, 'token', v_tok);
end $$;

create or replace function public.renomear_membro(p_membro_id uuid, p_nome text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if coalesce(length(trim(p_nome)), 0) not between 2 and 60 then raise exception 'dados_invalidos'; end if;
  update revenda_membros set nome = trim(p_nome) where id = p_membro_id and revenda_id = m.revenda_id;
  if not found then raise exception 'membro_inexistente'; end if;
  return json_build_object('ok', true);
end $$;

-- Quem abre o link (sem login): devolve uma senha de uso único para entrar.
-- Link desconhecido, membro desativado ou depósito inativo respondem igual.
create or replace function public.entrar_com_link(p_token text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare mb revenda_membros; v_email text; v_senha text;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{32}$' then return json_build_object('ok', false, 'erro', 'link_invalido'); end if;
  select x.* into mb from revenda_membros x join revendas r on r.id = x.revenda_id
   where x.link_token = p_token and x.ativo and r.ativa;
  if mb.id is null then return json_build_object('ok', false, 'erro', 'link_invalido'); end if;
  select email into v_email from auth.users where id = mb.user_id;
  v_senha := encode(extensions.gen_random_bytes(24), 'hex');
  update auth.users set encrypted_password = extensions.crypt(v_senha, extensions.gen_salt('bf', 10)), updated_at = now()
   where id = mb.user_id;
  return json_build_object('ok', true, 'email', v_email, 'senha', v_senha, 'papel', mb.papel);
end $$;

-- Lista de membros: o dono também recebe o link de cada um
drop function if exists public.membros_da_revenda();
create or replace function public.membros_da_revenda()
returns table (id uuid, telefone text, nome text, papel text, ativo boolean, criado_em timestamptz,
               ultimo_acesso timestamptz, sou_eu boolean, por_link boolean, link_token text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono','atendente']);
  return query
    select mb.id, mb.telefone, mb.nome, mb.papel, mb.ativo, mb.criado_em,
           (select max(a.ultimo_acesso_em) from acessos a where a.user_id = mb.user_id),
           mb.id = m.id, mb.link_token is not null,
           case when m.papel = 'dono' then mb.link_token end
      from revenda_membros mb
     where mb.revenda_id = m.revenda_id
       and (m.papel = 'dono' or mb.ativo)
     order by mb.ativo desc, mb.papel, mb.criado_em;
end $$;

-- Membro de link não vira dono (o dono entra sempre com o próprio WhatsApp)
create or replace function public.alterar_papel_membro(p_membro_id uuid, p_papel text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if p_papel not in ('dono','atendente','entregador') then raise exception 'papel_invalido'; end if;
  select * into alvo from revenda_membros where id = p_membro_id and revenda_id = m.revenda_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;
  if p_papel = 'dono' and alvo.telefone is null then raise exception 'papel_invalido'; end if;
  if alvo.papel = 'dono' and p_papel <> 'dono'
     and (select count(*) from revenda_membros where revenda_id = m.revenda_id and papel = 'dono' and ativo) <= 1 then
    raise exception 'ultimo_dono';
  end if;
  update revenda_membros set papel = p_papel where id = alvo.id;
  return json_build_object('ok', true);
end $$;

-- A entrega só vai para quem é entregador. Trocar o entregador (ex.: o anterior demorou para
-- aceitar) tira a entrega da tela dele na hora, zera o aceite e avisa os dois.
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

-- O entregador aceita a entrega que recebeu, ou pega uma que ainda não tem entregador
create or replace function public.aceitar_entrega(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro(array['entregador']);
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.revenda_id is distinct from m.revenda_id then raise exception 'pedido_inexistente'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
  if p.entregador_membro_id is not null and p.entregador_membro_id <> m.id then raise exception 'entrega_de_outro'; end if;
  update pedidos set entregador_membro_id = m.id, entregador_aceitou_em = coalesce(entregador_aceitou_em, now())
   where id = p.id;
  return json_build_object('ok', true);
end $$;

-- Entrega aceita pelo cliente e ainda sem entregador: os entregadores são avisados para pegar
create or replace function public._notif_entrega_livre() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'oferta_escolhida' and old.status is distinct from 'oferta_escolhida' and new.entregador_membro_id is null then
    perform public._notificar_revenda(new.revenda_id, array['entregador'], 'entregador', 'Entrega disponível',
      public._botijoes(new.itens, new.quantidade) || ' em ' || coalesce(new.bairro, 'bairro não informado') || '. Toque para pegar.',
      '/empresa/entregas');
  end if;
  return null;
exception when others then
  raise warning 'aviso de entrega livre falhou: %', sqlerrm;
  return null;
end $$;
drop trigger if exists notif_entrega_livre on public.pedidos;
create trigger notif_entrega_livre after update of status on public.pedidos
  for each row execute function public._notif_entrega_livre();

drop function if exists public.minhas_entregas();
create or replace function public.minhas_entregas()
returns table (pedido_id uuid, status text, quantidade int, valor numeric, tempo_prometido_min int,
               aceito_em timestamptz, saiu_em timestamptz, prazo_em timestamptz, entregue_em timestamptz,
               endereco text, bairro text, municipio text, lat double precision, lng double precision,
               nome_cliente text, telefone_cliente text, entregador_membro_id uuid, entregador_telefone text,
               entregador_nome text, tentativas_codigo int, travado boolean, cancelado_por text,
               servidor_agora timestamptz, chegou_em timestamptz, token_entregador text, itens jsonb,
               entregador_aceitou_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro();
  -- Terminado o pedido, os dados do cliente saem daqui: ele pode já ter outro endereço
  return query
  select p.id, p.status, p.quantidade, p.valor, p.tempo_prometido_min,
         p.aceito_em, p.saiu_em, p.aceito_em + make_interval(mins => p.tempo_prometido_min), p.entregue_em,
         case when a.aberto then t.endereco_completo end, coalesce(p.bairro, t.bairro), coalesce(p.municipio, t.municipio),
         case when a.aberto then t.lat end, case when a.aberto then t.lng end,
         case when a.aberto then t.nome_cliente end, case when a.aberto then t.telefone_cliente end, p.entregador_membro_id, e.telefone, e.nome,
         p.tentativas_codigo, p.travado_em is not null, p.cancelado_por, now(), p.chegou_em,
         case when p.status in ('oferta_escolhida','em_rota') and m.papel <> 'entregador' then p.token_entregador end,
         p.itens, p.entregador_aceitou_em
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select p.status in ('oferta_escolhida','em_rota') as aberto) a
    left join revenda_membros e on e.id = p.entregador_membro_id
   where p.revenda_id = m.revenda_id
     and (p.status in ('oferta_escolhida','em_rota')
          or (p.status in ('entregue','cancelado')
              and coalesce(p.entregue_em, p.cancelado_em) > now() - interval '24 hours'))
     -- Entregador: as dele e as ainda sem entregador (pode pegar)
     and (m.papel <> 'entregador' or p.entregador_membro_id = m.id
          or (p.entregador_membro_id is null and p.status in ('oferta_escolhida','em_rota')))
   order by case when p.status in ('oferta_escolhida','em_rota') then 0 else 1 end, p.aceito_em;
end $$;

create or replace function public._avancar_entrega(p_pedido_id uuid, p_etapa text, p_membro_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p pedidos;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
  if p_etapa = 'saiu' then
    update pedidos set status = 'em_rota', saiu_em = now(),
                       entregador_membro_id = coalesce(entregador_membro_id, p_membro_id),
                       entregador_aceitou_em = coalesce(entregador_aceitou_em, case when p_membro_id is not null then now() end)
     where id = p.id and status = 'oferta_escolhida';
  elsif p_etapa = 'chegou' then
    if p.status <> 'em_rota' then raise exception 'pedido_nao_editavel'; end if;
    update pedidos set chegou_em = now() where id = p.id and chegou_em is null;
  else
    raise exception 'acao_invalida';
  end if;
end $$;

create or replace function public._avancar_como_membro(p_pedido_id uuid, p_etapa text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro();
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.revenda_id is distinct from m.revenda_id then raise exception 'pedido_inexistente'; end if;
  -- Entregador: só a dele, ou a que ainda não tem entregador (sair para entregar já é pegar)
  if m.papel = 'entregador' and p.entregador_membro_id is not null and p.entregador_membro_id <> m.id then raise exception 'sem_permissao'; end if;
  perform public._avancar_entrega(p.id, p_etapa, case when m.papel = 'entregador' then m.id end);
  return json_build_object('ok', true);
end $$;

revoke execute on function public._criar_usuario_link(), public.criar_link_membro(text, text), public.novo_link_membro(uuid),
  public.renomear_membro(uuid, text), public.entrar_com_link(text), public.membros_da_revenda(),
  public.alterar_papel_membro(uuid, text), public.atribuir_entregador(uuid, uuid), public.aceitar_entrega(uuid),
  public.minhas_entregas(), public._avancar_entrega(uuid, text, uuid), public._avancar_como_membro(uuid, text), public._notif_entrega_livre()
  from public, anon, authenticated;
grant execute on function public.criar_link_membro(text, text), public.novo_link_membro(uuid), public.renomear_membro(uuid, text),
  public.membros_da_revenda(), public.alterar_papel_membro(uuid, text), public.atribuir_entregador(uuid, uuid),
  public.aceitar_entrega(uuid), public.minhas_entregas() to authenticated;
grant execute on function public.entrar_com_link(text) to anon, authenticated;


-- >>>>> 20261216002800_contagens_menu.sql
-- =====================================================================
-- Butigás · 28 · Contadores do menu lateral do depósito
-- Solicitações: pedidos em "Ofertas" (abertos, dentro do raio, que o depósito
-- atende inteiros e ainda não ofertou). Financeiro (dono): faturas fechadas
-- esperando pagamento ou atrasadas.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public.contagens_menu()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas; v_ofertas int := 0; v_faturas int := 0;
begin
  m := public._exigir_membro();
  select * into r from revendas where id = m.revenda_id;
  if m.papel in ('dono','atendente') then
    -- Mesma regra do filtro "Ofertas" da tela Solicitações
    select count(*) into v_ofertas
      from pedidos p
      join tags t on t.id = p.tag_id
      cross join lateral (select public.distancia_km(r.lat, r.lng, coalesce(p.lat, t.lat), coalesce(p.lng, t.lng)) as km) d
     where p.status = 'aguardando_ofertas' and p.ofertas_ate > now()
       and d.km <= p.raio_km and d.km <= r.raio_km
       and public._vende_tudo(r.tipos_botijao, p.itens)
       and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.revenda_id = r.id);
  end if;
  if m.papel = 'dono' then
    select count(*) into v_faturas from faturas where revenda_id = r.id and status in ('aberta','vencida');
  end if;
  return json_build_object('ofertas', v_ofertas, 'faturas', v_faturas);
end $$;

revoke execute on function public.contagens_menu() from public, anon, authenticated;
grant execute on function public.contagens_menu() to authenticated;


-- >>>>> 20261216002900_precos_minimos.sql
-- =====================================================================
-- Butigás · 29 · Valores das ofertas configurados pelo dono
-- Para cada tipo de botijão: o valor que já vem na oferta e o mínimo. O atendente
-- pode baixar o valor até o mínimo (o banco recusa abaixo dele); o dono não tem limite.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.revendas add column if not exists precos jsonb;

-- Soma do mínimo de cada botijão do pedido; nulo se algum tipo do pedido não tem mínimo
create or replace function public._minimo_oferta(p_precos jsonb, p_itens jsonb, p_quantidade int)
returns numeric language sql immutable as $$
  select case when bool_and(p_precos -> (i ->> 'tipo') ->> 'minimo' is not null)
              then sum((p_precos -> (i ->> 'tipo') ->> 'minimo')::numeric * (i ->> 'quantidade')::int) end
    from jsonb_array_elements(coalesce(p_itens, jsonb_build_array(jsonb_build_object('tipo', 'P13', 'quantidade', p_quantidade)))) i
$$;

-- O dono salva os valores: { "P13": { "valor": 120, "minimo": 110 }, ... }
create or replace function public.definir_precos(p_precos jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; k text; v jsonb; v_valor numeric; v_min numeric; v_ok jsonb := '{}'::jsonb;
begin
  m := public._exigir_membro(array['dono']);
  if jsonb_typeof(p_precos) = 'null' then p_precos := null; end if;
  if p_precos is not null and jsonb_typeof(p_precos) <> 'object' then raise exception 'dados_invalidos'; end if;
  for k, v in select * from jsonb_each(coalesce(p_precos, '{}'::jsonb)) loop
    if k not in ('P5','P8','P13','P45') or jsonb_typeof(v) <> 'object' then raise exception 'dados_invalidos'; end if;
    v_valor := nullif(v ->> 'valor', '')::numeric;
    v_min := nullif(v ->> 'minimo', '')::numeric;
    if (v_valor is not null and (v_valor <= 0 or v_valor > 5000))
       or (v_min is not null and (v_min <= 0 or v_min > 5000)) then raise exception 'valor_invalido'; end if;
    if v_valor is not null and v_min is not null and v_min > v_valor then raise exception 'minimo_maior_que_valor'; end if;
    if v_valor is not null or v_min is not null then
      v_ok := v_ok || jsonb_build_object(k, jsonb_build_object('valor', round(v_valor, 2), 'minimo', round(v_min, 2)));
    end if;
  end loop;
  update revendas set precos = nullif(v_ok, '{}'::jsonb) where id = m.revenda_id;
  return json_build_object('ok', true, 'precos', nullif(v_ok, '{}'::jsonb));
end $$;

create or replace function public.enviar_oferta(p_pedido_id uuid, p_valor numeric, p_tempo_min int)
returns json language plpgsql security definer set search_path = public as $$
declare
  m revenda_membros;
  r revendas;
  p pedidos;
  t tags;
  v_n int;
  v_id uuid;
  v_min numeric;
begin
  m := public._exigir_membro(array['dono','atendente']);
  if p_valor is null or p_valor <= 0 or p_valor > 20000 then raise exception 'valor_invalido'; end if;
  if p_tempo_min is null or p_tempo_min not between 5 and 240 then raise exception 'tempo_invalido'; end if;

  select * into r from revendas where id = m.revenda_id for update;
  if not r.ativa then raise exception 'sem_acesso_empresa'; end if;
  if r.bloqueada_financeiro then raise exception 'bloqueada_financeiro'; end if;
  if not (r.atendendo and public._no_horario(r.horarios)) then raise exception 'revenda_fechada'; end if;
  if public._pendentes_revenda(r.id) >= cfg_num('max_pendentes_revenda', 5) then
    raise exception 'limite_pendentes';
  end if;

  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  if p.status <> 'aguardando_ofertas' then raise exception 'pedido_indisponivel'; end if;
  if now() >= p.ofertas_ate then raise exception 'janela_encerrada'; end if;

  if not public._vende_tudo(r.tipos_botijao, p.itens) then raise exception 'tipo_nao_vendido'; end if;
  -- O atendente pode baixar o valor só até o mínimo que o dono configurou
  if m.papel = 'atendente' then
    v_min := public._minimo_oferta(r.precos, p.itens, p.quantidade);
    if v_min is not null and round(p_valor, 2) < v_min then raise exception 'abaixo_do_minimo'; end if;
  end if;
  select * into t from tags where id = p.tag_id;
  if public.distancia_km(r.lat, r.lng, t.lat, t.lng) > least(r.raio_km, p.raio_km) then raise exception 'fora_do_raio'; end if;

  if exists (select 1 from ofertas where pedido_id = p.id and revenda_id = r.id) then
    raise exception 'ja_ofertou';
  end if;
  select count(*) into v_n from ofertas where pedido_id = p.id and status <> 'expirada';
  if v_n >= cfg_num('max_ofertas_pedido', 3) then raise exception 'ofertas_esgotadas'; end if;

  insert into ofertas (pedido_id, revenda_id, membro_id, valor, tempo_estimado_min)
  values (p.id, r.id, m.id, round(p_valor, 2), p_tempo_min)
  returning id into v_id;

  return json_build_object('ok', true, 'oferta_id', v_id);
end $$;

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
                                 'tipos_botijao', r.tipos_botijao, 'precos', r.precos,
                                 'atendendo', r.atendendo, 'horarios', r.horarios,
                                 'no_horario', public._no_horario(r.horarios),
                                 'aberta_agora', (r.atendendo and public._no_horario(r.horarios))),
    'pendentes', public._pendentes_revenda(r.id),
    'max_pendentes', cfg_num('max_pendentes_revenda', 5));
end $$;

revoke execute on function public._minimo_oferta(jsonb, jsonb, int), public.definir_precos(jsonb) from public, anon, authenticated;
grant execute on function public.definir_precos(jsonb) to authenticated;


-- >>>>> 20261216003000_aviso_codigo_admin.sql
-- =====================================================================
-- Butigás · 30 · Aviso ao admin quando um depósito pede o código de acesso
-- Enquanto o envio pelo WhatsApp não é automático, o admin recebe no sininho e no
-- celular o nome do depósito que pediu, e toca para enviar. Também avisa quando o
-- mesmo número pede de novo (o pedido repetido reaproveita a linha da lista).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public._notif_otp() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_dep text; v_fone text;
begin
  if new.tipo = 'empresa_negado' then return null; end if; -- tem aviso próprio, com o motivo
  if tg_op = 'UPDATE' and not (new.tipo = 'empresa' and new.enviado_em is null
                               and new.criado_em is distinct from old.criado_em) then
    return null;
  end if;
  select r.nome || case when r.aguardando_validacao then ' (cadastro novo)' else '' end into v_dep
    from revenda_membros m join revendas r on r.id = m.revenda_id
   where m.telefone = new.telefone
   limit 1;
  v_fone := '(' || substr(new.telefone, 3, 2) || ') ' || substr(new.telefone, 5);
  perform public._notificar_admins('otp',
    case when v_dep is not null then 'Código pedido: ' || v_dep else 'Código aguardando envio' end,
    coalesce(v_dep || ' · ', '') || v_fone || ' está esperando o código de acesso. Toque para enviar pelo WhatsApp.',
    '/admin/otp');
  return null;
exception when others then
  raise warning 'notificação de OTP falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists notif_otp on public.otp_pendentes;
create trigger notif_otp after insert or update of criado_em on public.otp_pendentes
  for each row execute function public._notif_otp();
revoke execute on function public._notif_otp() from public, anon, authenticated;


-- >>>>> 20261216003100_testar_push.sql
-- =====================================================================
-- Butigás · 31 · Botão "Testar" das notificações no celular
-- Manda um aviso pelo servidor para a própria conta (o mesmo caminho dos avisos de
-- verdade). No máximo 5 por hora, para não virar brincadeira.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public.testar_push()
returns json language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  select count(*) into v_n from notificacoes where user_id = auth.uid() and tipo = 'teste' and criado_em > now() - interval '1 hour';
  if v_n >= 5 then raise exception 'muitas_tentativas'; end if;
  perform public._notificar(auth.uid(), 'teste', 'Teste do servidor',
    'Este aviso veio pelo servidor, como os avisos de verdade. Está tudo certo!', '/');
  return json_build_object('ok', true, 'aparelhos', (select count(*) from push_subscriptions where user_id = auth.uid()));
end $$;
revoke execute on function public.testar_push() from public, anon, authenticated;
grant execute on function public.testar_push() to authenticated;


-- >>>>> 20261216003200_confirmar_exclusao.sql
-- =====================================================================
-- Butigás · 32 · Excluir o depósito só escrevendo "EXCLUIR MEU DEPOSITO"
-- A frase é conferida também no banco, não só na tela.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
drop function if exists public.excluir_meu_deposito();
create or replace function public.excluir_meu_deposito(p_confirmacao text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; r revendas; v_hist boolean;
begin
  m := public._exigir_membro(array['dono']);
  -- O dono precisa escrever a frase (maiúsculas ou minúsculas, com ou sem acento)
  if upper(translate(trim(coalesce(p_confirmacao, '')), 'óÓ', 'oO')) <> 'EXCLUIR MEU DEPOSITO' then
    raise exception 'confirmacao_exclusao';
  end if;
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
revoke execute on function public.excluir_meu_deposito(text) from public, anon, authenticated;
grant execute on function public.excluir_meu_deposito(text) to authenticated;


-- >>>>> 20261216003300_admin_convite.sql
-- =====================================================================
-- Butigás · 33 · Depósitos do admin: quem ainda não entrou no app
-- admin_revendas passa a dizer se o cadastro aguarda validação e se o dono nunca
-- entrou, para o admin mandar o convite de apresentação pelo WhatsApp.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.revendas add column if not exists origem text; -- 'importado': veio da lista de prospecção (34)
alter table public.revendas add column if not exists aguardando_validacao boolean not null default false;
drop function if exists public.admin_revendas();
create or replace function public.admin_revendas()
returns table (id uuid, nome text, cnpj text, registro_anp text, telefone_principal text, endereco text,
               municipio text, regiao text, lat double precision, lng double precision, raio_km numeric,
               ativa boolean, bloqueada_financeiro boolean, limite_credito numeric, criado_em timestamptz,
               pendentes int, total_entregas int, mediana_min numeric, pontualidade_pct numeric,
               nao_faturado numeric, em_aberto numeric, membros json, teste boolean,
               aguardando_validacao boolean, dono_nunca_entrou boolean, origem text)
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
           r.teste, r.aguardando_validacao,
           -- O dono nunca abriu o painel: nenhum acesso registrado de um dono deste depósito
           not exists (select 1 from acessos a join revenda_membros d on d.user_id = a.user_id
                        where d.revenda_id = r.id and d.papel = 'dono'),
           r.origem
      from revendas r
      left join estatisticas_revenda e on e.revenda_id = r.id
     order by r.regiao, r.nome;
end $$;
revoke execute on function public.admin_revendas() from public, anon, authenticated;
grant execute on function public.admin_revendas() to authenticated;


-- >>>>> 20261216003400_importar_depositos.sql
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


-- >>>>> 20261216003500_documentos_obrigatorios.sql
-- =====================================================================
-- Butigás · 35 · CNPJ e registro da ANP obrigatórios para receber pedidos
-- O dono entra no painel normalmente, mas o depósito só recebe pedidos (aparece na
-- busca, recebe avisos e pode ofertar) com CNPJ válido e registro da ANP preenchidos.
-- Todas as regras de "quem recebe pedido" já conferem revendas.atendendo: ele passa
-- a ser ligado só com os documentos (o painel não tem mais o botão de atender).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public._atendendo_com_documentos() returns trigger
language plpgsql set search_path = public as $$
begin
  new.cnpj := nullif(regexp_replace(coalesce(new.cnpj, ''), '[^0-9]', '', 'g'), '');
  new.registro_anp := nullif(trim(coalesce(new.registro_anp, '')), '');
  new.atendendo := new.cnpj is not null and new.registro_anp is not null and new.excluida_em is null;
  return new;
end $$;
drop trigger if exists atendendo_com_documentos on public.revendas;
create trigger atendendo_com_documentos before insert or update on public.revendas
  for each row execute function public._atendendo_com_documentos();
-- Aplica a regra aos depósitos que já existem
update public.revendas set atendendo = atendendo where true;

-- O dono informa os documentos no painel
create or replace function public.definir_documentos_revenda(p_cnpj text, p_registro_anp text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_cnpj text := regexp_replace(coalesce(p_cnpj, ''), '[^0-9]', '', 'g');
        v_anp text := trim(coalesce(p_registro_anp, ''));
begin
  m := public._exigir_membro(array['dono']);
  if not public._cnpj_valido(v_cnpj) then raise exception 'cnpj_invalido'; end if;
  if exists (select 1 from revendas where cnpj = v_cnpj and id <> m.revenda_id) then raise exception 'cnpj_ja_cadastrado'; end if;
  -- Registro/autorização da ANP: de 4 a 30 caracteres, com pelo menos 4 números
  if length(v_anp) not between 4 and 30 or length(regexp_replace(v_anp, '[^0-9]', '', 'g')) < 4 then
    raise exception 'anp_invalido';
  end if;
  update revendas set cnpj = v_cnpj, registro_anp = v_anp where id = m.revenda_id;
  return json_build_object('ok', true);
end $$;
revoke execute on function public.definir_documentos_revenda(text, text), public._atendendo_com_documentos() from public, anon, authenticated;
grant execute on function public.definir_documentos_revenda(text, text) to authenticated;

create or replace function public.pedidos_disponiveis()
returns table (pedido_id uuid, bairro text, municipio text, distancia_km numeric, quantidade int,
               criado_em timestamptz, ofertas_ate timestamptz, segundos_restantes int, total_ofertas int,
               minha_oferta_valor numeric, minha_oferta_tempo int, minha_oferta_status text,
               pode_ofertar boolean, motivo text, itens jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  m revenda_membros;
  r revendas;
  v_pend int;
  v_max_pend int := cfg_num('max_pendentes_revenda', 5)::int;
  v_max_of int := cfg_num('max_ofertas_pedido', 3)::int;
begin
  m := public._exigir_membro();
  select * into r from revendas where id = m.revenda_id;
  v_pend := public._pendentes_revenda(r.id);

  return query
  select p.id, t.bairro, t.municipio, round(d.km::numeric, 1), p.quantidade,
         p.criado_em, p.ofertas_ate,
         greatest(0, extract(epoch from (p.ofertas_ate - now())))::int,
         oc.n, mo.valor, mo.tempo_estimado_min, mo.status,
         mt.motivo is null, mt.motivo, p.itens
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select public.distancia_km(r.lat, r.lng, t.lat, t.lng) as km) d
    cross join lateral (select count(*)::int as n from ofertas o
                         where o.pedido_id = p.id and o.status <> 'expirada') oc
    left join ofertas mo on mo.pedido_id = p.id and mo.revenda_id = r.id
    cross join lateral (select case
        when r.bloqueada_financeiro then 'bloqueada_financeiro'
        when m.papel = 'entregador' then 'papel'
        when mo.id is null and (r.cnpj is null or r.registro_anp is null) then 'documentos'
        when mo.id is null and not (r.atendendo and public._no_horario(r.horarios)) then 'fechada'
        when mo.id is not null then 'ja_ofertou'
        when p.ofertas_ate <= now() then 'janela_encerrada'
        when v_pend >= v_max_pend then 'limite_pendentes'
        when oc.n >= v_max_of then 'ofertas_esgotadas'
        else null end as motivo) mt
   where p.status = 'aguardando_ofertas'
     and d.km <= least(r.raio_km, p.raio_km)
     and (public._vende_tudo(r.tipos_botijao, p.itens) or mo.id is not null)
     and (p.ofertas_ate > now() or (mo.id is not null and mo.status = 'pendente'))
   order by p.criado_em;
end $$;

create or replace function public.enviar_oferta(p_pedido_id uuid, p_valor numeric, p_tempo_min int)
returns json language plpgsql security definer set search_path = public as $$
declare
  m revenda_membros;
  r revendas;
  p pedidos;
  t tags;
  v_n int;
  v_id uuid;
  v_min numeric;
begin
  m := public._exigir_membro(array['dono','atendente']);
  if p_valor is null or p_valor <= 0 or p_valor > 20000 then raise exception 'valor_invalido'; end if;
  if p_tempo_min is null or p_tempo_min not between 5 and 240 then raise exception 'tempo_invalido'; end if;

  select * into r from revendas where id = m.revenda_id for update;
  if not r.ativa then raise exception 'sem_acesso_empresa'; end if;
  if r.bloqueada_financeiro then raise exception 'bloqueada_financeiro'; end if;
  if r.cnpj is null or r.registro_anp is null then raise exception 'documentos_pendentes'; end if;
  if not (r.atendendo and public._no_horario(r.horarios)) then raise exception 'revenda_fechada'; end if;
  if public._pendentes_revenda(r.id) >= cfg_num('max_pendentes_revenda', 5) then
    raise exception 'limite_pendentes';
  end if;

  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  if p.status <> 'aguardando_ofertas' then raise exception 'pedido_indisponivel'; end if;
  if now() >= p.ofertas_ate then raise exception 'janela_encerrada'; end if;

  if not public._vende_tudo(r.tipos_botijao, p.itens) then raise exception 'tipo_nao_vendido'; end if;
  -- O atendente pode baixar o valor só até o mínimo que o dono configurou
  if m.papel = 'atendente' then
    v_min := public._minimo_oferta(r.precos, p.itens, p.quantidade);
    if v_min is not null and round(p_valor, 2) < v_min then raise exception 'abaixo_do_minimo'; end if;
  end if;
  select * into t from tags where id = p.tag_id;
  if public.distancia_km(r.lat, r.lng, t.lat, t.lng) > least(r.raio_km, p.raio_km) then raise exception 'fora_do_raio'; end if;

  if exists (select 1 from ofertas where pedido_id = p.id and revenda_id = r.id) then
    raise exception 'ja_ofertou';
  end if;
  select count(*) into v_n from ofertas where pedido_id = p.id and status <> 'expirada';
  if v_n >= cfg_num('max_ofertas_pedido', 3) then raise exception 'ofertas_esgotadas'; end if;

  insert into ofertas (pedido_id, revenda_id, membro_id, valor, tempo_estimado_min)
  values (p.id, r.id, m.id, round(p_valor, 2), p_tempo_min)
  returning id into v_id;

  return json_build_object('ok', true, 'oferta_id', v_id);
end $$;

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
                                 'tipos_botijao', r.tipos_botijao, 'precos', r.precos,
                                 'cnpj', r.cnpj, 'registro_anp', r.registro_anp,
                                 'documentos_ok', (r.cnpj is not null and r.registro_anp is not null),
                                 'atendendo', r.atendendo, 'horarios', r.horarios,
                                 'no_horario', public._no_horario(r.horarios),
                                 'aberta_agora', (r.atendendo and public._no_horario(r.horarios))),
    'pendentes', public._pendentes_revenda(r.id),
    'max_pendentes', cfg_num('max_pendentes_revenda', 5));
end $$;


-- >>>>> 20261217003600_lembrete_recompra.sql
-- =====================================================================
-- Butigás · 36 · Lembrete de recompra
-- Uma vez por dia (10h de Brasília), quem recebeu o último gás há uns 40 dias — ou no
-- ritmo próprio, para quem já pediu mais de uma vez — recebe no sininho e no celular:
-- "Seu gás deve estar acabando?". Um lembrete por pedido; nunca com pedido em andamento.
-- O cliente pode desligar em Meus pedidos.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.pedidos add column if not exists lembrete_recompra_em timestamptz;
alter table public.tags add column if not exists lembrete_recompra boolean not null default true;
insert into public.config (chave, valor, descricao) values
  ('lembrete_recompra_dias', '40', 'Dias depois da entrega para lembrar o cliente de pedir de novo (quem pediu mais vezes segue o próprio ritmo)')
on conflict (chave) do nothing;

create index if not exists pedidos_entregues_lembrete_idx on public.pedidos (entregue_em) where status = 'entregue' and lembrete_recompra_em is null;

create or replace function public._lembrar_recompra()
returns int language plpgsql security definer set search_path = public as $$
declare v_padrao int := greatest(cfg_num('lembrete_recompra_dias', 40)::int, 7); n int := 0; x record;
begin
  perform set_config('butigas.silencio', 'on', true); -- só a notificação avisa; sem sinal de tempo real por pedido
  for x in
    with ultimo as (
      -- o último gás entregue de cada endereço, ainda sem lembrete (antes da limpeza de 90 dias)
      select distinct on (p.tag_id) p.id, p.tag_id, p.entregue_em, p.itens, p.quantidade
        from pedidos p
       where p.status = 'entregue' and p.entregue_em > now() - interval '85 days'
       order by p.tag_id, p.entregue_em desc
    ), ritmo as (
      -- intervalo médio entre as entregas do mesmo endereço no último ano (de 15 a 90 dias)
      select tag_id, least(greatest(avg(extract(epoch from dif) / 86400), 15), 90) as dias
        from (select tag_id, entregue_em - lag(entregue_em) over (partition by tag_id order by entregue_em) as dif
                from pedidos where status = 'entregue' and entregue_em > now() - interval '365 days') g
       where dif is not null
       group by tag_id
    )
    select u.id, t.user_id, u.itens, u.quantidade,
           floor(extract(epoch from now() - u.entregue_em) / 86400)::int as passaram
      from ultimo u
      join tags t on t.id = u.tag_id
      left join ritmo r on r.tag_id = u.tag_id
      join pedidos pu on pu.id = u.id
     where pu.lembrete_recompra_em is null
       and t.user_id is not null and t.status = 'ativa' and t.lembrete_recompra
       and u.entregue_em < now() - make_interval(days => coalesce(r.dias, v_padrao)::int)
       and not exists (select 1 from pedidos a where a.tag_id = u.tag_id
                        and a.status in ('aguardando_ofertas','oferta_escolhida','em_rota'))
  loop
    perform public._notificar(x.user_id, 'recompra', 'Seu gás deve estar acabando?',
      'Faz ' || x.passaram || ' dias que chegou o seu ' || public._botijoes(x.itens, x.quantidade)
        || '. Peça de novo com um toque e receba as ofertas dos depósitos perto de você.',
      '/meus-pedidos?pedir=novo');
    update pedidos set lembrete_recompra_em = now() where id = x.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- O cliente liga ou desliga os lembretes (vale para os endereços deste aparelho)
create or replace function public.definir_lembrete_recompra(p_ligado boolean)
returns json language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  update tags set lembrete_recompra = coalesce(p_ligado, true) where user_id = auth.uid();
  return json_build_object('ok', true, 'ligado', coalesce(p_ligado, true));
end $$;

-- Meus pedidos também diz se o lembrete está ligado
create or replace function public.meus_pedidos(p_limite int default 50)
returns json language plpgsql security definer set search_path = public as $$
declare v json;
begin
  if auth.uid() is null then return json_build_object('total', 0, 'itens', '[]'::json); end if;
  select json_build_object(
    'total', (select count(*) from pedidos p join tags t on t.id = p.tag_id where t.user_id = auth.uid()),
    'lembrete_recompra', coalesce((select bool_and(lembrete_recompra) from tags where user_id = auth.uid()), true),
    'itens', coalesce((select json_agg(x.j order by x.criado_em desc) from (
       select p.criado_em, public.pedido_do_cliente(p.id)::jsonb
              || jsonb_build_object('criado_em', p.criado_em, 'tags', jsonb_build_object('codigo', t.codigo, 'endereco_completo', t.endereco_completo)) as j
         from pedidos p join tags t on t.id = p.tag_id
        where t.user_id = auth.uid()
        order by p.criado_em desc
        limit least(greatest(coalesce(p_limite, 50), 1), 100)) x), '[]'::json))
    into v;
  return v;
end $$;

revoke execute on function public._lembrar_recompra(), public.definir_lembrete_recompra(boolean), public.meus_pedidos(int)
  from public, anon, authenticated;
grant execute on function public.definir_lembrete_recompra(boolean), public.meus_pedidos(int) to authenticated;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('butigas-lembrete-recompra', '0 13 * * *', 'select public._lembrar_recompra()'); -- 10h em Brasília
  end if;
exception when others then
  raise notice 'agendamento do lembrete de recompra: %', sqlerrm;
end $$;


-- >>>>> 20261217003700_galao_agua.sql
-- =====================================================================
-- Butigás · 37 · Galão de água mineral de 20 L
-- Os depósitos costumam vender água: o galão (AGUA20) entra como mais um item do
-- pedido, junto com os botijões ou sozinho. Mesmas regras: o depósito marca se vende,
-- define valor e mínimo, e só recebe o pedido que atende inteiro.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Texto dos itens: "2 botijões P13 + 1 galão de água 20 L"
create or replace function public._botijoes(p_itens jsonb, p_total int)
returns text language sql immutable as $$
  select coalesce(
    (select string_agg(
       case when i ->> 'tipo' = 'AGUA20'
            then (i ->> 'quantidade') || case when (i ->> 'quantidade')::int = 1 then ' galão' else ' galões' end || ' de água 20 L'
            else (i ->> 'quantidade') || case when (i ->> 'quantidade')::int = 1 then ' botijão ' else ' botijões ' end || (i ->> 'tipo') end,
       ' + ' order by n)
       from jsonb_array_elements(p_itens) with ordinality x(i, n)),
    p_total || case when p_total = 1 then ' botijão' else ' botijões' end)
$$;

-- O pedido é só de água? (o lembrete de recompra fala de água em vez de gás)
create or replace function public._so_agua(p_itens jsonb)
returns boolean language sql immutable as $$
  select coalesce(p_itens is not null and jsonb_array_length(p_itens) > 0
         and not exists (select 1 from jsonb_array_elements(p_itens) i where i ->> 'tipo' <> 'AGUA20'), false)
$$;

create or replace function public._conferir_itens(p_itens jsonb)
returns jsonb language plpgsql immutable as $$
declare i jsonb; v_total int := 0; v_tipos text[] := array['P5','P8','P13','P45','AGUA20']; v_vistos text[] := '{}'; v jsonb;
begin
  if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) not between 1 and 5 then
    raise exception 'tipo_invalido';
  end if;
  for i in select * from jsonb_array_elements(p_itens) loop
    if not coalesce((i ->> 'tipo') = any (v_tipos), false) or (i ->> 'tipo') = any (v_vistos) then raise exception 'tipo_invalido'; end if;
    if coalesce(i ->> 'quantidade', '') !~ '^[1-9][0-9]?$' then raise exception 'quantidade_invalida'; end if;
    v_vistos := v_vistos || (i ->> 'tipo');
    v_total := v_total + (i ->> 'quantidade')::int;
  end loop;
  if v_total > 20 then raise exception 'quantidade_invalida'; end if;
  select jsonb_agg(jsonb_build_object('tipo', x ->> 'tipo', 'quantidade', (x ->> 'quantidade')::int) order by array_position(v_tipos, x ->> 'tipo'))
    into v from jsonb_array_elements(p_itens) x;
  return v;
end $$;

create or replace function public.definir_tipos_botijao(p_tipos text[])
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v text[];
begin
  m := public._exigir_membro(array['dono']);
  select array_agg(x order by n) into v
    from unnest(array['P5','P8','P13','P45','AGUA20']) with ordinality y(x, n) where x = any (p_tipos);
  if v is null or cardinality(v) <> (select count(distinct x) from unnest(p_tipos) x where x is not null) then
    raise exception 'tipo_invalido';
  end if;
  update revendas set tipos_botijao = v where id = m.revenda_id;
  return json_build_object('ok', true, 'tipos_botijao', v);
end $$;

create or replace function public.definir_precos(p_precos jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; k text; v jsonb; v_valor numeric; v_min numeric; v_ok jsonb := '{}'::jsonb;
begin
  m := public._exigir_membro(array['dono']);
  if jsonb_typeof(p_precos) = 'null' then p_precos := null; end if;
  if p_precos is not null and jsonb_typeof(p_precos) <> 'object' then raise exception 'dados_invalidos'; end if;
  for k, v in select * from jsonb_each(coalesce(p_precos, '{}'::jsonb)) loop
    if k not in ('P5','P8','P13','P45','AGUA20') or jsonb_typeof(v) <> 'object' then raise exception 'dados_invalidos'; end if;
    v_valor := nullif(v ->> 'valor', '')::numeric;
    v_min := nullif(v ->> 'minimo', '')::numeric;
    if (v_valor is not null and (v_valor <= 0 or v_valor > 5000))
       or (v_min is not null and (v_min <= 0 or v_min > 5000)) then raise exception 'valor_invalido'; end if;
    if v_valor is not null and v_min is not null and v_min > v_valor then raise exception 'minimo_maior_que_valor'; end if;
    if v_valor is not null or v_min is not null then
      v_ok := v_ok || jsonb_build_object(k, jsonb_build_object('valor', round(v_valor, 2), 'minimo', round(v_min, 2)));
    end if;
  end loop;
  update revendas set precos = nullif(v_ok, '{}'::jsonb) where id = m.revenda_id;
  return json_build_object('ok', true, 'precos', nullif(v_ok, '{}'::jsonb));
end $$;

create or replace function public._lembrar_recompra()
returns int language plpgsql security definer set search_path = public as $$
declare v_padrao int := greatest(cfg_num('lembrete_recompra_dias', 40)::int, 7); n int := 0; x record;
begin
  perform set_config('butigas.silencio', 'on', true); -- só a notificação avisa; sem sinal de tempo real por pedido
  for x in
    with ultimo as (
      -- o último gás entregue de cada endereço, ainda sem lembrete (antes da limpeza de 90 dias)
      select distinct on (p.tag_id) p.id, p.tag_id, p.entregue_em, p.itens, p.quantidade
        from pedidos p
       where p.status = 'entregue' and p.entregue_em > now() - interval '85 days'
       order by p.tag_id, p.entregue_em desc
    ), ritmo as (
      -- intervalo médio entre as entregas do mesmo endereço no último ano (de 15 a 90 dias)
      select tag_id, least(greatest(avg(extract(epoch from dif) / 86400), 15), 90) as dias
        from (select tag_id, entregue_em - lag(entregue_em) over (partition by tag_id order by entregue_em) as dif
                from pedidos where status = 'entregue' and entregue_em > now() - interval '365 days') g
       where dif is not null
       group by tag_id
    )
    select u.id, t.user_id, u.itens, u.quantidade,
           floor(extract(epoch from now() - u.entregue_em) / 86400)::int as passaram
      from ultimo u
      join tags t on t.id = u.tag_id
      left join ritmo r on r.tag_id = u.tag_id
      join pedidos pu on pu.id = u.id
     where pu.lembrete_recompra_em is null
       and t.user_id is not null and t.status = 'ativa' and t.lembrete_recompra
       and u.entregue_em < now() - make_interval(days => coalesce(r.dias, v_padrao)::int)
       and not exists (select 1 from pedidos a where a.tag_id = u.tag_id
                        and a.status in ('aguardando_ofertas','oferta_escolhida','em_rota'))
  loop
    perform public._notificar(x.user_id, 'recompra',
      case when public._so_agua(x.itens) then 'Sua água deve estar acabando?' else 'Seu gás deve estar acabando?' end,
      'Faz ' || x.passaram || ' dias que chegou o seu ' || public._botijoes(x.itens, x.quantidade)
        || '. Peça de novo com um toque e receba as ofertas dos depósitos perto de você.',
      '/meus-pedidos?pedir=novo');
    update pedidos set lembrete_recompra_em = now() where id = x.id;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public._so_agua(jsonb) from public, anon, authenticated;


-- >>>>> 20261217003800_busca_progressiva.sql
-- =====================================================================
-- Butigás · 38 · Busca direto nos depósitos aptos, de 5 em 5 km até 100 km
-- Só entram na busca os depósitos que atendem o pedido inteiro (gás, água ou os dois),
-- abertos agora e com raio de entrega que alcança o cliente.
-- 1) O pedido começa no anel do depósito apto mais próximo (não espera anéis vazios).
-- 2) A cada passo (45 s sem oferta), salta para o anel do próximo depósito apto.
-- 3) Sem nenhum apto adiante, avança de 5 em 5 km até 100 km (pega quem abrir depois).
-- Pode ser rodada mais de uma vez.
-- =====================================================================
insert into public.config (chave, valor, descricao) values
  ('passo_busca_km', '5', 'Tamanho de cada anel da busca (km)'),
  ('raio_maximo_busca_km', '100', 'Até onde a busca chega (km); o maior raio de entrega de um depósito é 100 km')
on conflict (chave) do nothing;

-- Anéis da busca: 5, 10, 15 … até 100 km
create or replace function public._raios_busca()
returns numeric[] language sql stable security definer set search_path = public as $$
  select array_agg(x::numeric order by x)
    from generate_series(greatest(cfg_num('passo_busca_km', 5), 1)::int,
                         least(greatest(cfg_num('raio_maximo_busca_km', 100), 5), 100)::int,
                         greatest(cfg_num('passo_busca_km', 5), 1)::int) x
$$;

-- Anel que contém uma distância (12 km -> 15 km); nulo se passar do máximo
create or replace function public._anel_de(p_km double precision)
returns numeric language sql stable security definer set search_path = public as $$
  select min(x) from unnest(public._raios_busca()) x where p_km is not null and x >= p_km
$$;

-- Distância do depósito apto mais próximo além de p_acima km: aberto agora, sem bloqueio,
-- com os documentos (atendendo), que vende tudo do pedido e cujo raio de entrega alcança o cliente.
-- Só a conta de distância (barata) para todos; horário e itens só para os que estão no alcance.
create or replace function public._apto_mais_proximo(p_lat double precision, p_lng double precision, p_itens jsonb, p_acima numeric)
returns double precision language sql stable security definer set search_path = public as $$
  with perto as materialized (
    select d.km, r.tipos_botijao, r.horarios
      from revendas r
      cross join lateral (select public.distancia_km(r.lat, r.lng, p_lat, p_lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and abs(r.lat - p_lat) <= r.raio_km / 111.0
       and d.km > coalesce(p_acima, 0) and d.km <= r.raio_km)
  select km from perto
   where public._vende_tudo(perto.tipos_botijao, p_itens) and public._no_horario(perto.horarios)
   order by km limit 1
$$;

-- Próximo anel: o do próximo depósito apto; sem nenhum adiante, o anel seguinte (de 5 em 5)
create or replace function public._proximo_raio(p public.pedidos)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(
    public._anel_de(public._apto_mais_proximo(t.lat, t.lng, p.itens, p.raio_km)),
    (select min(x) from unnest(public._raios_busca()) x where x > p.raio_km))
    from tags t where t.id = p.tag_id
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

create or replace function public.pedido_do_cliente(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_nome text;
  v_aberto boolean;
  v_prazo timestamptz;
  v_tol interval := make_interval(mins => cfg_num('tolerancia_atraso_min', 15)::int);
  v_pode_cancelar boolean;
  v_prox numeric;
begin
  if not public._sou_cliente_do_pedido(p_pedido_id) then
    raise exception 'pedido_inexistente';
  end if;

  perform public._expirar_pedido(p_pedido_id);
  select * into p from pedidos where id = p_pedido_id;
  select nome into v_nome from revendas where id = p.revenda_id;

  if p.status = 'aguardando_ofertas' then v_prox := public._proximo_raio(p); end if;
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
    'raio_km', p.raio_km,
    -- Anéis mostrados ao cliente: até 3 já percorridos (o atual incluído) e o próximo
    'raios', (select array_agg(x order by x) from (
                (select x from unnest(public._raios_busca()) x where x <= p.raio_km order by x desc limit 3)
                union select v_prox where v_prox is not null) a),
    'proximo_raio_em', case when v_prox is not null
                            then p.raio_atualizado_em + make_interval(secs => greatest(cfg_num('passo_raio_seg', 45)::int, 10)) end);
end $$;

revoke execute on function public._anel_de(double precision), public._apto_mais_proximo(double precision, double precision, jsonb, numeric)
  from public, anon, authenticated;


-- >>>>> 20261217003900_visitas_depositos.sql
-- =====================================================================
-- Butigás · 39 · Visitas aos depósitos (admin)
-- O admin visita os depósitos para apresentar o app: marca a visita com um toque
-- (fica a data), filtra os não visitados e monta a rota na tela.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.revendas add column if not exists visitado_em timestamptz;

create or replace function public.admin_marcar_visita(p_revenda_id uuid, p_visitado boolean)
returns json language plpgsql security definer set search_path = public as $$
declare v timestamptz;
begin
  perform public._exigir_admin();
  update revendas set visitado_em = case when coalesce(p_visitado, true) then now() end
   where id = p_revenda_id returning visitado_em into v;
  if not found then raise exception 'revenda_inexistente'; end if;
  return json_build_object('ok', true, 'visitado_em', v);
end $$;
revoke execute on function public.admin_marcar_visita(uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_marcar_visita(uuid, boolean) to authenticated;

drop function if exists public.admin_revendas();
create or replace function public.admin_revendas()
returns table (id uuid, nome text, cnpj text, registro_anp text, telefone_principal text, endereco text,
               municipio text, regiao text, lat double precision, lng double precision, raio_km numeric,
               ativa boolean, bloqueada_financeiro boolean, limite_credito numeric, criado_em timestamptz,
               pendentes int, total_entregas int, mediana_min numeric, pontualidade_pct numeric,
               nao_faturado numeric, em_aberto numeric, membros json, teste boolean,
               aguardando_validacao boolean, dono_nunca_entrou boolean, origem text,
               visitado_em timestamptz)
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
           r.teste, r.aguardando_validacao,
           -- O dono nunca abriu o painel: nenhum acesso registrado de um dono deste depósito
           not exists (select 1 from acessos a join revenda_membros d on d.user_id = a.user_id
                        where d.revenda_id = r.id and d.papel = 'dono'),
           r.origem, r.visitado_em
      from revendas r
      left join estatisticas_revenda e on e.revenda_id = r.id
     order by r.regiao, r.nome;
end $$;
revoke execute on function public.admin_revendas() from public, anon, authenticated;
grant execute on function public.admin_revendas() to authenticated;


-- >>>>> 20261217004000_acoes_protegidas.sql
-- =====================================================================
-- Butigás · 40 · Ações de visitante protegidas contra robôs
-- Cadastrar depósito e pedir código passam pela função "protegido" (que confere a
-- verificação anti-robô); o banco não aceita mais a chamada direta de visitante.
-- O pedido de cadastro pelo Jãozin (antigo) não é mais usado: também sai do ar para visitante.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
revoke execute on function public.cadastrar_deposito(text, text, text, text, text, double precision, double precision),
  public.pedir_codigo_empresa(text), public.solicitar_cadastro_revenda(text, text, text)
  from public, anon, authenticated;
grant execute on function public.cadastrar_deposito(text, text, text, text, text, double precision, double precision),
  public.pedir_codigo_empresa(text), public.solicitar_cadastro_revenda(text, text, text)
  to service_role;


-- >>>>> 20261217004100_travas_pedidos.sql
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


-- >>>>> 20261218004200_codigo_por_sms.sql
-- =====================================================================
-- Butigás · 42 · Código de acesso do depósito por SMS (Comtele)
-- Quando um código de depósito é criado (Receber código ou cadastro), o banco chama a
-- função enviar-sms na hora. Se a Comtele aceitar, o código fica marcado como enviado
-- por SMS; se não, continua pendente na tela Códigos para o admin mandar pelo WhatsApp.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.otp_pendentes add column if not exists enviado_via text;

-- O número precisa existir no banco: membro ativo de um depósito (dono, atendente ou entregador)
-- ou empresa da lista de prospecção que não pediu para ficar de fora
create or replace function public._contato_cadastrado(p_tel text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from revenda_membros m join revendas r on r.id = m.revenda_id
                  where m.telefone = p_tel and m.ativo and r.excluida_em is null)
      or exists (select 1 from prospects p
                  where p.revenda_id is null and p.status_prospeccao <> 'descartado'
                    and public._tel_curto(coalesce(nullif(p.telefone1, ''), p.telefone2)) = public._tel_curto(p_tel))
$$;

-- A função enviar-sms pede aqui o telefone e o código: só sai se o código ainda está pendente,
-- é de acesso de depósito e o número existe no banco
create or replace function public.otp_para_sms(p_id uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('telefone', o.telefone, 'codigo', o.codigo)
    from otp_pendentes o
   where o.id = p_id and o.tipo = 'empresa' and o.enviado_em is null and coalesce(o.codigo, '') <> ''
     and public._contato_cadastrado(o.telefone)
$$;

-- Chama a função enviar-sms (o endereço é o mesmo do enviar-push, trocando o nome)
create or replace function public._sms_codigo() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  if new.tipo is distinct from 'empresa' or new.enviado_em is not null or coalesce(new.codigo, '') = '' then return null; end if;
  if not public._contato_cadastrado(new.telefone) then return null; end if;  -- número fora do banco: nada de SMS
  if tg_op = 'UPDATE' and new.criado_em is not distinct from old.criado_em then return null; end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    return null;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'butigas_push_url'),
                    max(decrypted_secret) filter (where name = 'butigas_push_segredo')
               from vault.decrypted_secrets where name in ('butigas_push_url', 'butigas_push_segredo')$q$
    into v_url, v_seg;
  if v_url is null or v_seg is null then return null; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 8000)'
    using replace(v_url, '/enviar-push', '/enviar-sms'),
          jsonb_build_object('otp_id', new.id),
          jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
  return null;
exception when others then
  raise warning 'sms do código falhou: %', sqlerrm;  -- o código continua pendente para o admin
  return null;
end $$;

drop trigger if exists sms_codigo on public.otp_pendentes;
create trigger sms_codigo after insert or update of criado_em on public.otp_pendentes
  for each row execute function public._sms_codigo();

-- A função enviar-sms marca o código como enviado quando a Comtele aceita
create or replace function public.marcar_otp_sms(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update otp_pendentes set enviado_em = now(), enviado_via = 'sms' where id = p_id and enviado_em is null
$$;

-- Aviso ao admin: o código vai por SMS; o WhatsApp fica de reserva
create or replace function public._notif_otp() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_dep text; v_fone text;
begin
  if new.tipo = 'empresa_negado' then return null; end if; -- tem aviso próprio, com o motivo
  if tg_op = 'UPDATE' and not (new.tipo = 'empresa' and new.enviado_em is null
                               and new.criado_em is distinct from old.criado_em) then
    return null;
  end if;
  select r.nome || case when r.aguardando_validacao then ' (cadastro novo)' else '' end into v_dep
    from revenda_membros m join revendas r on r.id = m.revenda_id
   where m.telefone = new.telefone
   limit 1;
  v_fone := '(' || substr(new.telefone, 3, 2) || ') ' || substr(new.telefone, 5);
  perform public._notificar_admins('otp',
    case when v_dep is not null then 'Código pedido: ' || v_dep else 'Código aguardando envio' end,
    coalesce(v_dep || ' · ', '') || v_fone || ' pediu o código de acesso. Ele vai por SMS automaticamente; se não chegar, toque para enviar pelo WhatsApp.',
    '/admin/otp');
  return null;
exception when others then
  raise warning 'notificação de OTP falhou: %', sqlerrm;
  return null;
end $$;

revoke execute on function public._sms_codigo(), public.marcar_otp_sms(uuid), public._notif_otp(),
  public._contato_cadastrado(text), public.otp_para_sms(uuid) from public, anon, authenticated;
grant execute on function public.marcar_otp_sms(uuid), public.otp_para_sms(uuid) to service_role;


-- >>>>> 20261218004300_celular_cliente.sql
-- =====================================================================
-- Butigás · 43 · Celular confirmado por SMS no primeiro pedido
-- No primeiro pedido do aparelho, o cliente informa o celular e digita o código de 4 números
-- que chega por SMS. Assim cada conta fica ligada a um celular de verdade (contra pedido falso)
-- e o depósito escolhido tem um contato para a entrega. Dos próximos pedidos em diante, nada muda.
-- Quem já recebeu uma entrega pelo app não precisa confirmar. Desligar: config
-- verificar_celular_cliente = 'nao'. Pode ser rodada mais de uma vez.
-- =====================================================================
insert into public.config (chave, valor, descricao) values
  ('verificar_celular_cliente', 'sim', 'Primeiro pedido só com o celular confirmado por SMS (sim/nao)'),
  ('max_sms_cliente_dia', '500', 'Teto de SMS de confirmação de cliente por dia (protege o saldo de SMS)')
on conflict (chave) do nothing;

-- Celular confirmado de cada aparelho (conta anônima). Some junto com a conta ("Excluir meus dados").
create table if not exists public.celulares_cliente (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  telefone      text not null,
  verificado_em timestamptz not null default now()
);
create index if not exists celulares_cliente_tel_idx on public.celulares_cliente (telefone);
alter table public.celulares_cliente enable row level security;

-- Códigos enviados (valem 10 minutos, 5 tentativas)
create table if not exists public.codigos_cliente (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  telefone    text not null,
  codigo      text not null check (codigo ~ '^[0-9]{4}$'),
  tentativas  int not null default 0,
  criado_em   timestamptz not null default now(),
  enviado_em  timestamptz
);
create index if not exists codigos_cliente_user_idx on public.codigos_cliente (user_id, criado_em desc);
create index if not exists codigos_cliente_tel_idx on public.codigos_cliente (telefone, criado_em desc);
create index if not exists codigos_cliente_criado_idx on public.codigos_cliente (criado_em);
alter table public.codigos_cliente enable row level security;
revoke all on public.celulares_cliente, public.codigos_cliente from anon, authenticated;

-- Precisa confirmar? Só se a trava estiver ligada, o aparelho ainda não confirmou e nunca recebeu entrega
create or replace function public._precisa_celular(p_uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select cfg_txt('verificar_celular_cliente', 'sim') = 'sim'
     and not exists (select 1 from celulares_cliente where user_id = p_uid)
     and not exists (select 1 from pedidos p join tags t on t.id = p.tag_id
                      where t.user_id = p_uid and p.status = 'entregue')
$$;

create or replace function public.meu_celular()
returns json language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_tel text;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  select telefone into v_tel from celulares_cliente where user_id = v_uid;
  return json_build_object('precisa', public._precisa_celular(v_uid), 'telefone', v_tel);
end $$;

-- Envia o código por SMS. As travas vêm antes de gastar SMS.
create or replace function public.pedir_codigo_cliente(p_telefone text)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_tel text; v_ult timestamptz;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  v_tel := public._normalizar_telefone(p_telefone);
  if substr(v_tel, 5, 1) <> '9' or length(v_tel) <> 13 then raise exception 'celular_invalido'; end if;
  -- Celular de quem foi bloqueado por trote não confirma outra conta
  if exists (select 1 from tags where status = 'bloqueada' and telefone_cliente = v_tel)
     or exists (select 1 from celulares_cliente c join tags t on t.user_id = c.user_id
                 where c.telefone = v_tel and t.status = 'bloqueada') then
    raise exception 'tag_bloqueada';
  end if;

  delete from codigos_cliente where criado_em < now() - interval '1 day';
  select max(criado_em) into v_ult from codigos_cliente where user_id = v_uid;
  if v_ult > now() - interval '30 seconds' then raise exception 'aguarde_reenviar'; end if;
  if (select count(*) from codigos_cliente where user_id = v_uid and criado_em > now() - interval '1 hour') >= 3
     or (select count(*) from codigos_cliente where telefone = v_tel and criado_em > now() - interval '1 hour') >= 3 then
    raise exception 'muitos_codigos';
  end if;
  if (select count(*) from codigos_cliente where criado_em > now() - interval '1 day') >= cfg_num('max_sms_cliente_dia', 500) then
    raise exception 'sistema_ocupado';
  end if;
  perform public._limitar_ip('sms_cliente', 5, interval '1 hour');

  insert into codigos_cliente (user_id, telefone, codigo)
  values (v_uid, v_tel, lpad((floor(random() * 10000))::int::text, 4, '0'));  -- o gatilho manda o SMS
  return json_build_object('ok', true, 'telefone', v_tel);
end $$;

-- Confere o código: certo, o aparelho fica confirmado com esse celular
create or replace function public.confirmar_codigo_cliente(p_codigo text)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); c codigos_cliente;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  select * into c from codigos_cliente where user_id = v_uid order by criado_em desc limit 1 for update;
  if c.id is null or c.criado_em < now() - interval '10 minutes' then raise exception 'codigo_expirado'; end if;
  if c.tentativas >= 5 then raise exception 'codigo_travado'; end if;
  if c.codigo <> regexp_replace(coalesce(p_codigo, ''), '\D', '', 'g') then
    -- Responde sem erro: um erro desfaria a contagem de tentativas
    update codigos_cliente set tentativas = tentativas + 1 where id = c.id;
    return json_build_object('ok', false, 'erro', case when c.tentativas + 1 >= 5 then 'codigo_travado' else 'codigo_invalido' end);
  end if;
  insert into celulares_cliente (user_id, telefone) values (v_uid, c.telefone)
  on conflict (user_id) do update set telefone = excluded.telefone, verificado_em = now();
  delete from codigos_cliente where user_id = v_uid;
  -- O depósito escolhido vê este número (só depois que o cliente aceita a oferta dele)
  update tags set telefone_cliente = c.telefone where user_id = v_uid and status = 'ativa';
  return json_build_object('ok', true, 'telefone', c.telefone);
end $$;

-- SMS: o banco chama a função enviar-sms só com o id; ela busca telefone e código aqui
create or replace function public._sms_codigo_cliente() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    return null;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'butigas_push_url'),
                    max(decrypted_secret) filter (where name = 'butigas_push_segredo')
               from vault.decrypted_secrets where name in ('butigas_push_url', 'butigas_push_segredo')$q$
    into v_url, v_seg;
  if v_url is null or v_seg is null then return null; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 8000)'
    using replace(v_url, '/enviar-push', '/enviar-sms'),
          jsonb_build_object('codigo_cliente_id', new.id),
          jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
  return null;
exception when others then
  raise warning 'sms do cliente falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists sms_codigo_cliente on public.codigos_cliente;
create trigger sms_codigo_cliente after insert on public.codigos_cliente
  for each row execute function public._sms_codigo_cliente();

create or replace function public.codigo_cliente_para_sms(p_id uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('telefone', telefone, 'codigo', codigo)
    from codigos_cliente where id = p_id and enviado_em is null and criado_em > now() - interval '10 minutes'
$$;

create or replace function public.marcar_codigo_cliente_sms(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update codigos_cliente set enviado_em = now() where id = p_id
$$;

-- criar_pedido: igual ao da 41, mais a trava do celular e o número no endereço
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
  v_cel text;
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

-- Limpeza diária: celular de quem não pede há 12 meses (como o nome e o endereço) e códigos velhos
create or replace function public._limpar_celulares() returns json
language plpgsql security definer set search_path = public as $$
declare v_cel int; v_cod int;
begin
  delete from celulares_cliente c
   where c.verificado_em < now() - interval '12 months'
     and not exists (select 1 from pedidos p join tags t on t.id = p.tag_id
                      where t.user_id = c.user_id and p.criado_em > now() - interval '12 months');
  get diagnostics v_cel = row_count;
  delete from codigos_cliente where criado_em < now() - interval '1 day';
  get diagnostics v_cod = row_count;
  return json_build_object('celulares', v_cel, 'codigos', v_cod);
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('butigas-limpar-celulares', '30 6 * * *', 'select public._limpar_celulares()'); -- 3h30 em Brasília
  end if;
exception when others then
  raise notice 'agendamento da limpeza de celulares: %', sqlerrm;
end $$;

revoke execute on function public._limpar_celulares() from public, anon, authenticated;
revoke execute on function public._precisa_celular(uuid), public.meu_celular(), public.pedir_codigo_cliente(text),
  public.confirmar_codigo_cliente(text), public._sms_codigo_cliente(), public.codigo_cliente_para_sms(uuid),
  public.marcar_codigo_cliente_sms(uuid) from public, anon, authenticated;
grant execute on function public.meu_celular(), public.pedir_codigo_cliente(text), public.confirmar_codigo_cliente(text) to authenticated;
grant execute on function public.codigo_cliente_para_sms(uuid), public.marcar_codigo_cliente_sms(uuid) to service_role;


-- >>>>> 20261218004400_documentos_prazo.sql
-- =====================================================================
-- Butigás · 44 · Documentos: ANP só para quem vende gás, com 7 dias de prazo
-- CNPJ é sempre obrigatório. A autorização da ANP só é obrigatória para quem vende gás:
-- depósito só de água não precisa dela. Depois de ativado, o depósito tem 7 dias
-- (config prazo_documentos_dias) para preencher; nesse prazo recebe pedidos normalmente.
-- Vencido o prazo sem os documentos, para de ver pedidos até preencher. O dono é avisado
-- 2 dias antes e quando o prazo vence. Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.revendas add column if not exists documentos_ate timestamptz;
alter table public.revendas add column if not exists documentos_lembrete_em timestamptz;
alter table public.revendas add column if not exists documentos_vencido_em timestamptz;
insert into public.config (chave, valor, descricao) values
  ('prazo_documentos_dias', '7', 'Dias, depois da ativação, para o depósito informar CNPJ e autorização da ANP')
on conflict (chave) do nothing;

-- Vende só água (galão)? Sem tipos definidos conta como gás.
create or replace function public._so_agua_tipos(p_tipos text[]) returns boolean
language sql immutable as $$
  select coalesce(cardinality(p_tipos), 0) > 0 and p_tipos <@ array['AGUA20']::text[]
$$;

create or replace function public._documentos_completos(p_cnpj text, p_anp text, p_tipos text[]) returns boolean
language sql immutable as $$
  select p_cnpj is not null and (p_anp is not null or public._so_agua_tipos(p_tipos))
$$;

-- Recebe pedidos (atendendo) com os documentos completos ou dentro do prazo.
-- O prazo começa quando o depósito fica ativo (cadastro novo: no primeiro acesso com o código).
create or replace function public._atendendo_com_documentos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.cnpj := nullif(regexp_replace(coalesce(new.cnpj, ''), '[^0-9]', '', 'g'), '');
  new.registro_anp := nullif(trim(coalesce(new.registro_anp, '')), '');
  if new.documentos_ate is null and not coalesce(new.aguardando_validacao, false) then
    new.documentos_ate := now() + make_interval(days => cfg_num('prazo_documentos_dias', 7)::int);
  end if;
  new.atendendo := new.excluida_em is null
    and (public._documentos_completos(new.cnpj, new.registro_anp, new.tipos_botijao)
         or coalesce(new.documentos_ate > now(), false));
  return new;
end $$;
-- Depósitos que já existem ganham o prazo a partir de hoje
update public.revendas set atendendo = atendendo where true;

-- De hora em hora: vence o prazo de quem não preencheu e avisa o dono
create or replace function public._conferir_prazo_documentos() returns json
language plpgsql security definer set search_path = public as $$
declare x record; v_venc int := 0; v_lemb int := 0;
begin
  -- Avisa uma vez, mesmo que o depósito já tenha sido desligado por outra alteração
  for x in select id from revendas
            where ativa and excluida_em is null and documentos_vencido_em is null and documentos_ate <= now()
              and not public._documentos_completos(cnpj, registro_anp, tipos_botijao) loop
    update revendas set atendendo = atendendo, documentos_vencido_em = now() where id = x.id;  -- o gatilho desliga
    perform public._notificar_revenda(x.id, array['dono'], 'documentos', 'Seu depósito parou de receber pedidos',
      'O prazo para informar os documentos terminou. Informe o CNPJ e a autorização da ANP em Dados do depósito para voltar a receber pedidos na hora.',
      '/empresa/dados');
    v_venc := v_venc + 1;
  end loop;
  for x in select id, documentos_ate from revendas
            where atendendo and documentos_lembrete_em is null
              and documentos_ate between now() and now() + interval '2 days'
              and not public._documentos_completos(cnpj, registro_anp, tipos_botijao) loop
    update revendas set documentos_lembrete_em = now() where id = x.id;
    perform public._notificar_revenda(x.id, array['dono'], 'documentos', 'Faltam 2 dias: informe os documentos',
      'Informe o CNPJ e a autorização da ANP em Dados do depósito. Sem eles, o depósito para de receber pedidos em '
        || to_char(x.documentos_ate at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24"h"') || '.',
      '/empresa/dados');
    v_lemb := v_lemb + 1;
  end loop;
  return json_build_object('vencidos', v_venc, 'lembretes', v_lemb);
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('butigas-prazo-documentos', '7 * * * *', 'select public._conferir_prazo_documentos()');
  end if;
exception when others then
  raise notice 'agendamento do prazo de documentos: %', sqlerrm;
end $$;

-- O dono informa os documentos: ANP obrigatória só para quem vende gás
create or replace function public.definir_documentos_revenda(p_cnpj text, p_registro_anp text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_cnpj text := regexp_replace(coalesce(p_cnpj, ''), '[^0-9]', '', 'g');
        v_anp text := trim(coalesce(p_registro_anp, '')); v_tipos text[];
begin
  m := public._exigir_membro(array['dono']);
  if not public._cnpj_valido(v_cnpj) then raise exception 'cnpj_invalido'; end if;
  if exists (select 1 from revendas where cnpj = v_cnpj and id <> m.revenda_id) then raise exception 'cnpj_ja_cadastrado'; end if;
  select tipos_botijao into v_tipos from revendas where id = m.revenda_id;
  if v_anp = '' and public._so_agua_tipos(v_tipos) then
    v_anp := null;  -- só água: a autorização da ANP não é exigida
  -- Registro/autorização da ANP: de 4 a 30 caracteres, com pelo menos 4 números
  elsif length(v_anp) not between 4 and 30 or length(regexp_replace(v_anp, '[^0-9]', '', 'g')) < 4 then
    raise exception 'anp_invalido';
  end if;
  update revendas set cnpj = v_cnpj, registro_anp = v_anp where id = m.revenda_id;
  return json_build_object('ok', true);
end $$;

create or replace function public.pedidos_disponiveis()
returns table (pedido_id uuid, bairro text, municipio text, distancia_km numeric, quantidade int,
               criado_em timestamptz, ofertas_ate timestamptz, segundos_restantes int, total_ofertas int,
               minha_oferta_valor numeric, minha_oferta_tempo int, minha_oferta_status text,
               pode_ofertar boolean, motivo text, itens jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  m revenda_membros;
  r revendas;
  v_pend int;
  v_max_pend int := cfg_num('max_pendentes_revenda', 5)::int;
  v_max_of int := cfg_num('max_ofertas_pedido', 3)::int;
begin
  m := public._exigir_membro();
  select * into r from revendas where id = m.revenda_id;
  v_pend := public._pendentes_revenda(r.id);

  return query
  select p.id, t.bairro, t.municipio, round(d.km::numeric, 1), p.quantidade,
         p.criado_em, p.ofertas_ate,
         greatest(0, extract(epoch from (p.ofertas_ate - now())))::int,
         oc.n, mo.valor, mo.tempo_estimado_min, mo.status,
         mt.motivo is null, mt.motivo, p.itens
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select public.distancia_km(r.lat, r.lng, t.lat, t.lng) as km) d
    cross join lateral (select count(*)::int as n from ofertas o
                         where o.pedido_id = p.id and o.status <> 'expirada') oc
    left join ofertas mo on mo.pedido_id = p.id and mo.revenda_id = r.id
    cross join lateral (select case
        when r.bloqueada_financeiro then 'bloqueada_financeiro'
        when m.papel = 'entregador' then 'papel'
        when mo.id is null and not r.atendendo and not public._documentos_completos(r.cnpj, r.registro_anp, r.tipos_botijao) then 'documentos'
        when mo.id is null and not (r.atendendo and public._no_horario(r.horarios)) then 'fechada'
        when mo.id is not null then 'ja_ofertou'
        when p.ofertas_ate <= now() then 'janela_encerrada'
        when v_pend >= v_max_pend then 'limite_pendentes'
        when oc.n >= v_max_of then 'ofertas_esgotadas'
        else null end as motivo) mt
   where p.status = 'aguardando_ofertas'
     and d.km <= least(r.raio_km, p.raio_km)
     and (public._vende_tudo(r.tipos_botijao, p.itens) or mo.id is not null)
     and (p.ofertas_ate > now() or (mo.id is not null and mo.status = 'pendente'))
   order by p.criado_em;
end $$;

create or replace function public.enviar_oferta(p_pedido_id uuid, p_valor numeric, p_tempo_min int)
returns json language plpgsql security definer set search_path = public as $$
declare
  m revenda_membros;
  r revendas;
  p pedidos;
  t tags;
  v_n int;
  v_id uuid;
  v_min numeric;
begin
  m := public._exigir_membro(array['dono','atendente']);
  if p_valor is null or p_valor <= 0 or p_valor > 20000 then raise exception 'valor_invalido'; end if;
  if p_tempo_min is null or p_tempo_min not between 5 and 240 then raise exception 'tempo_invalido'; end if;

  select * into r from revendas where id = m.revenda_id for update;
  if not r.ativa then raise exception 'sem_acesso_empresa'; end if;
  if r.bloqueada_financeiro then raise exception 'bloqueada_financeiro'; end if;
  if not r.atendendo and not public._documentos_completos(r.cnpj, r.registro_anp, r.tipos_botijao) then raise exception 'documentos_pendentes'; end if;
  if not (r.atendendo and public._no_horario(r.horarios)) then raise exception 'revenda_fechada'; end if;
  if public._pendentes_revenda(r.id) >= cfg_num('max_pendentes_revenda', 5) then
    raise exception 'limite_pendentes';
  end if;

  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  if p.status <> 'aguardando_ofertas' then raise exception 'pedido_indisponivel'; end if;
  if now() >= p.ofertas_ate then raise exception 'janela_encerrada'; end if;

  if not public._vende_tudo(r.tipos_botijao, p.itens) then raise exception 'tipo_nao_vendido'; end if;
  -- O atendente pode baixar o valor só até o mínimo que o dono configurou
  if m.papel = 'atendente' then
    v_min := public._minimo_oferta(r.precos, p.itens, p.quantidade);
    if v_min is not null and round(p_valor, 2) < v_min then raise exception 'abaixo_do_minimo'; end if;
  end if;
  select * into t from tags where id = p.tag_id;
  if public.distancia_km(r.lat, r.lng, t.lat, t.lng) > least(r.raio_km, p.raio_km) then raise exception 'fora_do_raio'; end if;

  if exists (select 1 from ofertas where pedido_id = p.id and revenda_id = r.id) then
    raise exception 'ja_ofertou';
  end if;
  select count(*) into v_n from ofertas where pedido_id = p.id and status <> 'expirada';
  if v_n >= cfg_num('max_ofertas_pedido', 3) then raise exception 'ofertas_esgotadas'; end if;

  insert into ofertas (pedido_id, revenda_id, membro_id, valor, tempo_estimado_min)
  values (p.id, r.id, m.id, round(p_valor, 2), p_tempo_min)
  returning id into v_id;

  return json_build_object('ok', true, 'oferta_id', v_id);
end $$;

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
                                 'tipos_botijao', r.tipos_botijao, 'precos', r.precos,
                                 'cnpj', r.cnpj, 'registro_anp', r.registro_anp,
                                 'documentos_ok', public._documentos_completos(r.cnpj, r.registro_anp, r.tipos_botijao),
                                 'anp_obrigatorio', not public._so_agua_tipos(r.tipos_botijao),
                                 'documentos_ate', r.documentos_ate,
                                 'atendendo', r.atendendo, 'horarios', r.horarios,
                                 'no_horario', public._no_horario(r.horarios),
                                 'aberta_agora', (r.atendendo and public._no_horario(r.horarios))),
    'pendentes', public._pendentes_revenda(r.id),
    'max_pendentes', cfg_num('max_pendentes_revenda', 5));
end $$;

revoke execute on function public._conferir_prazo_documentos(), public._atendendo_com_documentos(),
  public._so_agua_tipos(text[]), public._documentos_completos(text, text, text[]) from public, anon, authenticated;


-- >>>>> 20261218004500_admin_codigo_sms.sql
-- =====================================================================
-- Butigás · 45 · Acesso do admin com código por SMS (segunda etapa)
-- Depois do e-mail e da senha, o admin recebe um código de 6 números por SMS no celular
-- cadastrado em admins.telefone. Só com o código confirmado a sessão vale como admin:
-- is_admin() confere no banco, então quem tiver só a senha não vê nem faz nada de admin.
-- Cada sessão (cada aparelho em que entrou) confirma uma vez e vale por 30 dias.
-- Admin sem telefone cadastrado continua entrando só com a senha.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
alter table public.admins add column if not exists telefone text;
do $$
begin
  alter table public.admins add constraint admins_telefone_check check (telefone ~ '^55[0-9]{10,11}$');
exception when duplicate_object then null;
end $$;

-- Sessões confirmadas com o código (session_id vem do token de acesso)
create table if not exists public.admin_sessoes (
  session_id    uuid primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  verificado_em timestamptz not null default now()
);
create table if not exists public.codigos_admin (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  session_id  uuid not null,
  codigo      text not null check (codigo ~ '^[0-9]{6}$'),
  tentativas  int not null default 0,
  criado_em   timestamptz not null default now(),
  enviado_em  timestamptz
);
create index if not exists codigos_admin_user_idx on public.codigos_admin (user_id, criado_em desc);
alter table public.admin_sessoes enable row level security;
alter table public.codigos_admin enable row level security;
revoke all on public.admin_sessoes, public.codigos_admin from anon, authenticated;

-- Sessão atual (do token); nula fora de uma chamada com login
create or replace function public._sessao_atual() returns uuid
language sql stable as $$
  select case when x ~ '^[0-9a-f-]{36}$' then x::uuid end
    from (select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'session_id' as x) s
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from admins a
     where a.user_id = auth.uid()
       and (a.telefone is null
            or exists (select 1 from admin_sessoes s
                        where s.session_id = public._sessao_atual() and s.user_id = a.user_id
                          and s.verificado_em > now() - interval '30 days')))
$$;

-- Situação do login: é admin? falta o código? (para a tela de entrada)
create or replace function public.admin_status()
returns json language plpgsql stable security definer set search_path = public as $$
declare a admins;
begin
  select * into a from admins where user_id = auth.uid();
  if a.user_id is null then return json_build_object('admin', false); end if;
  return json_build_object('admin', true, 'precisa_codigo', not public.is_admin(),
                           'final', right(a.telefone, 4));
end $$;

create or replace function public.admin_pedir_codigo()
returns json language plpgsql security definer set search_path = public as $$
declare a admins; v_sess uuid := public._sessao_atual(); v_ult timestamptz;
begin
  select * into a from admins where user_id = auth.uid();
  if a.user_id is null then raise exception 'sem_permissao'; end if;
  if a.telefone is null or public.is_admin() then return json_build_object('ok', true, 'dispensado', true); end if;
  if v_sess is null then raise exception 'nao_autenticado'; end if;

  delete from codigos_admin where criado_em < now() - interval '1 day';
  delete from admin_sessoes where verificado_em < now() - interval '30 days';
  select max(criado_em) into v_ult from codigos_admin where user_id = a.user_id;
  if v_ult > now() - interval '30 seconds' then raise exception 'aguarde_reenviar'; end if;
  if (select count(*) from codigos_admin where user_id = a.user_id and criado_em > now() - interval '1 hour') >= 5 then
    raise exception 'muitos_codigos';
  end if;
  insert into codigos_admin (user_id, session_id, codigo)
  values (a.user_id, v_sess, lpad((floor(random() * 1000000))::int::text, 6, '0'));  -- o gatilho manda o SMS
  return json_build_object('ok', true, 'final', right(a.telefone, 4));
end $$;

create or replace function public.admin_confirmar_codigo(p_codigo text)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_sess uuid := public._sessao_atual(); c codigos_admin;
begin
  if not exists (select 1 from admins where user_id = v_uid) then raise exception 'sem_permissao'; end if;
  if v_sess is null then raise exception 'nao_autenticado'; end if;
  select * into c from codigos_admin where user_id = v_uid and session_id = v_sess
   order by criado_em desc limit 1 for update;
  if c.id is null or c.criado_em < now() - interval '10 minutes' then raise exception 'codigo_expirado'; end if;
  if c.tentativas >= 5 then raise exception 'codigo_travado'; end if;
  if c.codigo <> regexp_replace(coalesce(p_codigo, ''), '\D', '', 'g') then
    -- Responde sem erro: um erro desfaria a contagem de tentativas
    update codigos_admin set tentativas = tentativas + 1 where id = c.id;
    return json_build_object('ok', false, 'erro', case when c.tentativas + 1 >= 5 then 'codigo_travado' else 'codigo_invalido' end);
  end if;
  insert into admin_sessoes (session_id, user_id) values (v_sess, v_uid)
  on conflict (session_id) do update set verificado_em = now(), user_id = excluded.user_id;
  delete from codigos_admin where user_id = v_uid;
  -- Todo acesso novo ao painel avisa os admins (se não foi você, troque a senha)
  perform public._notificar_admins('acesso', 'Novo acesso ao painel admin',
    'Alguém entrou no painel admin com e-mail, senha e o código do SMS. Se não foi você, troque a senha agora.', '/admin');
  return json_build_object('ok', true);
end $$;

-- SMS: o banco chama a função enviar-sms só com o id; ela busca telefone e código aqui
create or replace function public._sms_codigo_admin() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    return null;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'butigas_push_url'),
                    max(decrypted_secret) filter (where name = 'butigas_push_segredo')
               from vault.decrypted_secrets where name in ('butigas_push_url', 'butigas_push_segredo')$q$
    into v_url, v_seg;
  if v_url is null or v_seg is null then return null; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 8000)'
    using replace(v_url, '/enviar-push', '/enviar-sms'),
          jsonb_build_object('codigo_admin_id', new.id),
          jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
  return null;
exception when others then
  raise warning 'sms do admin falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists sms_codigo_admin on public.codigos_admin;
create trigger sms_codigo_admin after insert on public.codigos_admin
  for each row execute function public._sms_codigo_admin();

create or replace function public.codigo_admin_para_sms(p_id uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('telefone', a.telefone, 'codigo', c.codigo)
    from codigos_admin c join admins a on a.user_id = c.user_id
   where c.id = p_id and c.enviado_em is null and c.criado_em > now() - interval '10 minutes' and a.telefone is not null
$$;

create or replace function public.marcar_codigo_admin_sms(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update codigos_admin set enviado_em = now() where id = p_id
$$;

revoke execute on function public._sessao_atual(), public.admin_status(), public.admin_pedir_codigo(),
  public.admin_confirmar_codigo(text), public._sms_codigo_admin(), public.codigo_admin_para_sms(uuid),
  public.marcar_codigo_admin_sms(uuid) from public, anon, authenticated;
grant execute on function public.admin_status(), public.admin_pedir_codigo(), public.admin_confirmar_codigo(text) to authenticated;
grant execute on function public.codigo_admin_para_sms(uuid), public.marcar_codigo_admin_sms(uuid) to service_role;


-- >>>>> 20261218004600_admin_revendas_documentos.sql
-- =====================================================================
-- Butigás · 46 · Lista de depósitos do admin com a situação dos documentos
-- Traz se os documentos estão completos (só água não precisa da ANP) e até quando vai
-- o prazo de 7 dias, para o selo da lista mostrar a situação certa.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
drop function if exists public.admin_revendas();
create or replace function public.admin_revendas()
returns table (id uuid, nome text, cnpj text, registro_anp text, telefone_principal text, endereco text,
               municipio text, regiao text, lat double precision, lng double precision, raio_km numeric,
               ativa boolean, bloqueada_financeiro boolean, limite_credito numeric, criado_em timestamptz,
               pendentes int, total_entregas int, mediana_min numeric, pontualidade_pct numeric,
               nao_faturado numeric, em_aberto numeric, membros json, teste boolean,
               aguardando_validacao boolean, dono_nunca_entrou boolean, origem text,
               visitado_em timestamptz, documentos_ok boolean, anp_obrigatorio boolean, documentos_ate timestamptz)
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
           r.teste, r.aguardando_validacao,
           -- O dono nunca abriu o painel: nenhum acesso registrado de um dono deste depósito
           not exists (select 1 from acessos a join revenda_membros d on d.user_id = a.user_id
                        where d.revenda_id = r.id and d.papel = 'dono'),
           r.origem, r.visitado_em,
           public._documentos_completos(r.cnpj, r.registro_anp, r.tipos_botijao), not public._so_agua_tipos(r.tipos_botijao), r.documentos_ate
      from revendas r
      left join estatisticas_revenda e on e.revenda_id = r.id
     order by r.regiao, r.nome;
end $$;
revoke execute on function public.admin_revendas() from public, anon, authenticated;
grant execute on function public.admin_revendas() to authenticated;


-- >>>>> 20261218004700_escritorio_agentes.sql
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


-- >>>>> 20261218004800_gestao_a_vista.sql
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


-- >>>>> 20261221004900_ofertas_automaticas.sql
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


-- >>>>> 20261221005000_nome_entregador_excluir_membro.sql
-- Nome do entregador guardado em cada entrega e exclusão de membros pelo dono
-- O nome fica na entrega como estava quando ela foi feita: renomear ou excluir o link não muda o histórico.

alter table public.pedidos add column if not exists entregador_nome text;
alter table public.revenda_membros add column if not exists excluido_em timestamptz;

-- Guarda o nome ao passar a entrega para alguém e de novo na conclusão (vale o nome da hora da entrega)
create or replace function public._guardar_nome_entregador() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.entregador_membro_id is not null then
    if tg_op = 'INSERT' or new.entregador_membro_id is distinct from old.entregador_membro_id
       or (new.status = 'entregue' and old.status is distinct from 'entregue') then
      select coalesce(nullif(trim(nome), ''), telefone) into new.entregador_nome
        from revenda_membros where id = new.entregador_membro_id;
    end if;
  elsif tg_op = 'UPDATE' and old.entregador_membro_id is not null and new.status in ('oferta_escolhida','em_rota') then
    -- Entrega em andamento ficou sem entregador: o nome sai junto
    new.entregador_nome := null;
  end if;
  return new;
end $$;
revoke execute on function public._guardar_nome_entregador() from public, anon, authenticated;

drop trigger if exists pedidos_nome_entregador on public.pedidos;
create trigger pedidos_nome_entregador
  before insert or update of entregador_membro_id, status on public.pedidos
  for each row execute function public._guardar_nome_entregador();

-- Entregas antigas recebem o nome atual do entregador
update public.pedidos p set entregador_nome = coalesce(nullif(trim(m.nome), ''), m.telefone)
  from public.revenda_membros m
 where m.id = p.entregador_membro_id and p.entregador_nome is null;

-- O dono exclui um membro já desativado. Sem histórico, sai de vez; com entregas feitas, some da lista
-- e não volta mais (o registro fica só para o histórico).
create or replace function public.excluir_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  select * into alvo from revenda_membros
   where id = p_membro_id and revenda_id = m.revenda_id and excluido_em is null for update;
  if not found then raise exception 'membro_inexistente'; end if;
  if alvo.id = m.id then raise exception 'nao_pode_desativar_a_si'; end if;
  if alvo.ativo then raise exception 'membro_ativo'; end if;
  if exists (select 1 from pedidos where entregador_membro_id = alvo.id and status in ('oferta_escolhida','em_rota')) then
    raise exception 'membro_com_entrega';
  end if;
  delete from push_subscriptions where user_id = alvo.user_id;
  if exists (select 1 from pedidos where entregador_membro_id = alvo.id)
     or exists (select 1 from ofertas where membro_id = alvo.id) then
    update revenda_membros set excluido_em = now() where id = alvo.id;
    return json_build_object('ok', true, 'historico', true);
  end if;
  delete from revenda_membros where id = alvo.id;
  return json_build_object('ok', true, 'historico', false);
end $$;
revoke execute on function public.excluir_membro(uuid) from public, anon;
grant execute on function public.excluir_membro(uuid) to authenticated;

drop function if exists public.minhas_entregas(); -- a versão mais nova devolve mais colunas
create or replace function public.minhas_entregas()
returns table (pedido_id uuid, status text, quantidade int, valor numeric, tempo_prometido_min int,
               aceito_em timestamptz, saiu_em timestamptz, prazo_em timestamptz, entregue_em timestamptz,
               endereco text, bairro text, municipio text, lat double precision, lng double precision,
               nome_cliente text, telefone_cliente text, entregador_membro_id uuid, entregador_telefone text,
               entregador_nome text, tentativas_codigo int, travado boolean, cancelado_por text,
               servidor_agora timestamptz, chegou_em timestamptz, token_entregador text, itens jsonb,
               entregador_aceitou_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro();
  -- Terminado o pedido, os dados do cliente saem daqui: ele pode já ter outro endereço
  return query
  select p.id, p.status, p.quantidade, p.valor, p.tempo_prometido_min,
         p.aceito_em, p.saiu_em, p.aceito_em + make_interval(mins => p.tempo_prometido_min), p.entregue_em,
         case when a.aberto then t.endereco_completo end, coalesce(p.bairro, t.bairro), coalesce(p.municipio, t.municipio),
         case when a.aberto then t.lat end, case when a.aberto then t.lng end,
         case when a.aberto then t.nome_cliente end, case when a.aberto then t.telefone_cliente end, p.entregador_membro_id, e.telefone, coalesce(p.entregador_nome, e.nome),
         p.tentativas_codigo, p.travado_em is not null, p.cancelado_por, now(), p.chegou_em,
         case when p.status in ('oferta_escolhida','em_rota') and m.papel <> 'entregador' then p.token_entregador end,
         p.itens, p.entregador_aceitou_em
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select p.status in ('oferta_escolhida','em_rota') as aberto) a
    left join revenda_membros e on e.id = p.entregador_membro_id
   where p.revenda_id = m.revenda_id
     and (p.status in ('oferta_escolhida','em_rota')
          or (p.status in ('entregue','cancelado')
              and coalesce(p.entregue_em, p.cancelado_em) > now() - interval '24 hours'))
     -- Entregador: as dele e as ainda sem entregador (pode pegar)
     and (m.papel <> 'entregador' or p.entregador_membro_id = m.id
          or (p.entregador_membro_id is null and p.status in ('oferta_escolhida','em_rota')))
   order by case when p.status in ('oferta_escolhida','em_rota') then 0 else 1 end, p.aceito_em;
end $$;

create or replace function public.desempenho_revenda()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; v json;
begin
  m := public._exigir_membro(array['dono']);

  with e as (
    select p.entregue_por, p.entregador_membro_id, p.entregador_nome, p.tempo_prometido_min,
           extract(epoch from (p.entregue_em - p.aceito_em)) / 60.0 as real_min,
           row_number() over (order by p.entregue_em desc) as rn
      from pedidos p
     where p.revenda_id = m.revenda_id and p.status = 'entregue'
       and p.aceito_em is not null and p.entregue_em is not null
  ),
  blocos as (
    select case when rn <= 50 then 'atual' else 'anterior' end as bloco, *
      from e where rn <= 100
  ),
  resumo as (
    select bloco,
           count(*)::int as entregas,
           round((percentile_cont(0.5) within group (order by real_min))::numeric, 0) as mediana_min,
           round(100.0 * avg(case when real_min <= tempo_prometido_min then 1 else 0 end), 0) as pontualidade_pct,
           round((avg(real_min - tempo_prometido_min) filter (where real_min > tempo_prometido_min))::numeric, 0) as atraso_medio_min,
           round(avg(tempo_prometido_min)::numeric, 0) as prometido_medio_min
      from blocos group by bloco
  ),
  por_entregador as (
    select coalesce(b.entregador_nome, mb.nome, mb.telefone, 'Sem registro') as entregador, mb.telefone,
           count(*)::int as entregas,
           round((percentile_cont(0.5) within group (order by b.real_min))::numeric, 0) as mediana_min,
           round(100.0 * avg(case when b.real_min <= b.tempo_prometido_min then 1 else 0 end), 0) as pontualidade_pct
      from blocos b
      left join revenda_membros mb on mb.id = b.entregador_membro_id
     where b.bloco = 'atual'
     group by coalesce(b.entregador_nome, mb.nome, mb.telefone, 'Sem registro'), mb.telefone
  )
  select json_build_object(
    'total_entregas', (select count(*) from e),
    'atual',    (select row_to_json(x) from resumo x where bloco = 'atual'),
    'anterior', (select row_to_json(x) from resumo x where bloco = 'anterior'),
    'por_entregador', coalesce((select json_agg(x order by x.entregas desc) from por_entregador x), '[]'::json),
    'cancelados_cliente_30d', (select count(*) from pedidos
                                where revenda_id = m.revenda_id and cancelado_por = 'cliente'
                                  and cancelado_em > now() - interval '30 days'),
    'trotes_30d', (select count(*) from pedidos
                    where revenda_id = m.revenda_id and cancelado_por = 'revenda_trote'
                      and cancelado_em > now() - interval '30 days'),
    'pendentes', public._pendentes_revenda(m.revenda_id)
  ) into v;
  return v;
end $$;

create or replace function public.membros_da_revenda()
returns table (id uuid, telefone text, nome text, papel text, ativo boolean, criado_em timestamptz,
               ultimo_acesso timestamptz, sou_eu boolean, por_link boolean, link_token text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono','atendente']);
  return query
    select mb.id, mb.telefone, mb.nome, mb.papel, mb.ativo, mb.criado_em,
           (select max(a.ultimo_acesso_em) from acessos a where a.user_id = mb.user_id),
           mb.id = m.id, mb.link_token is not null,
           case when m.papel = 'dono' then mb.link_token end
      from revenda_membros mb
     where mb.revenda_id = m.revenda_id and mb.excluido_em is null
       and (m.papel = 'dono' or mb.ativo)
     order by mb.ativo desc, mb.papel, mb.criado_em;
end $$;

create or replace function public.reativar_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  if public.is_admin() then
    update revenda_membros set ativo = true where id = p_membro_id and excluido_em is null;
  else
    m := public._exigir_membro(array['dono']);
    update revenda_membros set ativo = true where id = p_membro_id and revenda_id = m.revenda_id and excluido_em is null;
  end if;
  if not found then raise exception 'membro_inexistente'; end if;
  return json_build_object('ok', true);
end $$;

create or replace function public._adicionar_membro(p_revenda_id uuid, p_telefone text, p_papel text, p_nome text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_tel text := public._normalizar_telefone(p_telefone);
  v_uid uuid;
  v_exist revenda_membros;
  v_id uuid;
begin
  if p_papel not in ('dono','atendente','entregador') then raise exception 'papel_invalido'; end if;

  select * into v_exist from revenda_membros where telefone = v_tel;
  if v_exist.id is not null then
    if v_exist.revenda_id <> p_revenda_id then raise exception 'telefone_em_outra_revenda'; end if;
    update revenda_membros set ativo = true, excluido_em = null, papel = p_papel, nome = coalesce(nullif(trim(p_nome), ''), nome)
     where id = v_exist.id;
    return v_exist.id;
  end if;

  v_uid := public._garantir_usuario_telefone(v_tel);
  if exists (select 1 from revenda_membros where user_id = v_uid) then
    raise exception 'telefone_em_outra_revenda';
  end if;

  insert into revenda_membros (revenda_id, user_id, telefone, papel, nome)
  values (p_revenda_id, v_uid, v_tel, p_papel, nullif(trim(p_nome), ''))
  returning id into v_id;
  return v_id;
end $$;

-- O perfil de quem entra por link é escolhido na criação e não muda depois
create or replace function public.alterar_papel_membro(p_membro_id uuid, p_papel text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if p_papel not in ('dono','atendente','entregador') then raise exception 'papel_invalido'; end if;
  select * into alvo from revenda_membros where id = p_membro_id and revenda_id = m.revenda_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;
  if alvo.link_token is not null and p_papel <> alvo.papel then raise exception 'papel_link_fixo'; end if;
  if p_papel = 'dono' and alvo.telefone is null then raise exception 'papel_invalido'; end if;
  if alvo.papel = 'dono' and p_papel <> 'dono'
     and (select count(*) from revenda_membros where revenda_id = m.revenda_id and papel = 'dono' and ativo) <= 1 then
    raise exception 'ultimo_dono';
  end if;
  update revenda_membros set papel = p_papel where id = alvo.id;
  return json_build_object('ok', true);
end $$;

-- Desativar direto pelo banco: desativa e encerra as sessões de todos os aparelhos na mesma chamada
-- (não depende da função encerrar-sessoes-membro estar publicada)
create or replace function public.desativar_membro_e_sair(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare v_user uuid; v_n int;
begin
  v_user := public.desativar_membro(p_membro_id);   -- confere dono/admin, último dono e a si mesmo
  v_n := public._encerrar_sessoes(v_user);
  return json_build_object('ok', true, 'sessoes_encerradas', v_n);
end $$;
revoke execute on function public.desativar_membro_e_sair(uuid) from public, anon;
grant execute on function public.desativar_membro_e_sair(uuid) to authenticated;

-- Excluir: se ainda estiver ativo, desativa e desconecta antes
create or replace function public.excluir_membro(p_membro_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  select * into alvo from revenda_membros
   where id = p_membro_id and revenda_id = m.revenda_id and excluido_em is null for update;
  if not found then raise exception 'membro_inexistente'; end if;
  if alvo.id = m.id then raise exception 'nao_pode_desativar_a_si'; end if;
  if alvo.ativo then
    perform public.desativar_membro(alvo.id);   -- tira também das entregas em andamento
  end if;
  perform public._encerrar_sessoes(alvo.user_id);
  delete from push_subscriptions where user_id = alvo.user_id;
  if exists (select 1 from pedidos where entregador_membro_id = alvo.id)
     or exists (select 1 from ofertas where membro_id = alvo.id) then
    update revenda_membros set ativo = false, excluido_em = now() where id = alvo.id;
    return json_build_object('ok', true, 'historico', true);
  end if;
  delete from revenda_membros where id = alvo.id;
  return json_build_object('ok', true, 'historico', false);
end $$;


-- >>>>> 20261221005100_tres_entregas_por_entregador.sql
-- Cada entregador leva até 3 entregas ao mesmo tempo (decisão de 2026-12-21: o entregador escolhe o veículo).
-- "Ocupado" passa a ser "no limite": com menos de 3 entregas em andamento ele ainda recebe aviso e aceita.

insert into public.config (chave, valor, descricao) values
  ('entregas_por_entregador', '3', 'Quantas entregas em andamento cada entregador pode ter ao mesmo tempo')
on conflict (chave) do nothing;

create or replace function public._entregador_ocupado(p_membro_id uuid, p_exceto uuid default null)
returns boolean language sql stable security definer set search_path = public as $$
  select count(*) >= greatest(cfg_num('entregas_por_entregador', 3)::int, 1)
    from pedidos
   where entregador_membro_id = p_membro_id and status in ('oferta_escolhida','em_rota')
     and id is distinct from p_exceto
$$;
revoke execute on function public._entregador_ocupado(uuid, uuid) from public, anon, authenticated;


-- >>>>> 20261221005200_pesquisa_parceria.sql
-- Pesquisa de parceria enviada junto com o convite aos depósitos.
-- Cada depósito tem um link próprio (token) que aceita uma resposta só: assim sabemos quem respondeu.

create table if not exists public.pesquisas_parceria (
  revenda_id      uuid primary key references public.revendas(id) on delete cascade,
  token           text not null unique default public._token_hex(),
  criado_em       timestamptz not null default now(),
  respondida_em   timestamptz,
  quer_parceria   boolean,
  comissao_pct    numeric(4,1) check (comissao_pct is null or comissao_pct between 0 and 30),
  fatura_periodo  text check (fatura_periodo is null or fatura_periodo in ('semanal','mensal'))
);
-- 2ª pergunta: concorda com comissão de venda entre 2% e 3% do pedido? (sim ou não; comissao_pct ficou sem uso)
alter table public.pesquisas_parceria add column if not exists aceita_comissao boolean;
alter table public.pesquisas_parceria enable row level security;
-- Sem políticas: leitura e escrita só pelas funções abaixo

-- Admin: link da pesquisa do depósito (cria na primeira vez; depois devolve o mesmo)
create or replace function public.admin_link_pesquisa(p_revenda_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v text;
begin
  perform public._exigir_admin();
  if not exists (select 1 from revendas where id = p_revenda_id) then raise exception 'revenda_inexistente'; end if;
  insert into pesquisas_parceria (revenda_id) values (p_revenda_id) on conflict (revenda_id) do nothing;
  select token into v from pesquisas_parceria where revenda_id = p_revenda_id;
  return v;
end $$;

-- Página pública da pesquisa: nome do depósito e se já respondeu
create or replace function public.pesquisa_parceria(p_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare x record;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then return null; end if;
  select r.nome, q.respondida_em into x
    from pesquisas_parceria q join revendas r on r.id = q.revenda_id where q.token = p_token;
  if not found then return null; end if;
  return json_build_object('deposito', x.nome, 'respondida', x.respondida_em is not null);
end $$;

-- Resposta única: depois de respondida, não muda mais
drop function if exists public.responder_pesquisa(text, boolean, numeric, text);
create or replace function public.responder_pesquisa(p_token text, p_quer_parceria boolean, p_aceita_comissao boolean, p_fatura text)
returns json language plpgsql security definer set search_path = public as $$
declare v_rev uuid; v_nome text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then raise exception 'pesquisa_inexistente'; end if;
  if p_quer_parceria is null then raise exception 'dados_invalidos'; end if;
  if p_fatura is not null and p_fatura not in ('semanal','mensal') then raise exception 'dados_invalidos'; end if;
  if p_quer_parceria and (p_aceita_comissao is null or p_fatura is null) then raise exception 'dados_invalidos'; end if;

  update pesquisas_parceria
     set respondida_em = now(), quer_parceria = p_quer_parceria,
         aceita_comissao = p_aceita_comissao, fatura_periodo = p_fatura
   where token = p_token and respondida_em is null
  returning revenda_id into v_rev;
  if v_rev is null then
    if exists (select 1 from pesquisas_parceria where token = p_token) then raise exception 'pesquisa_respondida'; end if;
    raise exception 'pesquisa_inexistente';
  end if;

  select nome into v_nome from revendas where id = v_rev;
  perform public._notificar_admins('pesquisa', 'Pesquisa respondida',
    coalesce(v_nome, 'Um depósito') || ': ' || case when p_quer_parceria then 'quer ser parceiro' else 'não quer ser parceiro agora' end
      || case when p_aceita_comissao then ' · concorda com 2% a 3%' when p_aceita_comissao = false then ' · não concorda com 2% a 3%' else '' end
      || coalesce(' · fatura ' || p_fatura, '') || '.',
    '/admin/pesquisa');
  return json_build_object('ok', true);
end $$;

-- Admin: respostas e resumo
create or replace function public.admin_pesquisas()
returns json language plpgsql stable security definer set search_path = public as $$
declare v json;
begin
  perform public._exigir_admin();
  select json_build_object(
    'enviadas', count(*),
    'respondidas', count(*) filter (where q.respondida_em is not null),
    'sim', count(*) filter (where q.quer_parceria),
    'nao', count(*) filter (where q.quer_parceria = false),
    'comissao_sim', count(*) filter (where q.aceita_comissao),
    'comissao_nao', count(*) filter (where q.aceita_comissao = false),
    'semanal', count(*) filter (where q.fatura_periodo = 'semanal'),
    'mensal', count(*) filter (where q.fatura_periodo = 'mensal'),
    'itens', coalesce(json_agg(json_build_object(
        'revenda_id', r.id, 'deposito', r.nome, 'municipio', r.municipio, 'enviada_em', q.criado_em,
        'respondida_em', q.respondida_em, 'quer_parceria', q.quer_parceria,
        'aceita_comissao', q.aceita_comissao, 'fatura_periodo', q.fatura_periodo)
      order by q.respondida_em desc nulls last, q.criado_em desc), '[]'::json))
    into v
    from pesquisas_parceria q join revendas r on r.id = q.revenda_id;
  return v;
end $$;

revoke execute on function public.admin_link_pesquisa(uuid), public.admin_pesquisas() from public, anon;
grant execute on function public.admin_link_pesquisa(uuid), public.admin_pesquisas() to authenticated;
revoke execute on function public.pesquisa_parceria(text), public.responder_pesquisa(text, boolean, boolean, text) from public;
grant execute on function public.pesquisa_parceria(text), public.responder_pesquisa(text, boolean, boolean, text) to anon, authenticated;


-- >>>>> 20261221005300_avisos_sms_depositos.sql
-- =====================================================================
-- Butigás · Aviso por SMS a depósitos com cadastro ainda não ativado
-- A cada pedido de cliente, os 3 depósitos mais perto que ainda não ativaram o cadastro
-- (cadastro aguardando validação ou dono que nunca entrou no app) recebem um SMS dizendo
-- que há pedidos na região. Limites para controlar o custo:
--   · até 3 por pedido, até 30 por dia, 1 por depósito a cada 7 dias;
--   · só das 8h às 20h (horário de Brasília); fora disso fica na fila para as 8h;
--   · atingido o limite do dia, os pedidos seguintes do dia não disparam nada.
-- O depósito que pedir para parar (SAIR) é marcado pelo admin e não recebe mais.
-- Os valores ficam na tabela config e podem ser ajustados. Pode ser rodada mais de uma vez.
-- =====================================================================

insert into public.config (chave, valor, descricao) values
  ('aviso_sms_por_pedido',      '3',  'Aviso por SMS: depósitos não ativados avisados a cada pedido'),
  ('aviso_sms_max_dia',         '30', 'Aviso por SMS: máximo de SMS por dia'),
  ('aviso_sms_intervalo_dias',  '7',  'Aviso por SMS: dias até o mesmo depósito poder receber outro'),
  ('aviso_sms_hora_inicio',     '8',  'Aviso por SMS: hora em que começa o envio (Brasília)'),
  ('aviso_sms_hora_fim',        '20', 'Aviso por SMS: hora em que para o envio (Brasília)')
on conflict (chave) do nothing;

-- Depósito que pediu para não receber mais
alter table public.revendas add column if not exists aviso_sms_parado_em timestamptz;

create table if not exists public.avisos_sms (
  id            uuid primary key default gen_random_uuid(),
  revenda_id    uuid not null references public.revendas(id) on delete cascade,
  pedido_id     uuid references public.pedidos(id) on delete set null,
  telefone      text not null,
  mensagem      text not null,
  distancia_km  numeric(6,1),
  status        text not null default 'fila' check (status in ('fila','enviando','enviado','erro','cancelado')),
  agendado_para timestamptz not null default now(),
  tentado_em    timestamptz,
  enviado_em    timestamptz,
  criado_em     timestamptz not null default now()
);
create index if not exists avisos_sms_revenda_idx on public.avisos_sms (revenda_id, criado_em desc);
create index if not exists avisos_sms_fila_idx on public.avisos_sms (status, agendado_para);
create index if not exists avisos_sms_dia_idx on public.avisos_sms (agendado_para);
alter table public.avisos_sms enable row level security;
-- Sem políticas: leitura e escrita só pelas funções abaixo

-- O depósito ainda não ativou o cadastro: aguarda validação ou o dono nunca entrou no app
create or replace function public._deposito_nao_ativado(p_revenda uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(r.aguardando_validacao, false)
      or not exists (select 1 from acessos a join revenda_membros d on d.user_id = a.user_id
                      where d.revenda_id = r.id and d.papel = 'dono')
    from revendas r where r.id = p_revenda
$$;

-- Celular do depósito para SMS (55 + DDD + 9 dígitos); fixo não recebe SMS
create or replace function public._celular_deposito(p_revenda uuid)
returns text language sql stable security definer set search_path = public as $$
  select x.f from (
    select case when length(d) in (10, 11) then '55' || d else d end as f, ordem
      from (select regexp_replace(coalesce(r.telefone_principal, ''), '\D', '', 'g') as d, 0 as ordem
              from revendas r where r.id = p_revenda
            union all
            select regexp_replace(coalesce(m.telefone, ''), '\D', '', 'g'), 1
              from revenda_membros m where m.revenda_id = p_revenda and m.papel = 'dono') t
  ) x
  where x.f ~ '^55[1-9][0-9]9[0-9]{8}$'
  order by x.ordem
  limit 1
$$;

-- Hora de envio: agora, se estiver entre as 8h e as 20h de Brasília; senão, às 8h seguintes
create or replace function public._hora_aviso_sms(p_quando timestamptz default now())
returns timestamptz language plpgsql stable security definer set search_path = public as $$
declare
  v_local timestamp := p_quando at time zone 'America/Sao_Paulo';
  v_ini int := cfg_num('aviso_sms_hora_inicio', 8)::int;
  v_fim int := cfg_num('aviso_sms_hora_fim', 20)::int;
  v_h int := extract(hour from v_local)::int;
begin
  if v_h >= v_ini and v_h < v_fim then return p_quando; end if;
  if v_h < v_ini then return (v_local::date + make_time(v_ini, 0, 0)) at time zone 'America/Sao_Paulo'; end if;
  return ((v_local::date + 1) + make_time(v_ini, 0, 0)) at time zone 'America/Sao_Paulo';
end $$;

-- Chama a função enviar-sms com o aviso (o endereço é o mesmo do enviar-push, trocando o nome).
-- Devolve true se a chamada saiu; sem pg_net ou sem Vault (ex.: banco de teste), fica na fila.
create or replace function public._disparar_aviso_sms(p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net')
     or not exists (select 1 from pg_namespace where nspname = 'vault') then
    return false;
  end if;
  execute $q$select max(decrypted_secret) filter (where name = 'butigas_push_url'),
                    max(decrypted_secret) filter (where name = 'butigas_push_segredo')
               from vault.decrypted_secrets where name in ('butigas_push_url', 'butigas_push_segredo')$q$
    into v_url, v_seg;
  if v_url is null or v_seg is null then return false; end if;
  update avisos_sms set status = 'enviando', tentado_em = now() where id = p_id and status = 'fila';
  if not found then return false; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 8000)'
    using replace(v_url, '/enviar-push', '/enviar-sms'),
          jsonb_build_object('aviso_sms_id', p_id),
          jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_seg);
  return true;
exception when others then
  raise warning 'aviso por SMS falhou: %', sqlerrm;
  return false;
end $$;

-- Escolhe os depósitos não ativados mais perto do pedido e grava os avisos
create or replace function public._avisar_depositos_nao_ativados(p_pedido uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  p record;
  v_quando timestamptz := public._hora_aviso_sms(now());
  v_dia date := (v_quando at time zone 'America/Sao_Paulo')::date;
  v_max int := cfg_num('aviso_sms_max_dia', 30)::int;
  v_por int := cfg_num('aviso_sms_por_pedido', 3)::int;
  v_dias int := cfg_num('aviso_sms_intervalo_dias', 7)::int;
  v_usados int;
  v_msg text;
  v_n int := 0;
  c record;
  v_id uuid;
begin
  select pe.id, coalesce(pe.lat, t.lat) as lat, coalesce(pe.lng, t.lng) as lng, pe.itens
    into p from pedidos pe left join tags t on t.id = pe.tag_id where pe.id = p_pedido;
  if p.id is null or p.lat is null or p.lng is null then return 0; end if;

  -- Limite do dia (o dia em que o SMS vai sair); um de cada vez para não passar do limite
  perform pg_advisory_xact_lock(hashtext('butigas_avisos_sms'));
  select count(*) into v_usados from avisos_sms
   where status <> 'cancelado' and (agendado_para at time zone 'America/Sao_Paulo')::date = v_dia;
  if v_usados >= v_max then return 0; end if;

  -- Pedido só de água: "agua"; com gás (ou pedido antigo, sem itens): "gas"
  v_msg := 'Butigas: ha pedidos de '
        || case when jsonb_typeof(p.itens) = 'array' and jsonb_array_length(p.itens) > 0
                     and not exists (select 1 from jsonb_array_elements(p.itens) i where i ->> 'tipo' is distinct from 'AGUA20')
                then 'agua' else 'gas' end
        || ' na sua regiao e seu deposito pode comecar a recebe-los. Ative seu cadastro: butigas.com.br SAIR p/ parar';

  for c in
    select r.id, f.fone, public.distancia_km(p.lat, p.lng, r.lat, r.lng) as km
      from revendas r
      cross join lateral (select public._celular_deposito(r.id) as fone) f
     where not r.teste and r.excluida_em is null and r.aviso_sms_parado_em is null
       and r.lat is not null and r.lng is not null
       and public.distancia_km(p.lat, p.lng, r.lat, r.lng) <= r.raio_km
       and public._deposito_nao_ativado(r.id)
       and f.fone is not null
       and not exists (select 1 from avisos_sms a
                        where (a.revenda_id = r.id or a.telefone = f.fone) and a.status <> 'cancelado'
                          and a.criado_em > now() - make_interval(days => v_dias))
     order by public.distancia_km(p.lat, p.lng, r.lat, r.lng), r.criado_em
     limit greatest(0, least(v_por, v_max - v_usados))
  loop
    -- Dois depósitos com o mesmo celular: só um SMS
    continue when exists (select 1 from avisos_sms a where a.pedido_id = p_pedido and a.telefone = c.fone);
    insert into avisos_sms (revenda_id, pedido_id, telefone, mensagem, distancia_km, agendado_para)
    values (c.id, p_pedido, c.fone, v_msg, round(c.km::numeric, 1), v_quando)
    returning id into v_id;
    v_n := v_n + 1;
    if v_quando <= now() then perform public._disparar_aviso_sms(v_id); end if;
  end loop;
  return v_n;
end $$;

create or replace function public._aviso_sms_pedido_novo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._avisar_depositos_nao_ativados(new.id);
  return null;
exception when others then
  raise warning 'avisos por SMS do pedido falharam: %', sqlerrm;  -- o pedido segue normalmente
  return null;
end $$;

drop trigger if exists aviso_sms_pedido_novo on public.pedidos;
create trigger aviso_sms_pedido_novo after insert on public.pedidos
  for each row execute function public._aviso_sms_pedido_novo();

-- A função enviar-sms pede aqui o telefone e o texto. Se o depósito já ativou ou pediu para
-- parar, o aviso é cancelado e nada sai.
create or replace function public.aviso_sms_para_envio(p_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare a record;
begin
  select v.id, v.telefone, v.mensagem, v.revenda_id, r.aviso_sms_parado_em, r.excluida_em
    into a from avisos_sms v join revendas r on r.id = v.revenda_id
   where v.id = p_id and v.status in ('fila', 'enviando') and v.agendado_para <= now() + interval '1 minute';
  if a.id is null then return null; end if;
  if a.aviso_sms_parado_em is not null or a.excluida_em is not null or not public._deposito_nao_ativado(a.revenda_id) then
    update avisos_sms set status = 'cancelado' where id = p_id;
    return null;
  end if;
  return json_build_object('telefone', a.telefone, 'mensagem', a.mensagem);
end $$;

-- A função enviar-sms diz se a Comtele aceitou
create or replace function public.marcar_aviso_sms(p_id uuid, p_ok boolean)
returns void language sql security definer set search_path = public as $$
  update avisos_sms
     set status = case when p_ok then 'enviado' else 'erro' end,
         enviado_em = case when p_ok then now() end
   where id = p_id and status in ('fila', 'enviando')
$$;

-- A cada 5 minutos: manda os que estavam na fila (fora do horário) e dá como erro o que travou
create or replace function public._enviar_avisos_sms_fila()
returns int language plpgsql security definer set search_path = public as $$
declare x record; v_n int := 0;
begin
  update avisos_sms set status = 'erro' where status = 'enviando' and tentado_em < now() - interval '30 minutes';
  update avisos_sms v set status = 'cancelado'
    from revendas r
   where r.id = v.revenda_id and v.status = 'fila'
     and (r.aviso_sms_parado_em is not null or r.excluida_em is not null or not public._deposito_nao_ativado(r.id));
  -- Se a fila passou do horário (ex.: cron parado), não manda à noite: reagenda para o próximo horário
  if public._hora_aviso_sms(now()) > now() then return 0; end if;
  for x in select id from avisos_sms where status = 'fila' and agendado_para <= now() order by agendado_para limit 50 loop
    if public._disparar_aviso_sms(x.id) then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('butigas-avisos-sms', '*/5 * * * *', 'select public._enviar_avisos_sms_fila()');
  end if;
exception when others then
  raise notice 'agendamento dos avisos por SMS falhou: %', sqlerrm;
end $$;

-- Tempo real: a tela do admin atualiza sozinha
create or replace function public._sinal_avisos_sms() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('butigas.silencio', true) = 'on' then return null; end if;
  perform public._sinal('avisos_sms', null, null);
  return null;
exception when others then
  return null;
end $$;
drop trigger if exists sinal_avisos_sms on public.avisos_sms;
create trigger sinal_avisos_sms after insert or update or delete on public.avisos_sms
  for each statement execute function public._sinal_avisos_sms();

-- Admin: avisos enviados, quem ativou depois e quem pediu para parar
create or replace function public.admin_avisos_sms()
returns json language plpgsql stable security definer set search_path = public as $$
declare v json; v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform public._exigir_admin();
  with avisados as (
    select distinct on (a.revenda_id) a.revenda_id, r.nome, r.municipio, r.aviso_sms_parado_em,
           not public._deposito_nao_ativado(r.id) as ativou
      from avisos_sms a join revendas r on r.id = a.revenda_id
     where a.status = 'enviado'
  )
  select json_build_object(
    'hoje', (select count(*) from avisos_sms where status <> 'cancelado'
              and (agendado_para at time zone 'America/Sao_Paulo')::date = v_hoje),
    'max_dia', cfg_num('aviso_sms_max_dia', 30),
    'por_pedido', cfg_num('aviso_sms_por_pedido', 3),
    'intervalo_dias', cfg_num('aviso_sms_intervalo_dias', 7),
    'hora_inicio', cfg_num('aviso_sms_hora_inicio', 8),
    'hora_fim', cfg_num('aviso_sms_hora_fim', 20),
    'enviados', (select count(*) from avisos_sms where status = 'enviado'),
    'na_fila', (select count(*) from avisos_sms where status in ('fila', 'enviando')),
    'depositos_avisados', (select count(*) from avisados),
    'ativaram', (select count(*) from avisados where ativou),
    'itens', coalesce((
      select json_agg(json_build_object(
               'id', a.id, 'revenda_id', a.revenda_id, 'deposito', r.nome, 'municipio', r.municipio,
               'telefone', a.telefone, 'distancia_km', a.distancia_km, 'status', a.status,
               'agendado_para', a.agendado_para, 'enviado_em', a.enviado_em, 'criado_em', a.criado_em,
               'ativou', not public._deposito_nao_ativado(r.id), 'parado', r.aviso_sms_parado_em is not null)
             order by a.criado_em desc)
        from (select * from avisos_sms order by criado_em desc limit 300) a
        join revendas r on r.id = a.revenda_id), '[]'::json)
  ) into v;
  return v;
end $$;

-- Admin: o depósito pediu para parar (respondeu SAIR) ou voltou a aceitar
create or replace function public.admin_parar_avisos_sms(p_revenda_id uuid, p_parar boolean)
returns json language plpgsql security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  update revendas set aviso_sms_parado_em = case when p_parar then coalesce(aviso_sms_parado_em, now()) end
   where id = p_revenda_id;
  if not found then raise exception 'revenda_inexistente'; end if;
  if p_parar then
    update avisos_sms set status = 'cancelado' where revenda_id = p_revenda_id and status = 'fila';
  end if;
  perform public._sinal('avisos_sms', null, null);
  return json_build_object('ok', true, 'parado', p_parar);
end $$;

revoke execute on function public._deposito_nao_ativado(uuid), public._celular_deposito(uuid),
  public._hora_aviso_sms(timestamptz), public._disparar_aviso_sms(uuid),
  public._avisar_depositos_nao_ativados(uuid), public._aviso_sms_pedido_novo(),
  public.aviso_sms_para_envio(uuid), public.marcar_aviso_sms(uuid, boolean),
  public._enviar_avisos_sms_fila(), public._sinal_avisos_sms(),
  public.admin_avisos_sms(), public.admin_parar_avisos_sms(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.aviso_sms_para_envio(uuid), public.marcar_aviso_sms(uuid, boolean) to service_role;
grant execute on function public.admin_avisos_sms(), public.admin_parar_avisos_sms(uuid, boolean) to authenticated;


-- >>>>> 20261223005400_documentos_opcionais.sql
-- =====================================================================
-- Butigás · CNPJ e autorização da ANP deixam de ser obrigatórios para receber pedidos
-- O depósito recebe pedidos com ou sem os documentos. O painel continua pedindo os dois,
-- destacando que são muito importantes (a venda de gás exige a autorização da ANP).
-- Passado o prazo (prazo_documentos_dias), o dono recebe um lembrete, mas nada é desligado.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Recebe pedidos sempre que não foi excluído; os documentos não desligam mais o depósito
create or replace function public._atendendo_com_documentos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.cnpj := nullif(regexp_replace(coalesce(new.cnpj, ''), '[^0-9]', '', 'g'), '');
  new.registro_anp := nullif(trim(coalesce(new.registro_anp, '')), '');
  if new.documentos_ate is null and not coalesce(new.aguardando_validacao, false) then
    new.documentos_ate := now() + make_interval(days => cfg_num('prazo_documentos_dias', 7)::int);
  end if;
  new.atendendo := new.excluida_em is null;
  return new;
end $$;
-- Quem tinha parado por falta de documentos volta a receber pedidos
update public.revendas set atendendo = atendendo where not atendendo and excluida_em is null;

-- De hora em hora: passado o prazo sem os documentos, lembra o dono uma vez (sem desligar nada)
create or replace function public._conferir_prazo_documentos() returns json
language plpgsql security definer set search_path = public as $$
declare x record; v_lemb int := 0;
begin
  for x in select id, tipos_botijao from revendas
            where ativa and excluida_em is null and documentos_vencido_em is null and documentos_ate <= now()
              and not public._documentos_completos(cnpj, registro_anp, tipos_botijao) loop
    update revendas set documentos_vencido_em = now() where id = x.id;
    perform public._notificar_revenda(x.id, array['dono'], 'documentos', 'Informe os documentos do depósito',
      case when public._so_agua_tipos(x.tipos_botijao)
           then 'O CNPJ é muito importante: dá segurança aos clientes e protege o seu depósito. Informe em Dados do depósito.'
           else 'O CNPJ e a autorização da ANP são muito importantes: a venda de gás exige a autorização, e os dados dão segurança aos clientes e protegem o seu depósito. Informe em Dados do depósito.' end,
      '/empresa/dados');
    v_lemb := v_lemb + 1;
  end loop;
  return json_build_object('lembretes', v_lemb);
end $$;

-- O dono informa o que tiver: os dois campos são opcionais, mas o que for preenchido é conferido
create or replace function public.definir_documentos_revenda(p_cnpj text, p_registro_anp text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_cnpj text := regexp_replace(coalesce(p_cnpj, ''), '[^0-9]', '', 'g');
        v_anp text := trim(coalesce(p_registro_anp, ''));
begin
  m := public._exigir_membro(array['dono']);
  if v_cnpj = '' then
    v_cnpj := null;
  else
    if not public._cnpj_valido(v_cnpj) then raise exception 'cnpj_invalido'; end if;
    if exists (select 1 from revendas where cnpj = v_cnpj and id <> m.revenda_id) then raise exception 'cnpj_ja_cadastrado'; end if;
  end if;
  if v_anp = '' then
    v_anp := null;
  -- Registro/autorização da ANP: de 4 a 30 caracteres, com pelo menos 4 números
  elsif length(v_anp) not between 4 and 30 or length(regexp_replace(v_anp, '[^0-9]', '', 'g')) < 4 then
    raise exception 'anp_invalido';
  end if;
  update revendas set cnpj = v_cnpj, registro_anp = v_anp where id = m.revenda_id;
  return json_build_object('ok', true);
end $$;

revoke execute on function public._atendendo_com_documentos(), public._conferir_prazo_documentos() from public, anon, authenticated;
revoke execute on function public.definir_documentos_revenda(text, text) from public, anon;
grant execute on function public.definir_documentos_revenda(text, text) to authenticated;


-- >>>>> 20261223005500_ultimo_deposito_nas_opcoes.sql
-- =====================================================================
-- Butigás · O depósito da última entrega entra nas opções do próximo pedido
-- Quando o cliente pede de novo, o depósito que fez a última entrega a ele (pedido entregue)
-- aparece já na primeira busca, com o selo "Entregou da última vez": num cartão a mais, se
-- não estiver entre as 3 opções, ou só com o selo, se já estiver. Precisa poder atender como
-- qualquer outro (aberto, vende tudo, tem preço, alcança o endereço, não está lotado).
-- O cliente pode tocar em "Não mostrar mais" e esse depósito deixa de ser destacado.
-- Pode ser rodada mais de uma vez.
-- =====================================================================

-- Depósitos que o cliente pediu para não destacar
create table if not exists public.clientes_ocultar_ultimo (
  user_id    uuid not null references auth.users(id) on delete cascade,
  revenda_id uuid not null references public.revendas(id) on delete cascade,
  criado_em  timestamptz not null default now(),
  primary key (user_id, revenda_id)
);
alter table public.clientes_ocultar_ultimo enable row level security;
-- Sem políticas: só pelas funções abaixo

-- O depósito da última entrega ao cliente deste pedido (nulo se não houver ou se ele pediu para não mostrar)
create or replace function public._ultimo_deposito_do_cliente(p_pedido_id uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select x.revenda_id
    from pedidos p
    join tags t on t.id = p.tag_id and t.user_id is not null
    cross join lateral (
      select pe.revenda_id from pedidos pe join tags tt on tt.id = pe.tag_id
       where tt.user_id = t.user_id and pe.id <> p.id and pe.status = 'entregue' and pe.revenda_id is not null
       order by pe.entregue_em desc nulls last, pe.criado_em desc
       limit 1) x
   where p.id = p_pedido_id
     and not exists (select 1 from clientes_ocultar_ultimo o where o.user_id = t.user_id and o.revenda_id = x.revenda_id)
$$;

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
  v_ultimo uuid;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return 0; end if;
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'aguardando_aceite') then return 0; end if;
  select coalesce(p.lat, t.lat), coalesce(p.lng, t.lng) into v_lat, v_lng from tags t where t.id = p.tag_id;

  -- As opções antigas que ninguém escolheu saem; as novas são calculadas de novo
  delete from ofertas where pedido_id = p.id and status = 'pendente';

  -- O depósito que fez a última entrega a este cliente (se ele não pediu para não mostrar)
  v_ultimo := public._ultimo_deposito_do_cliente(p.id);

  with perto as materialized (
    select r.id, r.regiao, r.precos, r.tipos_botijao, r.horarios, d.km
      from revendas r
      cross join lateral (select public.distancia_km(r.lat, r.lng, v_lat, v_lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and abs(r.lat - v_lat) <= r.raio_km / 111.0
       and d.km <= r.raio_km
       and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.revenda_id = r.id)
     order by (r.id = v_ultimo) desc, d.km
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

  -- O da última entrega entra sempre que puder atender: com o selo, num cartão a mais se não estiver entre as opções
  if v_ultimo is not null and v_dados ? v_ultimo::text then
    if v_ultimo = any (v_slots) then
      v_selos := jsonb_set(v_selos, array[v_ultimo::text], coalesce(v_selos -> v_ultimo::text, '[]'::jsonb) || '"ultimo_entregou"'::jsonb);
    else
      -- Cartão a mais: só o selo da última entrega (os outros selos ficam com as opções)
      v_selos := jsonb_set(v_selos, array[v_ultimo::text], '["ultimo_entregou"]'::jsonb);
      v_slots := v_slots || v_ultimo;
    end if;
  end if;

  foreach v_id in array v_slots loop
    c := v_dados -> v_id::text;
    v_faixa := public._faixa_tempo((c ->> 'minutos')::numeric);
    insert into ofertas (pedido_id, revenda_id, valor, tempo_estimado_min, tempo_de_min, km, selos)
    values (p.id, v_id, (c ->> 'valor')::numeric, v_faixa[2], v_faixa[1], (c ->> 'km')::numeric,
            array(select jsonb_array_elements_text(coalesce(v_selos -> v_id::text, '[]'::jsonb))));
  end loop;
  return cardinality(v_slots);
end $$;

-- Cliente: opções e situação do pedido (o da última entrega vem primeiro)
create or replace function public.ofertas_do_pedido(p_pedido_id uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare v json;
begin
  if not public._sou_cliente_do_pedido(p_pedido_id) then
    raise exception 'pedido_inexistente';
  end if;

  -- Ordem: o da última entrega, o mais barato, o mais perto, o mais rápido e depois os demais
  select coalesce(json_agg(x order by x.ordem, x.valor), '[]'::json) into v from (
    select o.id, o.valor, o.tempo_estimado_min, o.tempo_de_min, o.status, o.criado_em,
           coalesce(o.selos, '{}') as selos, o.aceite_ate, o.km as distancia_km,
           r.nome as revenda_nome,
           coalesce(e.total_entregas, 0) as total_entregas,
           e.mediana_min, e.pontualidade_pct,
           coalesce(e.total_entregas, 0) < 10 as nova_no_app,
           coalesce((select min(array_position(array['ultimo_entregou','mais_barato','mais_perto','mais_rapido'], s)) from unnest(o.selos) s), 9) as ordem
      from ofertas o
      join revendas r on r.id = o.revenda_id
      left join estatisticas_revenda e on e.revenda_id = o.revenda_id
     where o.pedido_id = p_pedido_id
       and o.status in ('pendente','aguardando_aceite','aceita')
  ) x;
  return v;
end $$;

-- Cliente: "Não mostrar mais" no cartão do depósito da última entrega
create or replace function public.ocultar_ultimo_deposito(p_oferta_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare o ofertas;
begin
  select * into o from ofertas where id = p_oferta_id;
  if not found or not public._sou_cliente_do_pedido(o.pedido_id) then raise exception 'pedido_inexistente'; end if;
  if not ('ultimo_entregou' = any (coalesce(o.selos, '{}'))) then return json_build_object('ok', true); end if;
  insert into clientes_ocultar_ultimo (user_id, revenda_id) values (auth.uid(), o.revenda_id) on conflict do nothing;
  if o.status = 'pendente' then
    if cardinality(array_remove(o.selos, 'ultimo_entregou')) = 0 then
      delete from ofertas where id = o.id;   -- era o cartão a mais: sai da lista
    else
      update ofertas set selos = array_remove(selos, 'ultimo_entregou') where id = o.id;  -- fica, sem o destaque
    end if;
  end if;
  return json_build_object('ok', true);
end $$;

revoke execute on function public._ultimo_deposito_do_cliente(uuid) from public, anon, authenticated;
revoke execute on function public.ocultar_ultimo_deposito(uuid) from public, anon;
grant execute on function public.ocultar_ultimo_deposito(uuid) to authenticated;


-- >>>>> 20261223005600_desconto_cliente_fiel.sql
-- =====================================================================
-- Butigás · Desconto para cliente que volta (cliente fiel)
-- O dono informa, em cada produto, um desconto em reais para quem já comprou dele.
-- Quando um cliente que já recebeu um pedido entregue por aquele depósito pede de novo,
-- a opção desse depósito já vem com o desconto (valor por unidade × quantidade).
-- O desconto é do depósito: o cliente paga o valor com desconto, e a comissão do Butigás
-- é calculada sobre esse valor. O preço com desconto conta para o selo "mais barato".
-- Pode ser rodada mais de uma vez.
-- =====================================================================

alter table public.ofertas add column if not exists valor_cheio numeric(10,2);
alter table public.ofertas add column if not exists desconto_volta numeric(10,2) not null default 0;
alter table public.pedidos add column if not exists desconto_volta numeric(10,2) not null default 0;

-- ---------------------------------------------------------------------
-- Valores do depósito: agora com o desconto de cliente fiel em cada produto
-- ---------------------------------------------------------------------
create or replace function public.definir_precos(p_precos jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; k text; v jsonb; v_valor numeric; v_min numeric; v_desc numeric; v_ok jsonb := '{}'::jsonb;
begin
  m := public._exigir_membro(array['dono']);
  if jsonb_typeof(p_precos) = 'null' then p_precos := null; end if;
  if p_precos is not null and jsonb_typeof(p_precos) <> 'object' then raise exception 'dados_invalidos'; end if;
  for k, v in select * from jsonb_each(coalesce(p_precos, '{}'::jsonb)) loop
    if k not in ('P5','P8','P13','P45','AGUA20') or jsonb_typeof(v) <> 'object' then raise exception 'dados_invalidos'; end if;
    v_valor := nullif(v ->> 'valor', '')::numeric;
    v_min := nullif(v ->> 'minimo', '')::numeric;
    v_desc := nullif(v ->> 'desconto', '')::numeric;
    if (v_valor is not null and (v_valor <= 0 or v_valor > 5000))
       or (v_min is not null and (v_min <= 0 or v_min > 5000)) then raise exception 'valor_invalido'; end if;
    if v_valor is not null and v_min is not null and v_min > v_valor then raise exception 'minimo_maior_que_valor'; end if;
    if v_desc is not null and v_desc <= 0 then v_desc := null; end if;
    if v_desc is not null and (v_valor is null or v_desc >= v_valor) then raise exception 'desconto_maior_que_valor'; end if;
    if v_valor is not null or v_min is not null then
      v_ok := v_ok || jsonb_build_object(k, jsonb_build_object('valor', round(v_valor, 2), 'minimo', round(v_min, 2))
                                     || case when v_desc is not null then jsonb_build_object('desconto', round(v_desc, 2)) else '{}'::jsonb end);
    end if;
  end loop;
  update revendas set precos = nullif(v_ok, '{}'::jsonb) where id = m.revenda_id;
  return json_build_object('ok', true, 'precos', nullif(v_ok, '{}'::jsonb));
end $$;

-- Desconto de cliente fiel do pedido inteiro (0 se o depósito não dá desconto nos itens)
create or replace function public._desconto_pedido(p_precos jsonb, p_itens jsonb)
returns numeric language sql immutable as $$
  select coalesce(round(sum(coalesce(nullif(p_precos -> (i ->> 'tipo') ->> 'desconto', '')::numeric, 0)
                            * (i ->> 'quantidade')::int), 2), 0)
    from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) i
$$;

-- Depósitos que já entregaram algum pedido ao cliente deste pedido
create or replace function public._depositos_do_cliente(p_pedido_id uuid)
returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct pe.revenda_id), '{}')
    from pedidos p
    join tags t on t.id = p.tag_id and t.user_id is not null
    join tags tt on tt.user_id = t.user_id
    join pedidos pe on pe.tag_id = tt.id and pe.id <> p.id and pe.status = 'entregue' and pe.revenda_id is not null
   where p.id = p_pedido_id
$$;

-- ---------------------------------------------------------------------
-- Montar as opções: o preço de cada depósito já sai com o desconto de cliente fiel
-- ---------------------------------------------------------------------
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
  v_ultimo uuid;
  v_fieis uuid[];
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return 0; end if;
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'aguardando_aceite') then return 0; end if;
  select coalesce(p.lat, t.lat), coalesce(p.lng, t.lng) into v_lat, v_lng from tags t where t.id = p.tag_id;

  -- As opções antigas que ninguém escolheu saem; as novas são calculadas de novo
  delete from ofertas where pedido_id = p.id and status = 'pendente';

  -- O depósito que fez a última entrega a este cliente (se ele não pediu para não mostrar)
  v_ultimo := public._ultimo_deposito_do_cliente(p.id);
  -- Depósitos de que o cliente já comprou (para o desconto de cliente fiel)
  v_fieis := public._depositos_do_cliente(p.id);

  with perto as materialized (
    select r.id, r.regiao, r.precos, r.tipos_botijao, r.horarios, d.km
      from revendas r
      cross join lateral (select public.distancia_km(r.lat, r.lng, v_lat, v_lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and abs(r.lat - v_lat) <= r.raio_km / 111.0
       and d.km <= r.raio_km
       and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.revenda_id = r.id)
     order by (r.id = v_ultimo) desc, d.km
     limit 40
  ), base as (
    select a.id, a.km, public._preco_pedido(a.precos, p.itens) as cheio,
           case when a.id = any (v_fieis) then public._desconto_pedido(a.precos, p.itens) else 0 end as desconto,
           public._tempo_previsto(a.id, a.regiao, a.km::numeric) as minutos,
           public._taxa_aceite(a.id) as taxa, random() as sorte
      from perto a
     where public._vende_tudo(a.tipos_botijao, p.itens) and public._no_horario(a.horarios)
       and public._preco_pedido(a.precos, p.itens) is not null
       and public._pendentes_revenda(a.id) < v_max_pend
  ), aptos as (
    -- O desconto nunca deixa o pedido de graça
    select b.*, least(b.desconto, b.cheio - 0.01) as desc_ok, b.cheio - least(b.desconto, b.cheio - 0.01) as valor from base b
  )
  select jsonb_object_agg(id, jsonb_build_object('km', round(km::numeric, 1), 'valor', valor, 'cheio', cheio,
                                                 'desconto', desc_ok, 'minutos', minutos)),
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

  -- O da última entrega entra sempre que puder atender: com o selo, num cartão a mais se não estiver entre as opções
  if v_ultimo is not null and v_dados ? v_ultimo::text then
    if v_ultimo = any (v_slots) then
      v_selos := jsonb_set(v_selos, array[v_ultimo::text], coalesce(v_selos -> v_ultimo::text, '[]'::jsonb) || '"ultimo_entregou"'::jsonb);
    else
      v_selos := jsonb_set(v_selos, array[v_ultimo::text], '["ultimo_entregou"]'::jsonb);
      v_slots := v_slots || v_ultimo;
    end if;
  end if;

  foreach v_id in array v_slots loop
    c := v_dados -> v_id::text;
    v_faixa := public._faixa_tempo((c ->> 'minutos')::numeric);
    insert into ofertas (pedido_id, revenda_id, valor, valor_cheio, desconto_volta, tempo_estimado_min, tempo_de_min, km, selos)
    values (p.id, v_id, (c ->> 'valor')::numeric, (c ->> 'cheio')::numeric, (c ->> 'desconto')::numeric,
            v_faixa[2], v_faixa[1], (c ->> 'km')::numeric,
            array(select jsonb_array_elements_text(coalesce(v_selos -> v_id::text, '[]'::jsonb))));
  end loop;
  return cardinality(v_slots);
end $$;

-- O pedido guarda o desconto da opção aceita (o valor já vem com desconto da oferta)
create or replace function public._pedido_desconto_da_oferta()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.oferta_id is distinct from old.oferta_id then
    new.desconto_volta := coalesce((select desconto_volta from ofertas where id = new.oferta_id), 0);
  end if;
  return new;
end $$;
drop trigger if exists pedido_desconto_da_oferta on public.pedidos;
create trigger pedido_desconto_da_oferta before update of oferta_id on public.pedidos
  for each row execute function public._pedido_desconto_da_oferta();

-- ---------------------------------------------------------------------
-- Cliente: opções com o valor cheio e o desconto
-- ---------------------------------------------------------------------
create or replace function public.ofertas_do_pedido(p_pedido_id uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare v json;
begin
  if not public._sou_cliente_do_pedido(p_pedido_id) then
    raise exception 'pedido_inexistente';
  end if;

  -- Ordem: o da última entrega, o mais barato, o mais perto, o mais rápido e depois os demais
  select coalesce(json_agg(x order by x.ordem, x.valor), '[]'::json) into v from (
    select o.id, o.valor, o.valor_cheio, o.desconto_volta, o.tempo_estimado_min, o.tempo_de_min, o.status, o.criado_em,
           coalesce(o.selos, '{}') as selos, o.aceite_ate, o.km as distancia_km,
           r.nome as revenda_nome,
           coalesce(e.total_entregas, 0) as total_entregas,
           e.mediana_min, e.pontualidade_pct,
           coalesce(e.total_entregas, 0) < 10 as nova_no_app,
           coalesce((select min(array_position(array['ultimo_entregou','mais_barato','mais_perto','mais_rapido'], s)) from unnest(o.selos) s), 9) as ordem
      from ofertas o
      join revendas r on r.id = o.revenda_id
      left join estatisticas_revenda e on e.revenda_id = o.revenda_id
     where o.pedido_id = p_pedido_id
       and o.status in ('pendente','aguardando_aceite','aceita')
  ) x;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- Depósito: o desconto aparece no pedido, para o entregador cobrar o valor certo
-- ---------------------------------------------------------------------
drop function if exists public.pedidos_para_aceitar();
create function public.pedidos_para_aceitar()
returns table (pedido_id uuid, oferta_id uuid, bairro text, municipio text, distancia_km numeric, quantidade int, itens jsonb,
               valor numeric, tempo_de_min int, tempo_ate_min int, aceite_ate timestamptz, segundos_restantes int,
               servidor_agora timestamptz, pode_aceitar boolean, motivo text, desconto_volta numeric)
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
         not v_ocupado, case when v_ocupado then 'entrega_em_andamento' end, o.desconto_volta
    from ofertas o
    join pedidos p on p.id = o.pedido_id
   where o.revenda_id = m.revenda_id and o.status = 'aguardando_aceite' and p.status = 'aguardando_ofertas'
   order by o.aceite_ate;
end $$;

drop function if exists public.minhas_entregas();
create function public.minhas_entregas()
returns table (pedido_id uuid, status text, quantidade int, valor numeric, tempo_prometido_min int,
               aceito_em timestamptz, saiu_em timestamptz, prazo_em timestamptz, entregue_em timestamptz,
               endereco text, bairro text, municipio text, lat double precision, lng double precision,
               nome_cliente text, telefone_cliente text, entregador_membro_id uuid, entregador_telefone text,
               entregador_nome text, tentativas_codigo int, travado boolean, cancelado_por text,
               servidor_agora timestamptz, chegou_em timestamptz, token_entregador text, itens jsonb,
               entregador_aceitou_em timestamptz, desconto_volta numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro();
  -- Terminado o pedido, os dados do cliente saem daqui: ele pode já ter outro endereço
  return query
  select p.id, p.status, p.quantidade, p.valor, p.tempo_prometido_min,
         p.aceito_em, p.saiu_em, p.aceito_em + make_interval(mins => p.tempo_prometido_min), p.entregue_em,
         case when a.aberto then t.endereco_completo end, coalesce(p.bairro, t.bairro), coalesce(p.municipio, t.municipio),
         case when a.aberto then t.lat end, case when a.aberto then t.lng end,
         case when a.aberto then t.nome_cliente end, case when a.aberto then t.telefone_cliente end, p.entregador_membro_id, e.telefone, coalesce(p.entregador_nome, e.nome),
         p.tentativas_codigo, p.travado_em is not null, p.cancelado_por, now(), p.chegou_em,
         case when p.status in ('oferta_escolhida','em_rota') and m.papel <> 'entregador' then p.token_entregador end,
         p.itens, p.entregador_aceitou_em, p.desconto_volta
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select p.status in ('oferta_escolhida','em_rota') as aberto) a
    left join revenda_membros e on e.id = p.entregador_membro_id
   where p.revenda_id = m.revenda_id
     and (p.status in ('oferta_escolhida','em_rota')
          or (p.status in ('entregue','cancelado')
              and coalesce(p.entregue_em, p.cancelado_em) > now() - interval '24 hours'))
     -- Entregador: as dele e as ainda sem entregador (pode pegar)
     and (m.papel <> 'entregador' or p.entregador_membro_id = m.id
          or (p.entregador_membro_id is null and p.status in ('oferta_escolhida','em_rota')))
   order by case when p.status in ('oferta_escolhida','em_rota') then 0 else 1 end, p.aceito_em;
end $$;

-- Link do entregador: também mostra o desconto
create or replace function public.entrega_por_link(p_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare p pedidos; t tags; v_rev text;
begin
  select * into p from pedidos where id = public._pedido_do_link(p_token);
  if not found then return null; end if;
  select nome into v_rev from revendas where id = p.revenda_id;
  if p.status not in ('oferta_escolhida','em_rota') then
    return json_build_object('status', p.status, 'revenda_nome', v_rev);
  end if;
  select * into t from tags where id = p.tag_id;
  return json_build_object(
    'status', p.status, 'revenda_nome', v_rev, 'quantidade', p.quantidade, 'itens', p.itens, 'valor', p.valor,
    'desconto_volta', p.desconto_volta,
    'nome_cliente', t.nome_cliente, 'telefone_cliente', t.telefone_cliente,
    'endereco', t.endereco_completo, 'lat', t.lat, 'lng', t.lng,
    'prazo_em', p.aceito_em + make_interval(mins => p.tempo_prometido_min),
    'saiu_em', p.saiu_em, 'chegou_em', p.chegou_em, 'travado', p.travado_em is not null,
    'servidor_agora', now());
end $$;

revoke execute on function public._desconto_pedido(jsonb, jsonb), public._depositos_do_cliente(uuid),
  public._pedido_desconto_da_oferta() from public, anon, authenticated;
revoke execute on function public.pedidos_para_aceitar(), public.minhas_entregas() from public, anon;
grant execute on function public.pedidos_para_aceitar(), public.minhas_entregas() to authenticated;


-- >>>>> 20261224005700_limite_pendentes_equipe.sql
-- =====================================================================
-- Butigás · Limite de pedidos em aberto acompanha a equipe
-- Pedidos em aberto (aceitos e ainda não entregues) que um depósito pode ter ao mesmo tempo:
-- entregas_por_entregador (3) × entregadores ativos. Sem entregador, quem entrega é o dono
-- (ou um atendente) e conta como 1: limite de 3. Ex.: 2 entregadores = 6; 4 = 12.
-- Substitui o limite fixo de 5 (max_pendentes_revenda), que sai do config.
-- Pode ser rodada mais de uma vez.
-- =====================================================================
create or replace function public._limite_pendentes(p_revenda_id uuid)
returns int language sql stable security definer set search_path = public as $$
  select greatest(cfg_num('entregas_por_entregador', 3)::int, 1)
         * greatest((select count(*)::int from revenda_membros
                      where revenda_id = p_revenda_id and ativo and papel = 'entregador'), 1)
$$;
revoke execute on function public._limite_pendentes(uuid) from public, anon, authenticated;

update public.config set descricao = 'Quantas entregas em andamento cada entregador pode ter ao mesmo tempo. O depósito pode ter este número × entregadores ativos (sem entregador, conta 1) de pedidos em aberto'
 where chave = 'entregas_por_entregador';
delete from public.config where chave = 'max_pendentes_revenda';

create or replace function public._gerar_ofertas(p_pedido_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_lat double precision;
  v_lng double precision;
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
  v_ultimo uuid;
  v_fieis uuid[];
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return 0; end if;
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'aguardando_aceite') then return 0; end if;
  select coalesce(p.lat, t.lat), coalesce(p.lng, t.lng) into v_lat, v_lng from tags t where t.id = p.tag_id;

  -- As opções antigas que ninguém escolheu saem; as novas são calculadas de novo
  delete from ofertas where pedido_id = p.id and status = 'pendente';

  -- O depósito que fez a última entrega a este cliente (se ele não pediu para não mostrar)
  v_ultimo := public._ultimo_deposito_do_cliente(p.id);
  -- Depósitos de que o cliente já comprou (para o desconto de cliente fiel)
  v_fieis := public._depositos_do_cliente(p.id);

  with perto as materialized (
    select r.id, r.regiao, r.precos, r.tipos_botijao, r.horarios, d.km
      from revendas r
      cross join lateral (select public.distancia_km(r.lat, r.lng, v_lat, v_lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and abs(r.lat - v_lat) <= r.raio_km / 111.0
       and d.km <= r.raio_km
       and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.revenda_id = r.id)
     order by (r.id = v_ultimo) desc, d.km
     limit 40
  ), base as (
    select a.id, a.km, public._preco_pedido(a.precos, p.itens) as cheio,
           case when a.id = any (v_fieis) then public._desconto_pedido(a.precos, p.itens) else 0 end as desconto,
           public._tempo_previsto(a.id, a.regiao, a.km::numeric) as minutos,
           public._taxa_aceite(a.id) as taxa, random() as sorte
      from perto a
     where public._vende_tudo(a.tipos_botijao, p.itens) and public._no_horario(a.horarios)
       and public._preco_pedido(a.precos, p.itens) is not null
       and public._pendentes_revenda(a.id) < public._limite_pendentes(a.id)
  ), aptos as (
    -- O desconto nunca deixa o pedido de graça
    select b.*, least(b.desconto, b.cheio - 0.01) as desc_ok, b.cheio - least(b.desconto, b.cheio - 0.01) as valor from base b
  )
  select jsonb_object_agg(id, jsonb_build_object('km', round(km::numeric, 1), 'valor', valor, 'cheio', cheio,
                                                 'desconto', desc_ok, 'minutos', minutos)),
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

  -- O da última entrega entra sempre que puder atender: com o selo, num cartão a mais se não estiver entre as opções
  if v_ultimo is not null and v_dados ? v_ultimo::text then
    if v_ultimo = any (v_slots) then
      v_selos := jsonb_set(v_selos, array[v_ultimo::text], coalesce(v_selos -> v_ultimo::text, '[]'::jsonb) || '"ultimo_entregou"'::jsonb);
    else
      v_selos := jsonb_set(v_selos, array[v_ultimo::text], '["ultimo_entregou"]'::jsonb);
      v_slots := v_slots || v_ultimo;
    end if;
  end if;

  foreach v_id in array v_slots loop
    c := v_dados -> v_id::text;
    v_faixa := public._faixa_tempo((c ->> 'minutos')::numeric);
    insert into ofertas (pedido_id, revenda_id, valor, valor_cheio, desconto_volta, tempo_estimado_min, tempo_de_min, km, selos)
    values (p.id, v_id, (c ->> 'valor')::numeric, (c ->> 'cheio')::numeric, (c ->> 'desconto')::numeric,
            v_faixa[2], v_faixa[1], (c ->> 'km')::numeric,
            array(select jsonb_array_elements_text(coalesce(v_selos -> v_id::text, '[]'::jsonb))));
  end loop;
  return cardinality(v_slots);
end $$;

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
    when public._pendentes_revenda(r.id) >= public._limite_pendentes(r.id) then 'revenda_lotada' end;
  if v_erro is not null then
    update ofertas set status = 'nao_aceita', motivo = v_erro where id = o.id;
    if not exists (select 1 from ofertas where pedido_id = p.id and status = 'pendente') then
      perform public._gerar_ofertas(p.id);
    end if;
    return json_build_object('ok', false, 'erro', v_erro);
  end if;

  v_ate := now() + make_interval(secs => greatest(cfg_num('prazo_aceite_seg', 60)::int, 15));
  update ofertas set status = 'aguardando_aceite', escolhida_em = now(), aceite_ate = v_ate where id = o.id;

  perform public._avisar_escolha(r.id, 'Novo pedido para você! Aceite em até ' || greatest(round(cfg_num('prazo_aceite_seg', 60) / 60.0), 1)::int || ' min',
    public._botijoes(p.itens, p.quantidade) || ' em ' || coalesce(p.bairro, 'bairro não informado') || ' · '
      || replace(coalesce(o.km, 0)::text, '.', ',') || ' km · ' || public._moeda(o.valor) || '.');

  return json_build_object('ok', true, 'pedido_id', p.id, 'aceite_ate', v_ate, 'servidor_agora', now());
end $$;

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
  if public._pendentes_revenda(r.id) >= public._limite_pendentes(r.id) then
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
                                 'tipos_botijao', r.tipos_botijao, 'precos', r.precos,
                                 'cnpj', r.cnpj, 'registro_anp', r.registro_anp,
                                 'documentos_ok', public._documentos_completos(r.cnpj, r.registro_anp, r.tipos_botijao),
                                 'anp_obrigatorio', not public._so_agua_tipos(r.tipos_botijao),
                                 'documentos_ate', r.documentos_ate,
                                 'atendendo', r.atendendo, 'horarios', r.horarios,
                                 'no_horario', public._no_horario(r.horarios),
                                 'aberta_agora', (r.atendendo and public._no_horario(r.horarios))),
    'pendentes', public._pendentes_revenda(r.id),
    'max_pendentes', public._limite_pendentes(r.id));
end $$;


-- >>>>> 20261224005800_imprevisto_e_rota.sql
-- =====================================================================
-- Imprevisto na entrega e fila do entregador
-- 1) "Tive um imprevisto": o entregador (ou o depósito) informa o motivo e quanto
--    tempo a mais vai levar; pode passar a entrega para um colega com vaga.
--    Vale uma vez por pedido. O prazo do cliente cresce esse tempo.
-- 2) O cliente é avisado e escolhe: aguardar, cancelar ou fazer um novo pedido.
-- 3) Fila: as entregas de cada entregador seguem a ordem em que ele as pegou.
--    Quem fica atrás é avisado de que o entregador está terminando outra entrega
--    antes, e de novo quando chegar a vez.
-- =====================================================================

alter table public.pedidos add column if not exists imprevisto_em timestamptz;
alter table public.pedidos add column if not exists imprevisto_motivo text;
alter table public.pedidos add column if not exists imprevisto_min int not null default 0;
alter table public.pedidos add column if not exists imprevisto_transferido boolean not null default false;
alter table public.pedidos add column if not exists imprevisto_resposta text;
alter table public.pedidos add column if not exists imprevisto_resposta_em timestamptz;
alter table public.pedidos add column if not exists fila_avisada int;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'pedidos_imprevisto_motivo_check') then
    alter table public.pedidos add constraint pedidos_imprevisto_motivo_check
      check (imprevisto_motivo is null or imprevisto_motivo in ('veiculo','transito','outro'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'pedidos_imprevisto_resposta_check') then
    alter table public.pedidos add constraint pedidos_imprevisto_resposta_check
      check (imprevisto_resposta is null or imprevisto_resposta in ('aguardar','cancelar','novo_pedido'));
  end if;
end $$;

-- Prazo do pedido, com o tempo a mais do imprevisto
create or replace function public._prazo_pedido(p pedidos)
returns timestamptz language sql immutable as $$
  select p.aceito_em + make_interval(mins => coalesce(p.tempo_prometido_min, 0) + coalesce(p.imprevisto_min, 0))
$$;

-- ---------------------------------------------------------------------
-- Fila do entregador: primeiro a que ele já chegou; depois, na ordem em que pegou
-- ---------------------------------------------------------------------
create or replace function public._rota_entregador(p_membro_id uuid)
returns table (pedido_id uuid, ordem int)
language sql stable security definer set search_path = public as $$
  select p.id, (row_number() over (order by p.chegou_em nulls last,
                                   coalesce(p.entregador_aceitou_em, p.aceito_em), p.aceito_em, p.id))::int
    from pedidos p
   where p_membro_id is not null and p.entregador_membro_id = p_membro_id
     and p.status in ('oferta_escolhida','em_rota')
$$;

-- Quantas entregas o entregador faz antes desta (0 = é a vez dela)
create or replace function public._entregas_antes(p_pedido_id uuid)
returns int language sql stable security definer set search_path = public as $$
  select greatest(coalesce((select r.ordem from public._rota_entregador(p.entregador_membro_id) r where r.pedido_id = p.id), 1) - 1, 0)
    from pedidos p where p.id = p_pedido_id
$$;

-- Avisa os clientes da fila de um entregador quando a vez deles muda
create or replace function public._avisar_fila(p_membro_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r record; v_antes int;
begin
  if p_membro_id is null then return; end if;
  for r in select p.id, p.fila_avisada, p.chegou_em, t.user_id, t.codigo, rt.ordem
             from public._rota_entregador(p_membro_id) rt
             join pedidos p on p.id = rt.pedido_id
             join tags t on t.id = p.tag_id loop
    v_antes := case when r.chegou_em is not null then 0 else r.ordem - 1 end;
    if v_antes > coalesce(r.fila_avisada, 0) then
      perform public._notificar(r.user_id, 'fila', 'Seu pedido está na fila do entregador',
        'O entregador está finalizando ' || case when v_antes = 1 then 'outra entrega' else v_antes || ' entregas' end
          || ' antes da sua. Em seguida ele vai até você.', '/t/' || r.codigo);
    elsif v_antes = 0 and coalesce(r.fila_avisada, 0) > 0 and r.chegou_em is null then
      perform public._notificar(r.user_id, 'fila', 'O entregador está indo até você',
        'Ele terminou a entrega anterior. Tenha o código de entrega em mãos.', '/t/' || r.codigo);
    end if;
    if r.fila_avisada is distinct from v_antes then
      update pedidos set fila_avisada = v_antes where id = r.id;
    end if;
  end loop;
end $$;

create or replace function public._fila_pedido() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._avisar_fila(new.entregador_membro_id);
  if old.entregador_membro_id is not null and old.entregador_membro_id is distinct from new.entregador_membro_id then
    perform public._avisar_fila(old.entregador_membro_id);
  end if;
  -- Saiu da fila (sem entregador ou encerrado): a próxima fila começa a contar do zero
  if (new.entregador_membro_id is null or new.status not in ('oferta_escolhida','em_rota')) and new.fila_avisada is not null then
    update pedidos set fila_avisada = null where id = new.id;
  end if;
  return null;
exception when others then
  raise warning 'aviso da fila falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists fila_pedido on public.pedidos;
create trigger fila_pedido after update of entregador_membro_id, status, chegou_em on public.pedidos
  for each row when (new.entregador_membro_id is not null or old.entregador_membro_id is not null)
  execute function public._fila_pedido();

-- ---------------------------------------------------------------------
-- Imprevisto
-- ---------------------------------------------------------------------
-- Colegas que podem receber a entrega (ativos, com vaga), os mais livres primeiro
create or replace function public._colegas_com_vaga(p_pedido_id uuid)
returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', c.id, 'nome', c.nome, 'entregas', c.n) order by c.n, c.nome), '[]'::json)
    from (select m.id, coalesce(nullif(trim(m.nome), ''), 'Entregador') as nome,
                 (select count(*)::int from pedidos x where x.entregador_membro_id = m.id and x.status in ('oferta_escolhida','em_rota')) as n
            from pedidos p join revenda_membros m on m.revenda_id = p.revenda_id
           where p.id = p_pedido_id and m.ativo and m.papel = 'entregador'
             and m.id is distinct from p.entregador_membro_id
             and not public._entregador_ocupado(m.id, p.id)) c
$$;

create or replace function public.colegas_para_entrega(p_pedido_id uuid)
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro();
  select * into p from pedidos where id = p_pedido_id;
  if not found or p.revenda_id is distinct from m.revenda_id then raise exception 'pedido_inexistente'; end if;
  return public._colegas_com_vaga(p.id);
end $$;

-- p_quem: o membro que informou (nulo = link de entrega)
create or replace function public._informar_imprevisto(p_pedido_id uuid, p_motivo text, p_min int,
                                                       p_transferir_para uuid, p_quem uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  p pedidos; t tags; v_quem revenda_membros; v_ant uuid; v_novo uuid; v_rev text;
  v_txt text := case p_motivo when 'veiculo' then 'O veículo do entregador teve um problema'
                              when 'transito' then 'O entregador ficou preso no trânsito'
                              else 'O entregador teve um imprevisto' end;
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_editavel'; end if;
  if p.imprevisto_em is not null then raise exception 'imprevisto_ja_informado'; end if;
  if coalesce(p_motivo, '') not in ('veiculo','transito','outro') then raise exception 'motivo_invalido'; end if;
  if p_min is null or p_min < 5 or p_min > 60 then raise exception 'tempo_invalido'; end if;
  select * into t from tags where id = p.tag_id;
  select nome into v_rev from revendas where id = p.revenda_id;
  if p_quem is not null then select * into v_quem from revenda_membros where id = p_quem; end if;

  if p_transferir_para is not null then
    if p_transferir_para is not distinct from p.entregador_membro_id or not exists (
         select 1 from revenda_membros where id = p_transferir_para and revenda_id = p.revenda_id and ativo and papel = 'entregador') then
      raise exception 'membro_inexistente';
    end if;
    if public._entregador_ocupado(p_transferir_para, p.id) then raise exception 'entregador_ocupado'; end if;
    -- O link que o anterior tinha deixa de valer
    update pedidos set entregador_membro_id = p_transferir_para, entregador_aceitou_em = null,
                       token_entregador = public._token_hex()
     where id = p.id;
    select user_id into v_novo from revenda_membros where id = p_transferir_para;
    perform public._notificar(v_novo, 'entregador', 'Entrega passada para você',
      'Imprevisto com o colega: ' || public._botijoes(p.itens, p.quantidade) || ' em ' || coalesce(p.bairro, 'bairro não informado')
        || '. Aceite em Entregas.', '/empresa/entregas');
    if p.entregador_membro_id is not null and p.entregador_membro_id is distinct from p_quem then
      select user_id into v_ant from revenda_membros where id = p.entregador_membro_id;
      perform public._notificar(v_ant, 'entregador', 'Entrega passada para outro entregador',
        'A entrega em ' || coalesce(p.bairro, 'bairro não informado') || ' não está mais com você.', '/empresa/entregas');
    end if;
  end if;

  update pedidos set imprevisto_em = now(), imprevisto_motivo = p_motivo, imprevisto_min = p_min,
                     imprevisto_transferido = p_transferir_para is not null
   where id = p.id;
  select * into p from pedidos where id = p.id;

  perform public._notificar(t.user_id, 'imprevisto', 'Imprevisto na sua entrega',
    v_txt || case when p_transferir_para is not null then '. Outro entregador vai levar o seu pedido' else '' end
      || '. Novo prazo: até ' || to_char(public._prazo_pedido(p) at time zone 'America/Sao_Paulo', 'HH24:MI')
      || '. Escolha se vai aguardar, cancelar ou fazer um novo pedido.', '/t/' || t.codigo);

  -- Quem cuida do depósito fica sabendo quando foi o entregador que informou
  if p_quem is null or v_quem.papel = 'entregador' then
    perform public._notificar_revenda(p.revenda_id, array['dono','atendente'], 'imprevisto',
      'Imprevisto na entrega em ' || coalesce(p.bairro, 'bairro não informado'),
      v_txt || ' (+' || p_min || ' min)' || case when p_transferir_para is not null then '. A entrega foi passada para outro entregador.' else '.' end,
      '/empresa/entregas');
  end if;
end $$;

create or replace function public.informar_imprevisto(p_pedido_id uuid, p_motivo text, p_min int, p_transferir_para uuid default null)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; p pedidos;
begin
  m := public._exigir_membro();
  select * into p from pedidos where id = p_pedido_id;
  if not found or p.revenda_id is distinct from m.revenda_id then raise exception 'pedido_inexistente'; end if;
  if m.papel = 'entregador' and p.entregador_membro_id is distinct from m.id then raise exception 'sem_permissao'; end if;
  perform public._informar_imprevisto(p.id, p_motivo, p_min, p_transferir_para, m.id);
  return json_build_object('ok', true);
end $$;

-- Pelo link de entrega. Se passar para um colega, este link deixa de valer.
create or replace function public.informar_imprevisto_link(p_token text, p_motivo text, p_min int, p_transferir_para uuid default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_id uuid := public._pedido_do_link(p_token);
begin
  if v_id is null then raise exception 'pedido_inexistente'; end if;
  perform public._informar_imprevisto(v_id, p_motivo, p_min, p_transferir_para, null);
  return coalesce(public.entrega_por_link(p_token), json_build_object('status', 'transferida'));
end $$;

-- O cliente responde ao imprevisto
create or replace function public.responder_imprevisto(p_pedido_id uuid, p_resposta text)
returns json language plpgsql security definer set search_path = public as $$
declare p pedidos; t tags;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  select * into p from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'pedido_inexistente'; end if;
  select * into t from tags where id = p.tag_id;
  if t.user_id is distinct from auth.uid() then raise exception 'pedido_inexistente'; end if;
  if coalesce(p_resposta, '') not in ('aguardar','cancelar','novo_pedido') then raise exception 'resposta_invalida'; end if;
  if p.imprevisto_em is null or p.imprevisto_resposta is not null then raise exception 'imprevisto_respondido'; end if;
  if p.status not in ('oferta_escolhida','em_rota') then raise exception 'pedido_nao_cancelavel'; end if;

  if p_resposta = 'aguardar' then
    update pedidos set imprevisto_resposta = 'aguardar', imprevisto_resposta_em = now() where id = p.id;
    perform public._notificar_revenda(p.revenda_id, array['dono','atendente'], 'imprevisto',
      'O cliente vai aguardar', 'Entrega em ' || coalesce(p.bairro, 'bairro não informado') || ': o cliente aceitou o novo prazo.', '/empresa/entregas');
    perform public._notificar((select user_id from revenda_membros where id = p.entregador_membro_id and papel = 'entregador'),
      'imprevisto', 'O cliente vai aguardar', 'Entrega em ' || coalesce(p.bairro, 'bairro não informado') || ': o cliente aceitou o novo prazo.', '/empresa/entregas');
  else
    update pedidos set imprevisto_resposta = p_resposta, imprevisto_resposta_em = now(),
                       status = 'cancelado', cancelado_em = now(), cancelado_por = 'cliente',
                       motivo_cancelamento = 'imprevisto'
     where id = p.id;
    update ofertas set status = 'expirada' where pedido_id = p.id and status in ('pendente','aguardando_aceite');
  end if;
  return json_build_object('ok', true, 'itens', p.itens);
end $$;

-- ---------------------------------------------------------------------
-- O prazo com o imprevisto vale no cancelamento por atraso e nas telas
-- ---------------------------------------------------------------------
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
       or (p.status = 'em_rota' and now() > public._prazo_pedido(p) + v_tol)
       or (p.status = 'em_rota' and p.imprevisto_em is not null and p.imprevisto_resposta is null) then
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
  v_prazo  := public._prazo_pedido(p);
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
    -- Fila do entregador: quantas entregas ele faz antes desta
    'entregas_antes', case when v_aberto and p.entregador_membro_id is not null and p.chegou_em is null
                           then public._entregas_antes(p.id) else 0 end,
    'imprevisto', case when p.imprevisto_em is not null then json_build_object(
        'em', p.imprevisto_em, 'motivo', p.imprevisto_motivo, 'min', p.imprevisto_min,
        'transferido', p.imprevisto_transferido, 'resposta', p.imprevisto_resposta) end,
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

drop function if exists public.minhas_entregas();
create function public.minhas_entregas()
returns table (pedido_id uuid, status text, quantidade int, valor numeric, tempo_prometido_min int,
               aceito_em timestamptz, saiu_em timestamptz, prazo_em timestamptz, entregue_em timestamptz,
               endereco text, bairro text, municipio text, lat double precision, lng double precision,
               nome_cliente text, telefone_cliente text, entregador_membro_id uuid, entregador_telefone text,
               entregador_nome text, tentativas_codigo int, travado boolean, cancelado_por text,
               servidor_agora timestamptz, chegou_em timestamptz, token_entregador text, itens jsonb,
               entregador_aceitou_em timestamptz, desconto_volta numeric,
               ordem_rota int, imprevisto_em timestamptz, imprevisto_motivo text, imprevisto_min int,
               imprevisto_resposta text, motivo_cancelamento text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro();
  -- Terminado o pedido, os dados do cliente saem daqui: ele pode já ter outro endereço
  return query
  select p.id, p.status, p.quantidade, p.valor, p.tempo_prometido_min,
         p.aceito_em, p.saiu_em, public._prazo_pedido(p), p.entregue_em,
         case when a.aberto then t.endereco_completo end, coalesce(p.bairro, t.bairro), coalesce(p.municipio, t.municipio),
         case when a.aberto then t.lat end, case when a.aberto then t.lng end,
         case when a.aberto then t.nome_cliente end, case when a.aberto then t.telefone_cliente end, p.entregador_membro_id, e.telefone, coalesce(p.entregador_nome, e.nome),
         p.tentativas_codigo, p.travado_em is not null, p.cancelado_por, now(), p.chegou_em,
         case when p.status in ('oferta_escolhida','em_rota') and m.papel <> 'entregador' then p.token_entregador end,
         p.itens, p.entregador_aceitou_em, p.desconto_volta,
         case when a.aberto and p.entregador_membro_id is not null then
           (select r.ordem from public._rota_entregador(p.entregador_membro_id) r where r.pedido_id = p.id) end,
         p.imprevisto_em, p.imprevisto_motivo, p.imprevisto_min, p.imprevisto_resposta, p.motivo_cancelamento
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select p.status in ('oferta_escolhida','em_rota') as aberto) a
    left join revenda_membros e on e.id = p.entregador_membro_id
   where p.revenda_id = m.revenda_id
     and (p.status in ('oferta_escolhida','em_rota')
          or (p.status in ('entregue','cancelado')
              and coalesce(p.entregue_em, p.cancelado_em) > now() - interval '24 hours'))
     -- Entregador: as dele e as ainda sem entregador (pode pegar)
     and (m.papel <> 'entregador' or p.entregador_membro_id = m.id
          or (p.entregador_membro_id is null and p.status in ('oferta_escolhida','em_rota')))
   order by case when p.status in ('oferta_escolhida','em_rota') then 0 else 1 end, p.aceito_em;
end $$;

create or replace function public.entrega_por_link(p_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare p pedidos; t tags; v_rev text; v_ordem int; v_total int;
begin
  select * into p from pedidos where id = public._pedido_do_link(p_token);
  if not found then return null; end if;
  select nome into v_rev from revendas where id = p.revenda_id;
  if p.status not in ('oferta_escolhida','em_rota') then
    return json_build_object('status', p.status, 'revenda_nome', v_rev);
  end if;
  select * into t from tags where id = p.tag_id;
  if p.entregador_membro_id is not null then
    select max(r.ordem) filter (where r.pedido_id = p.id), count(*) into v_ordem, v_total
      from public._rota_entregador(p.entregador_membro_id) r;
  end if;
  return json_build_object(
    'status', p.status, 'revenda_nome', v_rev, 'quantidade', p.quantidade, 'itens', p.itens, 'valor', p.valor,
    'desconto_volta', p.desconto_volta,
    'nome_cliente', t.nome_cliente, 'telefone_cliente', t.telefone_cliente,
    'endereco', t.endereco_completo, 'lat', t.lat, 'lng', t.lng,
    'prazo_em', public._prazo_pedido(p),
    'saiu_em', p.saiu_em, 'chegou_em', p.chegou_em, 'travado', p.travado_em is not null,
    'ordem_rota', v_ordem, 'total_rota', coalesce(v_total, 0),
    'imprevisto', case when p.imprevisto_em is not null then json_build_object(
        'motivo', p.imprevisto_motivo, 'min', p.imprevisto_min, 'resposta', p.imprevisto_resposta) end,
    'colegas', case when p.imprevisto_em is null then public._colegas_com_vaga(p.id) end,
    'servidor_agora', now());
end $$;

revoke execute on function public._prazo_pedido(pedidos), public._rota_entregador(uuid), public._entregas_antes(uuid),
  public._avisar_fila(uuid), public._fila_pedido(), public._colegas_com_vaga(uuid),
  public._informar_imprevisto(uuid, text, int, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.colegas_para_entrega(uuid), public.informar_imprevisto(uuid, text, int, uuid),
  public.responder_imprevisto(uuid, text), public.minhas_entregas() from public, anon;
grant execute on function public.colegas_para_entrega(uuid), public.informar_imprevisto(uuid, text, int, uuid),
  public.responder_imprevisto(uuid, text), public.minhas_entregas() to authenticated;
grant execute on function public.informar_imprevisto_link(text, text, int, uuid) to anon, authenticated;


-- >>>>> 20261224005900_pagamento_contato_aceite.sql
-- =====================================================================
-- Pagamento, contato do cliente e aceite em 2 minutos
-- 1) O cliente escolhe como vai pagar na entrega: dinheiro (com troco para quanto),
--    Pix, cartão de débito ou de crédito. Fica guardado no endereço (ímã) e vale
--    também para "pedir de novo". Depósito e entregador veem antes de aceitar.
-- 2) Sem código por SMS no primeiro pedido: verificar_celular_cliente ganha o valor
--    'contato' (sugere o celular, opcional, para o entregador ter mais um contato).
--    'sim' volta ao código obrigatório; 'nao' nem sugere.
-- 3) O depósito escolhido passa a ter 2 minutos para aceitar.
-- Os ajustes de configuração rodam uma vez só (o admin pode mudar depois).
-- =====================================================================

create table if not exists public.ajustes_aplicados (
  nome text primary key,
  em   timestamptz not null default now()
);
alter table public.ajustes_aplicados enable row level security;
revoke all on public.ajustes_aplicados from anon, authenticated;

update public.config set descricao = 'Celular do cliente: contato (sugere, opcional, sem código), sim (obrigatório com código por SMS) ou nao (não pede)'
 where chave = 'verificar_celular_cliente';

do $$ begin
  if not exists (select 1 from public.ajustes_aplicados where nome = '20261224_contato_aceite') then
    update public.config set valor = 'contato' where chave = 'verificar_celular_cliente';
    update public.config set valor = '120' where chave = 'prazo_aceite_seg' and valor = '60';
    insert into public.ajustes_aplicados (nome) values ('20261224_contato_aceite');
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Contato do cliente
-- ---------------------------------------------------------------------
create or replace function public._precisa_celular(p_uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case cfg_txt('verificar_celular_cliente', 'contato')
    when 'nao' then false
    -- Código por SMS: só no primeiro pedido de quem nunca recebeu entrega
    when 'sim' then not exists (select 1 from celulares_cliente where user_id = p_uid)
                and not exists (select 1 from pedidos p join tags t on t.id = p.tag_id
                                 where t.user_id = p_uid and p.status = 'entregue')
    -- Contato sugerido: nunca impede o pedido
    else false
  end
$$;

create or replace function public.meu_celular()
returns json language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_tel text;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  select telefone into v_tel from celulares_cliente where user_id = v_uid;
  return json_build_object('precisa', public._precisa_celular(v_uid), 'telefone', v_tel,
                           'codigo', cfg_txt('verificar_celular_cliente', 'contato') = 'sim',
                           -- Sugere o celular (opcional) a quem ainda não informou nenhum
                           'sugerir', cfg_txt('verificar_celular_cliente', 'contato') = 'contato'
                                      and v_tel is null
                                      and not exists (select 1 from tags where user_id = v_uid and telefone_cliente is not null));
end $$;

-- O cliente informa o celular, se quiser (sem código). Com o código por SMS ligado, não vale.
create or replace function public.informar_celular_cliente(p_telefone text)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_tel text;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  if cfg_txt('verificar_celular_cliente', 'contato') = 'sim' then raise exception 'celular_nao_verificado'; end if;
  v_tel := public._normalizar_telefone(p_telefone);
  if v_tel is null or substr(v_tel, 5, 1) <> '9' or length(v_tel) <> 13 then raise exception 'celular_invalido'; end if;
  if exists (select 1 from tags where status = 'bloqueada' and telefone_cliente = v_tel)
     or exists (select 1 from celulares_cliente c join tags t on t.user_id = c.user_id
                 where c.telefone = v_tel and t.status = 'bloqueada') then
    raise exception 'tag_bloqueada';
  end if;
  insert into celulares_cliente (user_id, telefone) values (v_uid, v_tel)
  on conflict (user_id) do update set telefone = excluded.telefone, verificado_em = now();
  -- O depósito escolhido vê este número (só depois que o cliente aceita a oferta dele)
  update tags set telefone_cliente = v_tel where user_id = v_uid and status = 'ativa';
  return json_build_object('ok', true, 'telefone', v_tel);
end $$;

-- ---------------------------------------------------------------------
-- Forma de pagamento
-- ---------------------------------------------------------------------
alter table public.tags add column if not exists pagamento text;
alter table public.tags add column if not exists troco_para numeric(10,2);
alter table public.pedidos add column if not exists pagamento text;
alter table public.pedidos add column if not exists troco_para numeric(10,2);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'tags_pagamento_check') then
    alter table public.tags add constraint tags_pagamento_check check (pagamento is null or pagamento in ('dinheiro','pix','debito','credito'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'pedidos_pagamento_check') then
    alter table public.pedidos add constraint pedidos_pagamento_check check (pagamento is null or pagamento in ('dinheiro','pix','debito','credito'));
  end if;
end $$;

-- O cliente escolhe ao enviar o pedido; vale para os próximos até mudar.
-- O pedido que acabou de sair (ainda esperando a escolha do depósito) também muda.
create or replace function public.definir_pagamento(p_codigo text, p_pagamento text, p_troco numeric default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); t tags;
begin
  if v_uid is null then raise exception 'nao_autenticado'; end if;
  if coalesce(p_pagamento, '') not in ('dinheiro','pix','debito','credito') then raise exception 'pagamento_invalido'; end if;
  if p_troco is not null and (p_pagamento <> 'dinheiro' or p_troco <= 0 or p_troco > 10000) then raise exception 'troco_invalido'; end if;
  select * into t from tags where codigo = upper(trim(p_codigo)) and user_id = v_uid;
  if not found then raise exception 'tag_inexistente'; end if;
  update tags set pagamento = p_pagamento, troco_para = case when p_pagamento = 'dinheiro' then p_troco end where id = t.id;
  update pedidos set pagamento = p_pagamento, troco_para = case when p_pagamento = 'dinheiro' then p_troco end
   where tag_id = t.id and status = 'aguardando_ofertas';
  return json_build_object('ok', true);
end $$;

-- Última forma de pagamento deste aparelho (para já vir marcada)
create or replace function public.meu_pagamento()
returns json language sql stable security definer set search_path = public as $$
  select coalesce((select json_build_object('pagamento', t.pagamento, 'troco_para', t.troco_para)
                     from tags t where t.user_id = auth.uid() and t.pagamento is not null
                    order by t.ativada_em desc nulls last limit 1), '{}'::json)
$$;

-- Cada pedido leva a forma de pagamento escolhida no endereço
create or replace function public._pedido_pagamento() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.pagamento is null then
    select pagamento, troco_para into new.pagamento, new.troco_para from tags where id = new.tag_id;
  end if;
  return new;
end $$;

drop trigger if exists pedido_pagamento on public.pedidos;
create trigger pedido_pagamento before insert on public.pedidos
  for each row execute function public._pedido_pagamento();

-- Telas com a forma de pagamento
drop function if exists public.pedidos_para_aceitar();
create function public.pedidos_para_aceitar()
returns table (pedido_id uuid, oferta_id uuid, bairro text, municipio text, distancia_km numeric, quantidade int, itens jsonb,
               valor numeric, tempo_de_min int, tempo_ate_min int, aceite_ate timestamptz, segundos_restantes int,
               servidor_agora timestamptz, pode_aceitar boolean, motivo text, desconto_volta numeric,
               pagamento text, troco_para numeric)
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
         not v_ocupado, case when v_ocupado then 'entrega_em_andamento' end, o.desconto_volta,
         p.pagamento, p.troco_para
    from ofertas o
    join pedidos p on p.id = o.pedido_id
   where o.revenda_id = m.revenda_id and o.status = 'aguardando_aceite' and p.status = 'aguardando_ofertas'
   order by o.aceite_ate;
end $$;

drop function if exists public.minhas_entregas();
create function public.minhas_entregas()
returns table (pedido_id uuid, status text, quantidade int, valor numeric, tempo_prometido_min int,
               aceito_em timestamptz, saiu_em timestamptz, prazo_em timestamptz, entregue_em timestamptz,
               endereco text, bairro text, municipio text, lat double precision, lng double precision,
               nome_cliente text, telefone_cliente text, entregador_membro_id uuid, entregador_telefone text,
               entregador_nome text, tentativas_codigo int, travado boolean, cancelado_por text,
               servidor_agora timestamptz, chegou_em timestamptz, token_entregador text, itens jsonb,
               entregador_aceitou_em timestamptz, desconto_volta numeric,
               ordem_rota int, imprevisto_em timestamptz, imprevisto_motivo text, imprevisto_min int,
               imprevisto_resposta text, motivo_cancelamento text,
               pagamento text, troco_para numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro();
  -- Terminado o pedido, os dados do cliente saem daqui: ele pode já ter outro endereço
  return query
  select p.id, p.status, p.quantidade, p.valor, p.tempo_prometido_min,
         p.aceito_em, p.saiu_em, public._prazo_pedido(p), p.entregue_em,
         case when a.aberto then t.endereco_completo end, coalesce(p.bairro, t.bairro), coalesce(p.municipio, t.municipio),
         case when a.aberto then t.lat end, case when a.aberto then t.lng end,
         case when a.aberto then t.nome_cliente end, case when a.aberto then t.telefone_cliente end, p.entregador_membro_id, e.telefone, coalesce(p.entregador_nome, e.nome),
         p.tentativas_codigo, p.travado_em is not null, p.cancelado_por, now(), p.chegou_em,
         case when p.status in ('oferta_escolhida','em_rota') and m.papel <> 'entregador' then p.token_entregador end,
         p.itens, p.entregador_aceitou_em, p.desconto_volta,
         case when a.aberto and p.entregador_membro_id is not null then
           (select r.ordem from public._rota_entregador(p.entregador_membro_id) r where r.pedido_id = p.id) end,
         p.imprevisto_em, p.imprevisto_motivo, p.imprevisto_min, p.imprevisto_resposta, p.motivo_cancelamento, p.pagamento, p.troco_para
    from pedidos p
    join tags t on t.id = p.tag_id
    cross join lateral (select p.status in ('oferta_escolhida','em_rota') as aberto) a
    left join revenda_membros e on e.id = p.entregador_membro_id
   where p.revenda_id = m.revenda_id
     and (p.status in ('oferta_escolhida','em_rota')
          or (p.status in ('entregue','cancelado')
              and coalesce(p.entregue_em, p.cancelado_em) > now() - interval '24 hours'))
     -- Entregador: as dele e as ainda sem entregador (pode pegar)
     and (m.papel <> 'entregador' or p.entregador_membro_id = m.id
          or (p.entregador_membro_id is null and p.status in ('oferta_escolhida','em_rota')))
   order by case when p.status in ('oferta_escolhida','em_rota') then 0 else 1 end, p.aceito_em;
end $$;

create or replace function public.entrega_por_link(p_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare p pedidos; t tags; v_rev text; v_ordem int; v_total int;
begin
  select * into p from pedidos where id = public._pedido_do_link(p_token);
  if not found then return null; end if;
  select nome into v_rev from revendas where id = p.revenda_id;
  if p.status not in ('oferta_escolhida','em_rota') then
    return json_build_object('status', p.status, 'revenda_nome', v_rev);
  end if;
  select * into t from tags where id = p.tag_id;
  if p.entregador_membro_id is not null then
    select max(r.ordem) filter (where r.pedido_id = p.id), count(*) into v_ordem, v_total
      from public._rota_entregador(p.entregador_membro_id) r;
  end if;
  return json_build_object(
    'status', p.status, 'revenda_nome', v_rev, 'quantidade', p.quantidade, 'itens', p.itens, 'valor', p.valor,
    'desconto_volta', p.desconto_volta, 'pagamento', p.pagamento, 'troco_para', p.troco_para,
    'nome_cliente', t.nome_cliente, 'telefone_cliente', t.telefone_cliente,
    'endereco', t.endereco_completo, 'lat', t.lat, 'lng', t.lng,
    'prazo_em', public._prazo_pedido(p),
    'saiu_em', p.saiu_em, 'chegou_em', p.chegou_em, 'travado', p.travado_em is not null,
    'ordem_rota', v_ordem, 'total_rota', coalesce(v_total, 0),
    'imprevisto', case when p.imprevisto_em is not null then json_build_object(
        'motivo', p.imprevisto_motivo, 'min', p.imprevisto_min, 'resposta', p.imprevisto_resposta) end,
    'colegas', case when p.imprevisto_em is null then public._colegas_com_vaga(p.id) end,
    'servidor_agora', now());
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
  v_prazo  := public._prazo_pedido(p);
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
    'pagamento', p.pagamento,
    'troco_para', p.troco_para,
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
    -- Fila do entregador: quantas entregas ele faz antes desta
    'entregas_antes', case when v_aberto and p.entregador_membro_id is not null and p.chegou_em is null
                           then public._entregas_antes(p.id) else 0 end,
    'imprevisto', case when p.imprevisto_em is not null then json_build_object(
        'em', p.imprevisto_em, 'motivo', p.imprevisto_motivo, 'min', p.imprevisto_min,
        'transferido', p.imprevisto_transferido, 'resposta', p.imprevisto_resposta) end,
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

revoke execute on function public._pedido_pagamento() from public, anon, authenticated;
revoke execute on function public.definir_pagamento(text, text, numeric), public.informar_celular_cliente(text), public.meu_pagamento(),
  public.pedidos_para_aceitar(), public.minhas_entregas() from public, anon;
grant execute on function public.definir_pagamento(text, text, numeric), public.informar_celular_cliente(text), public.meu_pagamento(),
  public.pedidos_para_aceitar(), public.minhas_entregas() to authenticated;


-- >>>>> 20261224006000_completar_opcoes.sql
-- =====================================================================
-- Nova busca completa as opções do cliente
-- Enquanto o cliente tem menos de 3 opções (e não escolheu nenhuma), o app procura
-- de novo a cada minuto. As opções que ele já vê continuam. Se aparecer depósito
-- novo, ele entra até completar as 3. Se houver mais candidatos que vagas, os novos
-- e os que já estavam disputam as vagas pelo menor preço e, no empate, pela menor
-- distância. O cartão "Entregou da última vez" não entra na conta e não sai.
-- O depósito que não aceitou a tempo (ou estava lotado) pode voltar nas próximas
-- rodadas, se ainda estiver no raio e puder atender. Quem recusou não volta.
-- A opção que não foi aceita fica guardada (histórico e taxa de aceite); a nova é outra linha.
-- =====================================================================

-- Um depósito tem no máximo uma opção ativa por pedido; as "não aceita" ficam no histórico
alter table public.ofertas drop constraint if exists ofertas_pedido_id_revenda_id_key;
create unique index if not exists ofertas_ativa_por_revenda on public.ofertas (pedido_id, revenda_id) where status <> 'nao_aceita';

create or replace function public._gerar_ofertas(p_pedido_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_lat double precision;
  v_lng double precision;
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
  v_ultimo uuid;
  v_fieis uuid[];
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return 0; end if;
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'aguardando_aceite') then return 0; end if;
  select coalesce(p.lat, t.lat), coalesce(p.lng, t.lng) into v_lat, v_lng from tags t where t.id = p.tag_id;

  -- As opções antigas que ninguém escolheu saem; as novas são calculadas de novo
  delete from ofertas where pedido_id = p.id and status = 'pendente';

  -- O depósito que fez a última entrega a este cliente (se ele não pediu para não mostrar)
  v_ultimo := public._ultimo_deposito_do_cliente(p.id);
  -- Depósitos de que o cliente já comprou (para o desconto de cliente fiel)
  v_fieis := public._depositos_do_cliente(p.id);

  with perto as materialized (
    select r.id, r.regiao, r.precos, r.tipos_botijao, r.horarios, d.km
      from revendas r
      cross join lateral (select public.distancia_km(r.lat, r.lng, v_lat, v_lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and abs(r.lat - v_lat) <= r.raio_km / 111.0
       and d.km <= r.raio_km
       -- Quem já está nas opções fica de fora; quem não aceitou volta se puder atender (menos quem recusou)
       and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.revenda_id = r.id
                         and not (o.status = 'nao_aceita' and coalesce(o.motivo, '') <> 'recusou'))
     order by (r.id = v_ultimo) desc, d.km
     limit 40
  ), base as (
    select a.id, a.km, public._preco_pedido(a.precos, p.itens) as cheio,
           case when a.id = any (v_fieis) then public._desconto_pedido(a.precos, p.itens) else 0 end as desconto,
           public._tempo_previsto(a.id, a.regiao, a.km::numeric) as minutos,
           public._taxa_aceite(a.id) as taxa, random() as sorte
      from perto a
     where public._vende_tudo(a.tipos_botijao, p.itens) and public._no_horario(a.horarios)
       and public._preco_pedido(a.precos, p.itens) is not null
       and public._pendentes_revenda(a.id) < public._limite_pendentes(a.id)
  ), aptos as (
    -- O desconto nunca deixa o pedido de graça
    select b.*, least(b.desconto, b.cheio - 0.01) as desc_ok, b.cheio - least(b.desconto, b.cheio - 0.01) as valor from base b
  )
  select jsonb_object_agg(id, jsonb_build_object('km', round(km::numeric, 1), 'valor', valor, 'cheio', cheio,
                                                 'desconto', desc_ok, 'minutos', minutos)),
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

  -- O da última entrega entra sempre que puder atender: com o selo, num cartão a mais se não estiver entre as opções
  if v_ultimo is not null and v_dados ? v_ultimo::text then
    if v_ultimo = any (v_slots) then
      v_selos := jsonb_set(v_selos, array[v_ultimo::text], coalesce(v_selos -> v_ultimo::text, '[]'::jsonb) || '"ultimo_entregou"'::jsonb);
    else
      v_selos := jsonb_set(v_selos, array[v_ultimo::text], '["ultimo_entregou"]'::jsonb);
      v_slots := v_slots || v_ultimo;
    end if;
  end if;

  foreach v_id in array v_slots loop
    c := v_dados -> v_id::text;
    v_faixa := public._faixa_tempo((c ->> 'minutos')::numeric);
    insert into ofertas (pedido_id, revenda_id, valor, valor_cheio, desconto_volta, tempo_estimado_min, tempo_de_min, km, selos)
    values (p.id, v_id, (c ->> 'valor')::numeric, (c ->> 'cheio')::numeric, (c ->> 'desconto')::numeric,
            v_faixa[2], v_faixa[1], (c ->> 'km')::numeric,
            array(select jsonb_array_elements_text(coalesce(v_selos -> v_id::text, '[]'::jsonb))));
  end loop;
  return cardinality(v_slots);
end $$;

-- Selos das opções em aberto, recalculados entre as que ficaram
create or replace function public._selos_ofertas(p_pedido_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_barato uuid; v_perto uuid; v_rapido uuid;
begin
  select id into v_barato from ofertas where pedido_id = p_pedido_id and status = 'pendente' order by valor, km nulls last limit 1;
  select id into v_perto from ofertas where pedido_id = p_pedido_id and status = 'pendente' order by km nulls last, valor limit 1;
  select id into v_rapido from ofertas where pedido_id = p_pedido_id and status = 'pendente' order by tempo_estimado_min, valor, km nulls last limit 1;
  update ofertas o
     set selos = array_remove(array[
                   case when 'ultimo_entregou' = any (coalesce(o.selos, '{}')) then 'ultimo_entregou' end,
                   case when o.id = v_barato then 'mais_barato' end,
                   case when o.id = v_perto then 'mais_perto' end,
                   case when o.id = v_rapido then 'mais_rapido' end], null)
   where o.pedido_id = p_pedido_id and o.status = 'pendente';
end $$;

create or replace function public._completar_ofertas(p_pedido_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  p pedidos;
  v_lat double precision;
  v_lng double precision;
  v_n int := least(greatest(cfg_num('ofertas_por_vez', 3)::int, 1), 5);
  v_tem int;
  v_fieis uuid[];
  v_top uuid[];
  v_novos int := 0;
  c record;
  v_faixa int[];
begin
  select * into p from pedidos where id = p_pedido_id for update;
  if not found or p.status <> 'aguardando_ofertas' then return 0; end if;
  if exists (select 1 from ofertas where pedido_id = p.id and status = 'aguardando_aceite') then return 0; end if;
  select count(*) into v_tem from ofertas
   where pedido_id = p.id and status = 'pendente' and not ('ultimo_entregou' = any (coalesce(selos, '{}')));
  -- Sem nenhuma opção, a busca normal monta tudo; com as vagas cheias, nada muda
  if v_tem = 0 or v_tem >= v_n then return 0; end if;
  select coalesce(p.lat, t.lat), coalesce(p.lng, t.lng) into v_lat, v_lng from tags t where t.id = p.tag_id;
  v_fieis := public._depositos_do_cliente(p.id);

  create temp table if not exists _cand (revenda_id uuid, km numeric, valor numeric, cheio numeric, desconto numeric, minutos numeric, novo boolean) on commit drop;
  truncate _cand;

  -- Depósitos que ainda não apareceram para este pedido (os mesmos critérios da busca normal)
  insert into _cand
  with perto as materialized (
    select r.id, r.regiao, r.precos, r.tipos_botijao, r.horarios, d.km
      from revendas r
      cross join lateral (select public.distancia_km(r.lat, r.lng, v_lat, v_lng) as km) d
     where r.ativa and not r.bloqueada_financeiro and r.atendendo
       and abs(r.lat - v_lat) <= r.raio_km / 111.0
       and d.km <= r.raio_km
       and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.revenda_id = r.id
                         and not (o.status = 'nao_aceita' and coalesce(o.motivo, '') <> 'recusou'))
     order by d.km
     limit 40
  ), base as (
    select a.id, a.km, public._preco_pedido(a.precos, p.itens) as cheio,
           case when a.id = any (v_fieis) then public._desconto_pedido(a.precos, p.itens) else 0 end as desconto,
           public._tempo_previsto(a.id, a.regiao, a.km::numeric) as minutos
      from perto a
     where public._vende_tudo(a.tipos_botijao, p.itens) and public._no_horario(a.horarios)
       and public._preco_pedido(a.precos, p.itens) is not null
       and public._pendentes_revenda(a.id) < public._limite_pendentes(a.id)
  )
  select b.id, round(b.km::numeric, 1), b.cheio - least(b.desconto, b.cheio - 0.01), b.cheio, least(b.desconto, b.cheio - 0.01), b.minutos, true
    from base b;

  if not exists (select 1 from _cand) then return 0; end if;

  -- As que o cliente já vê disputam junto
  insert into _cand
  select o.revenda_id, o.km, o.valor, o.valor_cheio, o.desconto_volta, null, false
    from ofertas o
   where o.pedido_id = p.id and o.status = 'pendente' and not ('ultimo_entregou' = any (coalesce(o.selos, '{}')));

  select array_agg(revenda_id) into v_top
    from (select revenda_id from _cand order by valor, km nulls last, novo limit v_n) x;

  -- Quem perdeu a vaga sai das opções (só acontece quando há mais candidatos que vagas)
  delete from ofertas
   where pedido_id = p.id and status = 'pendente'
     and not ('ultimo_entregou' = any (coalesce(selos, '{}')))
     and not (revenda_id = any (v_top));

  for c in select * from _cand where novo and revenda_id = any (v_top) loop
    v_faixa := public._faixa_tempo(c.minutos);
    insert into ofertas (pedido_id, revenda_id, valor, valor_cheio, desconto_volta, tempo_estimado_min, tempo_de_min, km, selos)
    values (p.id, c.revenda_id, c.valor, c.cheio, c.desconto, v_faixa[2], v_faixa[1], c.km, '{}');
    v_novos := v_novos + 1;
  end loop;

  perform public._selos_ofertas(p.id);
  return v_novos;
end $$;

-- O cron de minuto em minuto também completa as opções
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
  -- Com menos opções que as vagas: procura depósitos novos para completar
  for r in select p.id from pedidos p
            where p.status = 'aguardando_ofertas'
              and exists (select 1 from ofertas o where o.pedido_id = p.id and o.status = 'pendente')
              and not exists (select 1 from ofertas o where o.pedido_id = p.id and o.status = 'aguardando_aceite') loop
    perform public._completar_ofertas(r.id);
  end loop;
  for r in select id from pedidos where status = 'aguardando_ofertas' and ofertas_ate < now() loop
    if public._expirar_pedido(r.id) then n := n + 1; end if;
  end loop;
  delete from notificacoes where tipo in ('pedido_novo','pedido_para_aceitar') and criado_em < now() - interval '30 minutes';
  return n;
end $$;

revoke execute on function public._gerar_ofertas(uuid), public._selos_ofertas(uuid), public._completar_ofertas(uuid), public._expirar_pedidos()
  from public, anon, authenticated;


-- >>>>> 20261224006100_acesso_suporte.sql
-- =====================================================================
-- Acesso de suporte
-- O dono do depósito libera o suporte do Butigás por um tempo (1, 4 ou 24 horas).
-- O admin entra no painel do depósito como o membro "Suporte Butigás" (papel de dono),
-- sem senha do dono. O acesso termina sozinho no prazo, ou antes, se o dono encerrar
-- ou o admin sair. Tudo o que o suporte muda fica registrado e o dono vê o registro.
-- O suporte não recebe as notificações do depósito.
-- =====================================================================

create table if not exists public.suporte_autorizacoes (
  id             uuid primary key default gen_random_uuid(),
  revenda_id     uuid not null references public.revendas(id) on delete cascade,
  autorizado_por uuid references auth.users(id) on delete set null,
  criada_em      timestamptz not null default now(),
  expira_em      timestamptz not null,
  encerrada_em   timestamptz,
  usada_em       timestamptz,
  admin_user     uuid references auth.users(id) on delete set null
);
create index if not exists suporte_autorizacoes_revenda_idx on public.suporte_autorizacoes (revenda_id, criada_em desc);

create table if not exists public.suporte_registros (
  id             uuid primary key default gen_random_uuid(),
  autorizacao_id uuid references public.suporte_autorizacoes(id) on delete set null,
  revenda_id     uuid not null references public.revendas(id) on delete cascade,
  admin_user     uuid references auth.users(id) on delete set null,
  acao           text not null,
  tabela         text,
  registro_id    uuid,
  mudancas       jsonb,
  criado_em      timestamptz not null default now()
);
create index if not exists suporte_registros_revenda_idx on public.suporte_registros (revenda_id, criado_em desc);

alter table public.suporte_autorizacoes enable row level security;
alter table public.suporte_registros enable row level security;
revoke all on public.suporte_autorizacoes, public.suporte_registros from anon, authenticated;

-- Membro de suporte: vale até suporte_ate
alter table public.revenda_membros add column if not exists suporte_ate timestamptz;
alter table public.revenda_membros add column if not exists suporte_autorizacao_id uuid;
alter table public.revenda_membros drop constraint if exists revenda_membros_acesso_check;
alter table public.revenda_membros add constraint revenda_membros_acesso_check
  check (telefone is not null or link_token is not null or suporte_ate is not null);

-- O membro de suporte só vale dentro do prazo
create or replace function public._membro_atual()
returns public.revenda_membros language sql stable security definer set search_path = public as $$
  select m.*
    from revenda_membros m
    join revendas r on r.id = m.revenda_id
   where m.user_id = auth.uid() and m.ativo and r.ativa
     and (m.suporte_ate is null or m.suporte_ate > now())
   limit 1
$$;

-- As notificações do depósito não vão para o suporte
create or replace function public._notificar_revenda(p_revenda uuid, p_papeis text[], p_tipo text,
                                                     p_titulo text, p_corpo text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into notificacoes (user_id, tipo, titulo, corpo, link)
  select m.user_id, p_tipo, p_titulo, p_corpo, p_link
    from revenda_membros m
   where m.revenda_id = p_revenda and m.ativo and m.papel = any (p_papeis) and m.suporte_ate is null
$$;

-- ---------------------------------------------------------------------
-- Dono: liberar, encerrar e ver o registro
-- ---------------------------------------------------------------------
create or replace function public._fechar_suporte(p_revenda_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update suporte_autorizacoes set encerrada_em = now()
   where revenda_id = p_revenda_id and encerrada_em is null and expira_em > now();
  update revenda_membros set ativo = false, excluido_em = now(), suporte_ate = least(suporte_ate, now())
   where revenda_id = p_revenda_id and suporte_ate is not null and excluido_em is null;
end $$;

create or replace function public.permitir_suporte(p_horas int)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_rev text; a suporte_autorizacoes;
begin
  m := public._exigir_membro(array['dono']);
  if m.suporte_ate is not null then raise exception 'sem_permissao'; end if;
  if p_horas is null or p_horas not in (1, 4, 24) then raise exception 'horas_invalidas'; end if;
  perform public._fechar_suporte(m.revenda_id);
  insert into suporte_autorizacoes (revenda_id, autorizado_por, expira_em)
  values (m.revenda_id, m.user_id, now() + make_interval(hours => p_horas))
  returning * into a;
  select nome into v_rev from revendas where id = m.revenda_id;
  perform public._notificar_admins('suporte', 'Suporte liberado: ' || coalesce(v_rev, 'depósito'),
    'O dono liberou o acesso de suporte até ' || to_char(a.expira_em at time zone 'America/Sao_Paulo', 'HH24:MI') || '.', '/admin/suporte');
  return json_build_object('ok', true, 'expira_em', a.expira_em);
end $$;

create or replace function public.encerrar_suporte()
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if m.suporte_ate is not null then raise exception 'sem_permissao'; end if;
  perform public._fechar_suporte(m.revenda_id);
  insert into suporte_registros (revenda_id, acao) values (m.revenda_id, 'encerrado_pelo_dono');
  return json_build_object('ok', true);
end $$;

-- Tela do dono: o acesso liberado agora e o registro dos últimos 30 dias
create or replace function public.suporte_do_deposito()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; a suporte_autorizacoes;
begin
  m := public._exigir_membro(array['dono']);
  select * into a from suporte_autorizacoes
   where revenda_id = m.revenda_id and encerrada_em is null and expira_em > now()
   order by criada_em desc limit 1;
  return json_build_object(
    'eu_sou_suporte', m.suporte_ate is not null,
    'ativo', case when a.id is not null then json_build_object('expira_em', a.expira_em, 'usada_em', a.usada_em) end,
    'registros', coalesce((select json_agg(json_build_object('acao', r.acao, 'tabela', r.tabela, 'mudancas', r.mudancas, 'em', r.criado_em) order by r.criado_em desc)
                             from (select * from suporte_registros where revenda_id = m.revenda_id and criado_em > now() - interval '30 days'
                                    order by criado_em desc limit 50) r), '[]'::json),
    'servidor_agora', now());
end $$;

-- ---------------------------------------------------------------------
-- Admin: ver quem liberou, entrar e sair
-- ---------------------------------------------------------------------
create or replace function public.admin_suporte_liberado()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return coalesce((select json_agg(json_build_object(
      'revenda_id', a.revenda_id, 'revenda_nome', r.nome, 'municipio', r.municipio, 'expira_em', a.expira_em,
      'criada_em', a.criada_em, 'usada_em', a.usada_em,
      'estou_dentro', exists (select 1 from revenda_membros m where m.user_id = auth.uid() and m.revenda_id = a.revenda_id
                                and m.ativo and m.suporte_ate > now()))
      order by a.criada_em desc)
    from suporte_autorizacoes a join revendas r on r.id = a.revenda_id
   where a.encerrada_em is null and a.expira_em > now()), '[]'::json);
end $$;

create or replace function public.admin_entrar_suporte(p_revenda_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); a suporte_autorizacoes; v_ant revenda_membros; v_rev text;
begin
  perform public._exigir_admin();
  select * into a from suporte_autorizacoes
   where revenda_id = p_revenda_id and encerrada_em is null and expira_em > now()
   order by criada_em desc limit 1 for update;
  if not found then raise exception 'suporte_nao_liberado'; end if;
  select * into v_ant from revenda_membros where user_id = v_uid;
  -- A conta do admin não pode ser membro de verdade de um depósito
  if found and v_ant.suporte_ate is null and v_ant.excluido_em is null then raise exception 'admin_e_membro'; end if;
  -- Saindo de outro depósito, o acesso de lá termina
  if found and v_ant.revenda_id <> p_revenda_id and v_ant.ativo and v_ant.suporte_ate > now() then
    insert into suporte_registros (autorizacao_id, revenda_id, admin_user, acao) values (v_ant.suporte_autorizacao_id, v_ant.revenda_id, v_uid, 'saiu');
  end if;
  insert into revenda_membros (revenda_id, user_id, telefone, papel, nome, ativo, suporte_ate, suporte_autorizacao_id)
  values (p_revenda_id, v_uid, null, 'dono', 'Suporte Butigás', true, a.expira_em, a.id)
  on conflict (user_id) do update
     set revenda_id = excluded.revenda_id, telefone = null, link_token = null, papel = 'dono', nome = 'Suporte Butigás',
         ativo = true, excluido_em = null, suporte_ate = excluded.suporte_ate, suporte_autorizacao_id = excluded.suporte_autorizacao_id;
  update suporte_autorizacoes set usada_em = coalesce(usada_em, now()), admin_user = v_uid where id = a.id;
  insert into suporte_registros (autorizacao_id, revenda_id, admin_user, acao) values (a.id, p_revenda_id, v_uid, 'entrou');
  select nome into v_rev from revendas where id = p_revenda_id;
  perform public._notificar_revenda(p_revenda_id, array['dono'], 'suporte', 'O suporte do Butigás entrou no seu painel',
    'O acesso vale até ' || to_char(a.expira_em at time zone 'America/Sao_Paulo', 'HH24:MI') || '. Você vê o que for feito no menu Suporte.', '/empresa/suporte');
  return json_build_object('ok', true, 'revenda_nome', v_rev, 'expira_em', a.expira_em);
end $$;

create or replace function public.admin_sair_suporte()
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_m revenda_membros;
begin
  perform public._exigir_admin();
  select * into v_m from revenda_membros where user_id = v_uid and suporte_ate is not null and excluido_em is null;
  if found then
    update revenda_membros set ativo = false, excluido_em = now(), suporte_ate = least(suporte_ate, now()) where id = v_m.id;
    insert into suporte_registros (autorizacao_id, revenda_id, admin_user, acao) values (v_m.suporte_autorizacao_id, v_m.revenda_id, v_uid, 'saiu');
  end if;
  return json_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- Registro do que o suporte muda (depósito, membros, pedidos, opções)
-- ---------------------------------------------------------------------
create or replace function public._registrar_suporte() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_m revenda_membros; v_novo jsonb; v_velho jsonb; v_mud jsonb;
begin
  if auth.uid() is null then return null; end if;
  select * into v_m from revenda_membros where user_id = auth.uid() and ativo and suporte_ate > now();
  if not found then return null; end if;
  v_novo := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  v_velho := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  -- A própria entrada do suporte não conta
  if tg_table_name = 'revenda_membros' and coalesce(v_novo ->> 'id', v_velho ->> 'id') = v_m.id::text then return null; end if;
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, v) into v_mud from jsonb_each(v_novo) e(k, v) where v_velho -> k is distinct from v;
    if v_mud is null then return null; end if;
  else
    v_mud := coalesce(v_novo, v_velho);
  end if;
  insert into suporte_registros (autorizacao_id, revenda_id, admin_user, acao, tabela, registro_id, mudancas)
  values (v_m.suporte_autorizacao_id, v_m.revenda_id, auth.uid(), lower(tg_op), tg_table_name,
          (coalesce(v_novo, v_velho) ->> 'id')::uuid, v_mud);
  return null;
exception when others then
  raise warning 'registro do suporte falhou: %', sqlerrm;
  return null;
end $$;

drop trigger if exists registrar_suporte on public.revendas;
create trigger registrar_suporte after update on public.revendas for each row execute function public._registrar_suporte();
drop trigger if exists registrar_suporte on public.revenda_membros;
create trigger registrar_suporte after insert or update or delete on public.revenda_membros for each row execute function public._registrar_suporte();
drop trigger if exists registrar_suporte on public.pedidos;
create trigger registrar_suporte after update on public.pedidos for each row execute function public._registrar_suporte();
drop trigger if exists registrar_suporte on public.ofertas;
create trigger registrar_suporte after update on public.ofertas for each row execute function public._registrar_suporte();

-- O perfil do painel diz quando é o suporte que está dentro

-- O suporte não aparece como membro: o dono o vê na tela Suporte do painel
create or replace function public.membros_da_revenda()
returns table (id uuid, telefone text, nome text, papel text, ativo boolean, criado_em timestamptz,
               ultimo_acesso timestamptz, sou_eu boolean, por_link boolean, link_token text)
language plpgsql stable security definer set search_path = public as $f$
#variable_conflict use_column
declare m revenda_membros;
begin
  m := public._exigir_membro(array['dono','atendente']);
  return query
    select mb.id, mb.telefone, mb.nome, mb.papel, mb.ativo, mb.criado_em,
           (select max(a.ultimo_acesso_em) from acessos a where a.user_id = mb.user_id),
           mb.id = m.id, mb.link_token is not null,
           case when m.papel = 'dono' then mb.link_token end
      from revenda_membros mb
     where mb.revenda_id = m.revenda_id and mb.excluido_em is null and mb.suporte_ate is null
       and (m.papel = 'dono' or mb.ativo)
     order by mb.ativo desc, mb.papel, mb.criado_em;
end $f$;

create or replace function public.meu_perfil_empresa()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; r revendas;
begin
  select * into m from public._membro_atual();
  if m.id is null then return null; end if;
  select * into r from revendas where id = m.revenda_id;
  return json_build_object(
    'membro_id', m.id, 'papel', m.papel, 'telefone', m.telefone, 'nome', m.nome,
    'suporte_ate', m.suporte_ate,
    'revenda', json_build_object('id', r.id, 'nome', r.nome, 'telefone_principal', r.telefone_principal, 'regiao', r.regiao, 'endereco', r.endereco, 'municipio', r.municipio, 'raio_km', r.raio_km, 'lat', r.lat, 'lng', r.lng,
                                 'bloqueada_financeiro', r.bloqueada_financeiro,
                                 'tipos_botijao', r.tipos_botijao, 'precos', r.precos,
                                 'cnpj', r.cnpj, 'registro_anp', r.registro_anp,
                                 'documentos_ok', public._documentos_completos(r.cnpj, r.registro_anp, r.tipos_botijao),
                                 'anp_obrigatorio', not public._so_agua_tipos(r.tipos_botijao),
                                 'documentos_ate', r.documentos_ate,
                                 'atendendo', r.atendendo, 'horarios', r.horarios,
                                 'no_horario', public._no_horario(r.horarios),
                                 'aberta_agora', (r.atendendo and public._no_horario(r.horarios))),
    'pendentes', public._pendentes_revenda(r.id),
    'max_pendentes', public._limite_pendentes(r.id));
end $$;

revoke execute on function public._fechar_suporte(uuid), public._registrar_suporte() from public, anon, authenticated;
revoke execute on function public.permitir_suporte(int), public.encerrar_suporte(), public.suporte_do_deposito(),
  public.admin_suporte_liberado(), public.admin_entrar_suporte(uuid), public.admin_sair_suporte() from public, anon;
grant execute on function public.permitir_suporte(int), public.encerrar_suporte(), public.suporte_do_deposito(),
  public.admin_suporte_liberado(), public.admin_entrar_suporte(uuid), public.admin_sair_suporte() to authenticated;


-- >>>>> 20261226006200_permissoes_perfis.sql
-- =====================================================================
-- Butigás · 62 · Permissões dos perfis
--   * O suporte ajuda em tudo no painel, menos excluir o depósito.
--   * Recusar um pedido vale para o depósito inteiro: só o dono e o atendente.
--   * Pedido novo avisa o dono e os atendentes junto com os entregadores livres.
-- =====================================================================

create or replace function public.excluir_meu_deposito(p_confirmacao text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; r revendas; v_hist boolean;
begin
  m := public._exigir_membro(array['dono']);
  if m.suporte_ate is not null then raise exception 'suporte_nao_exclui'; end if;
  -- O dono precisa escrever a frase (maiúsculas ou minúsculas, com ou sem acento)
  if upper(translate(trim(coalesce(p_confirmacao, '')), 'óÓ', 'oO')) <> 'EXCLUIR MEU DEPOSITO' then
    raise exception 'confirmacao_exclusao';
  end if;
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

create or replace function public.recusar_pedido(p_pedido_id uuid)
returns json language plpgsql security definer set search_path = public as $f$
declare m revenda_membros; o ofertas; v_nome text;
begin
  m := public._exigir_membro(array['dono','atendente']);
  select * into o from ofertas
   where pedido_id = p_pedido_id and revenda_id = m.revenda_id and status = 'aguardando_aceite' for update;
  if not found then return json_build_object('ok', false, 'erro', 'pedido_indisponivel'); end if;
  update ofertas set status = 'nao_aceita', motivo = 'recusou' where id = o.id;
  select nome into v_nome from revendas where id = m.revenda_id;
  perform public._nova_rodada(p_pedido_id, v_nome);
  return json_build_object('ok', true);
end $f$;

create or replace function public._avisar_escolha(p_revenda_id uuid, p_titulo text, p_corpo text)
returns void language plpgsql security definer set search_path = public as $f$
begin
  insert into notificacoes (user_id, tipo, titulo, corpo, link)
  select m.user_id, 'pedido_para_aceitar', p_titulo, p_corpo, '/empresa'
    from revenda_membros m
   where m.revenda_id = p_revenda_id and m.ativo and m.papel = 'entregador' and not public._entregador_ocupado(m.id);
  perform public._notificar_revenda(p_revenda_id, array['dono','atendente'], 'pedido_para_aceitar', p_titulo, p_corpo, '/empresa');
end $f$;

revoke execute on function public._avisar_escolha(uuid, text, text) from public, anon, authenticated;

-- O suporte não conta como dono: o depósito nunca fica sem um dono de verdade
create or replace function public.desativar_membro(p_membro_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  select * into alvo from revenda_membros where id = p_membro_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;

  if not public.is_admin() then
    m := public._exigir_membro(array['dono']);
    if alvo.revenda_id <> m.revenda_id then raise exception 'membro_inexistente'; end if;
    if alvo.id = m.id then raise exception 'nao_pode_desativar_a_si'; end if;
  end if;

  if alvo.papel = 'dono' and alvo.ativo
     and (select count(*) from revenda_membros where revenda_id = alvo.revenda_id and papel = 'dono' and ativo and suporte_ate is null) <= 1 then
    raise exception 'ultimo_dono';
  end if;

  update revenda_membros set ativo = false where id = alvo.id;
  delete from push_subscriptions where user_id = alvo.user_id;
  update pedidos set entregador_membro_id = null
   where entregador_membro_id = alvo.id and status in ('oferta_escolhida','em_rota');
  return alvo.user_id;
end $$;

create or replace function public.alterar_papel_membro(p_membro_id uuid, p_papel text)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; alvo revenda_membros;
begin
  m := public._exigir_membro(array['dono']);
  if p_papel not in ('dono','atendente','entregador') then raise exception 'papel_invalido'; end if;
  select * into alvo from revenda_membros where id = p_membro_id and revenda_id = m.revenda_id for update;
  if alvo.id is null then raise exception 'membro_inexistente'; end if;
  if alvo.link_token is not null and p_papel <> alvo.papel then raise exception 'papel_link_fixo'; end if;
  if p_papel = 'dono' and alvo.telefone is null then raise exception 'papel_invalido'; end if;
  if alvo.papel = 'dono' and p_papel <> 'dono'
     and (select count(*) from revenda_membros where revenda_id = m.revenda_id and papel = 'dono' and ativo and suporte_ate is null) <= 1 then
    raise exception 'ultimo_dono';
  end if;
  update revenda_membros set papel = p_papel where id = alvo.id;
  return json_build_object('ok', true);
end $$;



-- >>>>> 20261226006300_suporte_sem_liberacao.sql
-- =====================================================================
-- Butigás · 63 · Suporte sem depender da liberação do dono
-- O admin entra no painel de qualquer depósito ativo, por 1 hora de cada vez. O dono é avisado
-- em cada entrada, vê tudo o que foi feito e pode encerrar o acesso.
-- O dono ainda pode chamar o suporte (permitir_suporte), e o admin recebe o aviso.
-- =====================================================================

alter table public.suporte_autorizacoes add column if not exists pedido_pelo_dono boolean not null default true;

create or replace function public.permitir_suporte(p_horas int)
returns json language plpgsql security definer set search_path = public as $$
declare m revenda_membros; v_rev text; a suporte_autorizacoes;
begin
  m := public._exigir_membro(array['dono']);
  if m.suporte_ate is not null then raise exception 'sem_permissao'; end if;
  if p_horas is null or p_horas not in (1, 4, 24) then raise exception 'horas_invalidas'; end if;
  perform public._fechar_suporte(m.revenda_id);
  insert into suporte_autorizacoes (revenda_id, autorizado_por, expira_em)
  values (m.revenda_id, m.user_id, now() + make_interval(hours => p_horas))
  returning * into a;
  select nome into v_rev from revendas where id = m.revenda_id;
  perform public._notificar_admins('suporte', 'Pedido de ajuda: ' || coalesce(v_rev, 'depósito'),
    'O dono chamou o suporte. Entre no painel dele para ajudar.', '/admin/suporte');
  return json_build_object('ok', true, 'expira_em', a.expira_em);
end $$;

create or replace function public.suporte_do_deposito()
returns json language plpgsql stable security definer set search_path = public as $$
declare m revenda_membros; a suporte_autorizacoes;
begin
  m := public._exigir_membro(array['dono']);
  select * into a from suporte_autorizacoes
   where revenda_id = m.revenda_id and encerrada_em is null and expira_em > now()
   order by criada_em desc limit 1;
  return json_build_object(
    'eu_sou_suporte', m.suporte_ate is not null,
    'ativo', case when a.id is not null then json_build_object('expira_em', a.expira_em, 'usada_em', a.usada_em, 'pedi_ajuda', a.pedido_pelo_dono) end,
    'registros', coalesce((select json_agg(json_build_object('acao', r.acao, 'tabela', r.tabela, 'mudancas', r.mudancas, 'em', r.criado_em) order by r.criado_em desc)
                             from (select * from suporte_registros where revenda_id = m.revenda_id and criado_em > now() - interval '30 days'
                                    order by criado_em desc limit 50) r), '[]'::json),
    'servidor_agora', now());
end $$;

-- Todos os depósitos ativos: primeiro quem pediu ajuda
create or replace function public.admin_suporte_liberado()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform public._exigir_admin();
  return coalesce((select json_agg(json_build_object(
      'revenda_id', r.id, 'revenda_nome', r.nome, 'municipio', r.municipio, 'expira_em', a.expira_em,
      'criada_em', a.criada_em, 'usada_em', a.usada_em, 'pediu_ajuda', coalesce(a.pedido_pelo_dono, false),
      'estou_dentro', exists (select 1 from revenda_membros m where m.user_id = auth.uid() and m.revenda_id = r.id
                                and m.ativo and m.suporte_ate > now()))
      order by coalesce(a.pedido_pelo_dono, false) desc, r.nome)
    from revendas r
    left join lateral (select * from suporte_autorizacoes x
                        where x.revenda_id = r.id and x.encerrada_em is null and x.expira_em > now()
                        order by x.criada_em desc limit 1) a on true
   where r.ativa and r.excluida_em is null), '[]'::json);
end $$;

create or replace function public.admin_entrar_suporte(p_revenda_id uuid)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); a suporte_autorizacoes; v_ant revenda_membros; v_rev text;
begin
  perform public._exigir_admin();
  select * into a from suporte_autorizacoes
   where revenda_id = p_revenda_id and encerrada_em is null and expira_em > now()
   order by criada_em desc limit 1 for update;
  if not found then
    if not exists (select 1 from revendas where id = p_revenda_id and ativa and excluida_em is null) then raise exception 'suporte_deposito_inativo'; end if;
    insert into suporte_autorizacoes (revenda_id, expira_em, pedido_pelo_dono) values (p_revenda_id, now() + interval '1 hour', false) returning * into a;
  end if;
  select * into v_ant from revenda_membros where user_id = v_uid;
  -- A conta do admin não pode ser membro de verdade de um depósito
  if found and v_ant.suporte_ate is null and v_ant.excluido_em is null then raise exception 'admin_e_membro'; end if;
  -- Saindo de outro depósito, o acesso de lá termina
  if found and v_ant.revenda_id <> p_revenda_id and v_ant.ativo and v_ant.suporte_ate > now() then
    insert into suporte_registros (autorizacao_id, revenda_id, admin_user, acao) values (v_ant.suporte_autorizacao_id, v_ant.revenda_id, v_uid, 'saiu');
  end if;
  insert into revenda_membros (revenda_id, user_id, telefone, papel, nome, ativo, suporte_ate, suporte_autorizacao_id)
  values (p_revenda_id, v_uid, null, 'dono', 'Suporte Butigás', true, a.expira_em, a.id)
  on conflict (user_id) do update
     set revenda_id = excluded.revenda_id, telefone = null, link_token = null, papel = 'dono', nome = 'Suporte Butigás',
         ativo = true, excluido_em = null, suporte_ate = excluded.suporte_ate, suporte_autorizacao_id = excluded.suporte_autorizacao_id;
  update suporte_autorizacoes set usada_em = coalesce(usada_em, now()), admin_user = v_uid where id = a.id;
  insert into suporte_registros (autorizacao_id, revenda_id, admin_user, acao) values (a.id, p_revenda_id, v_uid, 'entrou');
  select nome into v_rev from revendas where id = p_revenda_id;
  perform public._notificar_revenda(p_revenda_id, array['dono'], 'suporte', 'O suporte do Butigás entrou no seu painel',
    'O acesso vale até ' || to_char(a.expira_em at time zone 'America/Sao_Paulo', 'HH24:MI') || '. Você vê o que for feito no menu Suporte e pode encerrar o acesso.', '/empresa/suporte');
  return json_build_object('ok', true, 'revenda_nome', v_rev, 'expira_em', a.expira_em);
end $$;
