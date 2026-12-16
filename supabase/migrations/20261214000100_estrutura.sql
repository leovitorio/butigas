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
create index if not exists lancamentos_nao_faturados_idx on public.lancamentos (revenda_id) where fatura_id is null;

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
