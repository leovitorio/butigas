-- =====================================================================
-- Imprevisto na entrega e rota do entregador
-- 1) "Tive um imprevisto": o entregador (ou o depósito) informa o motivo e quanto
--    tempo a mais vai levar; pode passar a entrega para um colega com vaga.
--    Vale uma vez por pedido. O prazo do cliente cresce esse tempo.
-- 2) O cliente é avisado e escolhe: aguardar, cancelar ou fazer um novo pedido.
-- 3) Rota: as entregas de cada entregador seguem a ordem do caminho (a mais perta
--    primeiro, a partir do depósito). Quem fica atrás na fila é avisado de que o
--    entregador está terminando outra entrega antes, e de novo quando chegar a vez.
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
-- Rota do entregador: primeiro a que ele já chegou; depois, a partir do
-- depósito, sempre a entrega mais perto de onde ele estará.
-- ---------------------------------------------------------------------
create or replace function public._rota_entregador(p_membro_id uuid)
returns table (pedido_id uuid, ordem int)
language plpgsql stable security definer set search_path = public as $$
declare
  v_lat double precision; v_lng double precision;
  v_feitos uuid[] := '{}';
  v_n int := 0;
  r record;
begin
  if p_membro_id is null then return; end if;
  select rv.lat, rv.lng into v_lat, v_lng
    from revenda_membros m join revendas rv on rv.id = m.revenda_id where m.id = p_membro_id;

  for r in select p.id, coalesce(p.lat, t.lat) as lat, coalesce(p.lng, t.lng) as lng
             from pedidos p join tags t on t.id = p.tag_id
            where p.entregador_membro_id = p_membro_id and p.status in ('oferta_escolhida','em_rota')
              and p.chegou_em is not null
            order by p.chegou_em loop
    v_n := v_n + 1; v_feitos := v_feitos || r.id;
    pedido_id := r.id; ordem := v_n; return next;
    v_lat := coalesce(r.lat, v_lat); v_lng := coalesce(r.lng, v_lng);
  end loop;

  loop
    select p.id, coalesce(p.lat, t.lat) as lat, coalesce(p.lng, t.lng) as lng into r
      from pedidos p join tags t on t.id = p.tag_id
     where p.entregador_membro_id = p_membro_id and p.status in ('oferta_escolhida','em_rota')
       and p.id <> all (v_feitos)
     order by case when v_lat is null or coalesce(p.lat, t.lat) is null then null
                   else public.distancia_km(v_lat, v_lng, coalesce(p.lat, t.lat), coalesce(p.lng, t.lng)) end nulls last,
              p.aceito_em, p.id
     limit 1;
    exit when not found;
    v_n := v_n + 1; v_feitos := v_feitos || r.id;
    pedido_id := r.id; ordem := v_n; return next;
    v_lat := coalesce(r.lat, v_lat); v_lng := coalesce(r.lng, v_lng);
  end loop;
end $$;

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
      perform public._notificar(r.user_id, 'fila', 'Seu pedido está na rota do entregador',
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
  -- Saiu da rota (sem entregador ou encerrado): a próxima rota começa a contar do zero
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
    -- Rota do entregador: quantas entregas ele faz antes desta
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
