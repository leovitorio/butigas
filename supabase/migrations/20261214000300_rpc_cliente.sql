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
