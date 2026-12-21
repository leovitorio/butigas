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
create or replace function public.responder_pesquisa(p_token text, p_quer_parceria boolean, p_comissao_pct numeric, p_fatura text)
returns json language plpgsql security definer set search_path = public as $$
declare v_rev uuid; v_nome text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then raise exception 'pesquisa_inexistente'; end if;
  if p_quer_parceria is null then raise exception 'dados_invalidos'; end if;
  if p_comissao_pct is not null and (p_comissao_pct < 0 or p_comissao_pct > 30) then raise exception 'comissao_invalida'; end if;
  if p_fatura is not null and p_fatura not in ('semanal','mensal') then raise exception 'dados_invalidos'; end if;
  if p_quer_parceria and (p_comissao_pct is null or p_fatura is null) then raise exception 'dados_invalidos'; end if;

  update pesquisas_parceria
     set respondida_em = now(), quer_parceria = p_quer_parceria,
         comissao_pct = round(p_comissao_pct, 1), fatura_periodo = p_fatura
   where token = p_token and respondida_em is null
  returning revenda_id into v_rev;
  if v_rev is null then
    if exists (select 1 from pesquisas_parceria where token = p_token) then raise exception 'pesquisa_respondida'; end if;
    raise exception 'pesquisa_inexistente';
  end if;

  select nome into v_nome from revendas where id = v_rev;
  perform public._notificar_admins('pesquisa', 'Pesquisa respondida',
    coalesce(v_nome, 'Um depósito') || ': ' || case when p_quer_parceria then 'quer ser parceiro' else 'não quer ser parceiro agora' end
      || coalesce(' · comissão justa ' || replace(round(p_comissao_pct, 1)::text, '.', ',') || '%', '')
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
    'comissao_media', round(avg(q.comissao_pct), 1),
    'comissao_mediana', round((percentile_cont(0.5) within group (order by q.comissao_pct))::numeric, 1),
    'semanal', count(*) filter (where q.fatura_periodo = 'semanal'),
    'mensal', count(*) filter (where q.fatura_periodo = 'mensal'),
    'itens', coalesce(json_agg(json_build_object(
        'revenda_id', r.id, 'deposito', r.nome, 'municipio', r.municipio, 'enviada_em', q.criado_em,
        'respondida_em', q.respondida_em, 'quer_parceria', q.quer_parceria,
        'comissao_pct', q.comissao_pct, 'fatura_periodo', q.fatura_periodo)
      order by q.respondida_em desc nulls last, q.criado_em desc), '[]'::json))
    into v
    from pesquisas_parceria q join revendas r on r.id = q.revenda_id;
  return v;
end $$;

revoke execute on function public.admin_link_pesquisa(uuid), public.admin_pesquisas() from public, anon;
grant execute on function public.admin_link_pesquisa(uuid), public.admin_pesquisas() to authenticated;
revoke execute on function public.pesquisa_parceria(text), public.responder_pesquisa(text, boolean, numeric, text) from public;
grant execute on function public.pesquisa_parceria(text), public.responder_pesquisa(text, boolean, numeric, text) to anon, authenticated;
