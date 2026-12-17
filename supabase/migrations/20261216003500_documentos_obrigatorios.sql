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
