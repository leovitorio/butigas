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
