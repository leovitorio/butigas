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
