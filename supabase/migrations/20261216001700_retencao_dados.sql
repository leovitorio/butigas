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
